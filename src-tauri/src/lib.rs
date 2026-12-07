//! OkVideo 的 Tauri 后端。
//!
//! 职责刻意保持很薄：前端（React）负责工程编排与剪辑逻辑，
//! 后端只做三件本机才能做的事：
//! 1. 把系统传入的 `.okvideo` 路径交给前端（双击打开 / 单实例转发）；
//! 2. 调用本机 ffmpeg 做导出，并把进度回传；
//! 3. 调用 ffprobe 探测素材时长、分辨率与是否含音轨。

use std::collections::VecDeque;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{Emitter, Manager};

const OPEN_EVENT: &str = "okvideo://open-project";
const PROGRESS_EVENT: &str = "okvideo://ffmpeg-progress";

#[derive(Default)]
struct AppState {
    /// 启动参数里带的工程路径，前端挂载后取走并清空
    startup_file: Arc<Mutex<Option<String>>>,
    /// 正在运行的 ffmpeg 子进程，用于取消导出
    child: Arc<Mutex<Option<Child>>>,
}

/// 从命令行参数里挑出工程路径；不是 `.okvideo` 的参数直接忽略。
fn pick_project(arg: &str) -> Option<String> {
    let trimmed = arg.trim().trim_matches('"');
    if trimmed.len() < 9 {
        return None;
    }
    if trimmed.to_ascii_lowercase().ends_with(".okvideo") {
        Some(trimmed.to_string())
    } else {
        None
    }
}

fn find_project_in_args(args: impl Iterator<Item = String>) -> Option<String> {
    args.filter_map(|arg| pick_project(&arg)).last()
}

/// 统一构造子进程：Windows 下不弹出控制台窗口。
fn new_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
}

#[tauri::command]
fn take_startup_file(state: tauri::State<'_, AppState>) -> Option<String> {
    state.startup_file.lock().ok().and_then(|mut slot| slot.take())
}

/// 打包工程的素材解压目录（应用缓存下），返回绝对路径。
#[tauri::command]
fn cache_root(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("media-cache");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

/// 导出时的临时文件目录（字幕 PNG 等），返回绝对路径。
#[tauri::command]
fn temp_root() -> Result<String, String> {
    let dir = std::env::temp_dir().join("okvideo");
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

/// 随安装包内置的 ffmpeg / ffprobe 路径。
#[derive(Serialize)]
struct BundledTools {
    ffmpeg: String,
    ffprobe: String,
}

/// 资源目录下的平台子目录名，与 scripts/fetch-ffmpeg.mjs 保持一致。
fn bundled_folder() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows-x64"
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "macos-arm64"
    } else if cfg!(target_os = "macos") {
        "macos-x64"
    } else if cfg!(target_arch = "aarch64") {
        "linux-arm64"
    } else {
        "linux-x64"
    }
}

fn tool_file_names() -> (&'static str, &'static str) {
    if cfg!(target_os = "windows") {
        ("ffmpeg.exe", "ffprobe.exe")
    } else {
        ("ffmpeg", "ffprobe")
    }
}

/// 依次尝试：打包后的资源目录、开发目录（src-tauri/resources）。
fn bundled_dirs(app: &tauri::AppHandle) -> Vec<PathBuf> {
    let folder = bundled_folder();
    let mut dirs = Vec::new();
    if let Ok(resource) = app.path().resource_dir() {
        dirs.push(resource.join("resources").join("ffmpeg").join(folder));
        dirs.push(resource.join("ffmpeg").join(folder));
    }
    dirs.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("ffmpeg")
            .join(folder),
    );
    dirs
}

/// 前端用它决定「设置留空时」是否走内置版本。
#[tauri::command]
fn bundled_tools(app: tauri::AppHandle) -> Option<BundledTools> {
    let (ffmpeg_name, ffprobe_name) = tool_file_names();
    for dir in bundled_dirs(&app) {
        let ffmpeg = dir.join(ffmpeg_name);
        let ffprobe = dir.join(ffprobe_name);
        if ffmpeg.is_file() && ffprobe.is_file() {
            return Some(BundledTools {
                ffmpeg: ffmpeg.to_string_lossy().into_owned(),
                ffprobe: ffprobe.to_string_lossy().into_owned(),
            });
        }
    }
    None
}

/// 清空素材缓存：设置里的「清理缓存」。
#[tauri::command]
fn clear_cache(app: tauri::AppHandle) -> Result<(), String> {    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("media-cache");
    match std::fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[derive(Serialize)]
struct RunResult {
    code: i32,
    log: String,
}

#[derive(Clone, Serialize)]
struct ProgressPayload {
    /// 当前编码到的秒数；解析不到时为 None
    seconds: Option<f64>,
    line: String,
}

/// 解析 ffmpeg 进度行里的 `time=00:00:03.52`。
fn parse_time(line: &str) -> Option<f64> {
    let start = line.find("time=")? + 5;
    let raw = line[start..].trim_start();
    let stamp: String = raw
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ':')
        .collect();
    if stamp.is_empty() {
        return None;
    }
    let mut seconds = 0.0;
    for part in stamp.split(':') {
        seconds = seconds * 60.0 + part.parse::<f64>().ok()?;
    }
    Some(seconds)
}

#[tauri::command]
async fn run_ffmpeg(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    program: String,
    args: Vec<String>,
) -> Result<RunResult, String> {
    let mut command = new_command(&program);
    command.args(&args).stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = command
        .spawn()
        .map_err(|error| format!("无法启动 ffmpeg（{program}）：{error}"))?;
    let stderr = child.stderr.take();

    let slot = state.child.clone();
    if let Ok(mut guard) = slot.lock() {
        *guard = Some(child);
    }

    // 逐行读 stderr：既能回传进度，也保留尾部日志用于报错
    let tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
    if let Some(stderr) = stderr {
        let app_handle = app.clone();
        let tail_clone = tail.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(stderr);
            for line in reader.lines().map_while(Result::ok) {
                let seconds = parse_time(&line);
                if let Ok(mut guard) = tail_clone.lock() {
                    guard.push_back(line.clone());
                    while guard.len() > 60 {
                        guard.pop_front();
                    }
                }
                let _ = app_handle.emit(
                    PROGRESS_EVENT,
                    ProgressPayload {
                        seconds,
                        line: line.clone(),
                    },
                );
            }
        });
    }

    let handle = tauri::async_runtime::spawn_blocking(move || {
        let mut code = -1i32;
        loop {
            let mut finished = false;
            match slot.lock() {
                Ok(mut guard) => match guard.as_mut() {
                    Some(child) => match child.try_wait() {
                        Ok(Some(status)) => {
                            code = status.code().unwrap_or(-1);
                            *guard = None;
                            finished = true;
                        }
                        Ok(None) => {}
                        Err(_) => {
                            *guard = None;
                            finished = true;
                        }
                    },
                    // 被取消导出时子进程已被移除
                    None => {
                        code = -2;
                        finished = true;
                    }
                },
                Err(_) => finished = true,
            }
            if finished {
                break;
            }
            std::thread::sleep(Duration::from_millis(120));
        }
        code
    });

    let code = handle.await.unwrap_or(-1);
    let log = tail
        .lock()
        .map(|guard| guard.iter().cloned().collect::<Vec<_>>().join("\n"))
        .unwrap_or_default();

    Ok(RunResult { code, log })
}

#[tauri::command]
fn cancel_ffmpeg(state: tauri::State<'_, AppState>) -> bool {
    match state.child.lock() {
        Ok(mut guard) => match guard.as_mut() {
            Some(child) => child.kill().is_ok(),
            None => false,
        },
        Err(_) => false,
    }
}

/// 在系统默认浏览器打开项目主页（只放行项目地址，避免被当作任意命令执行器）。
#[tauri::command]
fn open_project_url(url: String) -> Result<(), String> {
    const PROJECT_URL: &str = "https://github.com/LL-Store/OkVideo";
    if url.trim_end_matches('/') != PROJECT_URL {
        return Err("只允许打开 OkVideo 项目主页".to_string());
    }

    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("cmd");
        command.args(["/C", "start", "", PROJECT_URL]);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg(PROJECT_URL);
        command
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(PROJECT_URL);
        command
    };

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }

    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("无法打开浏览器：{error}"))
}

#[tauri::command]
fn ffmpeg_version(program: String) -> Result<String, String> {    let output = new_command(&program)
        .arg("-version")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("无法启动 {program}：{error}"))?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if message.is_empty() {
            format!("{program} 返回了错误状态")
        } else {
            message
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MediaInfo {
    duration: f64,
    width: u32,
    height: u32,
    has_video: bool,
    has_audio: bool,
}

#[tauri::command]
fn probe_media(program: String, path: String) -> Result<MediaInfo, String> {
    let output = new_command(&program)
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            &path,
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("无法启动 {program}：{error}"))?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if message.is_empty() {
            "ffprobe 探测失败".to_string()
        } else {
            message
        });
    }

    let json: Value = serde_json::from_slice(&output.stdout)
        .map_err(|error| format!("ffprobe 输出无法解析：{error}"))?;

    let duration = json
        .get("format")
        .and_then(|format| format.get("duration"))
        .and_then(|value| value.as_str())
        .and_then(|value| value.parse::<f64>().ok())
        .unwrap_or(0.0);

    let mut width = 0u32;
    let mut height = 0u32;
    let mut has_video = false;
    let mut has_audio = false;

    if let Some(streams) = json.get("streams").and_then(|value| value.as_array()) {
        for stream in streams {
            match stream.get("codec_type").and_then(|value| value.as_str()) {
                Some("video") => {
                    has_video = true;
                    width = stream
                        .get("width")
                        .and_then(|value| value.as_u64())
                        .unwrap_or(width as u64) as u32;
                    height = stream
                        .get("height")
                        .and_then(|value| value.as_u64())
                        .unwrap_or(height as u64) as u32;
                }
                Some("audio") => has_audio = true,
                _ => {}
            }
        }
    }

    Ok(MediaInfo {
        duration,
        width,
        height,
        has_video,
        has_audio,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        // 单实例：第二次双击工程时把路径转发给已运行的窗口
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
            if let Some(path) = find_project_in_args(argv.into_iter()) {
                let _ = app.emit(OPEN_EVENT, path);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let startup_file = find_project_in_args(std::env::args().skip(1));
            app.manage(AppState {
                startup_file: Arc::new(Mutex::new(startup_file)),
                child: Arc::new(Mutex::new(None)),
            });
            // 配置里的 center 在部分缩放 / 多显示器环境下不生效，这里显式居中一次
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.center();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            take_startup_file,
            cache_root,
            temp_root,
            clear_cache,
            bundled_tools,
            run_ffmpeg,
            cancel_ffmpeg,
            ffmpeg_version,
            open_project_url,
            probe_media
        ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running OkVideo");
}
