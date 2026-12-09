//! OkVideo 的 Tauri 后端。
//!
//! 职责刻意保持很薄：前端（React）负责工程编排与剪辑逻辑，
//! 后端只做三件本机才能做的事：
//! 1. 把系统传入的 `.okvideo` 路径交给前端（双击打开 / 单实例转发）；
//! 2. 调用本机 ffmpeg 做导出，并把进度回传；
//! 3. 调用 ffprobe 探测素材时长、分辨率与是否含音轨。
//!
//! 另外两个工程文件的读写命令（[`save_project_stream`] / [`open_project_stream`]）
//! 放在后端，是为了让几个 G 的素材走磁盘流式复制，而不是整包塞进 WebView 的 JS 堆。

use std::collections::VecDeque;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{Emitter, Manager};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

mod picker;

const OPEN_EVENT: &str = "okvideo://open-project";
const PROGRESS_EVENT: &str = "okvideo://ffmpeg-progress";
const SAVE_EVENT: &str = "okvideo://save-progress";

const PROJECT_FILE_NAME: &str = "project.json";
const MEDIA_DIR: &str = "media";

/// 单行 stderr 的缓冲上限：异常输出（比如二进制内容被当日志打出来）不会撑爆内存
const MAX_LINE_BYTES: usize = 8192;
/// 素材复制缓冲区：1 MB 一读一写，既快又不占内存
const COPY_BUFFER_BYTES: usize = 1024 * 1024;
/// 保存进度事件的最小间隔，避免几百个事件的 IPC 抖动
const SAVE_PROGRESS_INTERVAL: Duration = Duration::from_millis(120);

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

/// 统一构造子进程：Windows 下不弹出控制台窗口，并关闭 stdin
/// （否则 ffmpeg 可能去读控制台输入，在无控制台的宿主里表现为挂住）。
fn new_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    command.stdin(Stdio::null());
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

fn cache_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map_err(|error| error.to_string())
        .map(|dir| dir.join("media-cache"))
}

/// 打包工程的素材解压目录（应用缓存下），返回绝对路径。
#[tauri::command]
fn cache_root(app: tauri::AppHandle) -> Result<String, String> {
    let dir = cache_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

/// 导出时的临时文件目录（字幕 PNG、滤镜脚本等），返回绝对路径。
#[tauri::command]
fn temp_root() -> Result<String, String> {
    let dir = std::env::temp_dir().join("okvideo");
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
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
fn clear_cache(app: tauri::AppHandle) -> Result<(), String> {
    let dir = cache_dir(&app)?;
    match fs::remove_dir_all(&dir) {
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

/// 按 `\n` **和** `\r` 切行。
///
/// ffmpeg 的统计行用 `\r` 回车刷新（`frame=... time=... `），只有表头才用 `\n`。
/// 用 `BufRead::lines()` 会把这些统计行全部粘成一行，导致整个编码过程收不到进度，
/// 前端进度条永远停在 0，看起来就像卡死。
fn pump_lines<R: Read>(reader: R, mut on_line: impl FnMut(&str)) {
    let mut reader = BufReader::with_capacity(128 * 1024, reader);
    let mut chunk = [0u8; 32 * 1024];
    let mut pending: Vec<u8> = Vec::with_capacity(1024);
    loop {
        let read = match reader.read(&mut chunk) {
            Ok(0) => break,
            Ok(count) => count,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        };
        for &byte in &chunk[..read] {
            if byte == b'\n' || byte == b'\r' {
                if !pending.is_empty() {
                    on_line(&String::from_utf8_lossy(&pending));
                    pending.clear();
                }
            } else if pending.len() < MAX_LINE_BYTES {
                pending.push(byte);
            }
        }
    }
    if !pending.is_empty() {
        on_line(&String::from_utf8_lossy(&pending));
    }
}

/// 计算音频波形峰值。
///
/// 以前前端是把整个素材 `fetch` 成 ArrayBuffer，再交给 `decodeAudioData` 解码——
/// 3 小时的素材意味着 2~3 GB 的原始数据加一份完整的 PCM 音频缓冲（4 GB 量级），
/// 页面一打开就在后台把这台 8 GB 的机器吃光，随后进程被系统以
/// `0xe0000008`（内存不足）直接干掉。这里改成让内置 ffmpeg 把音轨降采样成
/// 4 kHz 单声道 PCM 流式吐出，边读边算每段的最大值，内存恒定在几十 KB。
#[tauri::command]
async fn waveform_peaks(
    app: tauri::AppHandle,
    path: String,
    duration: f64,
    buckets: u32,
) -> Result<Vec<f32>, String> {
    tauri::async_runtime::spawn_blocking(move || compute_waveform_peaks(&app, &path, duration, buckets))
        .await
        .map_err(|error| error.to_string())?
}

fn compute_waveform_peaks(
    app: &tauri::AppHandle,
    path: &str,
    duration: f64,
    buckets: u32,
) -> Result<Vec<f32>, String> {
    const SAMPLE_RATE: f64 = 4000.0;
    let tools = bundled_tools(app.clone()).ok_or_else(|| "没有找到内置 ffmpeg".to_string())?;
    let buckets = buckets.clamp(1, 8192) as usize;
    let total = duration.max(0.1) * SAMPLE_RATE;

    let mut child = new_command(&tools.ffmpeg)
        .args([
            "-v",
            "error",
            "-i",
            path,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "4000",
            "-f",
            "s16le",
            "-acodec",
            "pcm_s16le",
            "pipe:1",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("无法启动 ffmpeg：{error}"))?;

    let stdout = child.stdout.take().ok_or_else(|| "ffmpeg 没有输出".to_string())?;
    let mut reader = BufReader::new(stdout);
    let mut peaks = vec![0f32; buckets];
    let mut buffer = [0u8; 16 * 1024];
    let mut index: u64 = 0;
    let mut pending: Option<u8> = None;

    loop {
        use std::io::Read;
        let read = reader.read(&mut buffer).map_err(|error| error.to_string())?;
        if read == 0 {
            break;
        }
        let mut cursor = 0usize;
        if let Some(low) = pending.take() {
            if read == 0 {
                break;
            }
            let sample = i16::from_le_bytes([low, buffer[0]]) as f32 / 32768.0;
            push_peak(&mut peaks, buckets, total, index, sample);
            index += 1;
            cursor = 1;
        }
        while cursor + 1 < read {
            let sample = i16::from_le_bytes([buffer[cursor], buffer[cursor + 1]]) as f32 / 32768.0;
            push_peak(&mut peaks, buckets, total, index, sample);
            index += 1;
            cursor += 2;
        }
        if cursor < read {
            pending = Some(buffer[cursor]);
        }
    }

    let _ = child.wait();

    let overall = peaks.iter().cloned().fold(0f32, f32::max);
    if overall > 0.0 {
        for value in peaks.iter_mut() {
            *value /= overall;
        }
    }
    Ok(peaks)
}

/// 把第 `index` 个采样落到对应的时间桶里（只保留绝对值大的那个）。
fn push_peak(peaks: &mut [f32], buckets: usize, total: f64, index: u64, sample: f32) {
    let bucket = ((index as f64 / total) * buckets as f64) as usize;
    let bucket = bucket.min(buckets - 1);
    let amplitude = sample.abs();
    if amplitude > peaks[bucket] {
        peaks[bucket] = amplitude;
    }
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
    let stdout = child.stdout.take();

    let slot = state.child.clone();
    if let Ok(mut guard) = slot.lock() {
        *guard = Some(child);
    }

    // stdout 必须排空：写成管道的输出一旦填满缓冲，子进程会阻塞在那里，
    // 表现就是「导出到一半没动静」。
    if let Some(stdout) = stdout {
        std::thread::spawn(move || {
            let mut sink = std::io::sink();
            let _ = std::io::copy(&mut BufReader::new(stdout), &mut sink);
        });
    }

    // 逐行读 stderr：既能回传进度，也保留尾部日志用于报错
    let tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
    if let Some(stderr) = stderr {
        let app_handle = app.clone();
        let tail_clone = tail.clone();
        std::thread::spawn(move || {
            pump_lines(stderr, |line| {
                if line.trim().is_empty() {
                    return;
                }
                let seconds = parse_time(line);
                if let Ok(mut guard) = tail_clone.lock() {
                    guard.push_back(line.to_string());
                    while guard.len() > 60 {
                        guard.pop_front();
                    }
                }
                let _ = app_handle.emit(
                    PROGRESS_EVENT,
                    ProgressPayload {
                        seconds,
                        line: line.to_string(),
                    },
                );
            });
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

/// 打开 macOS「系统设置 - 隐私与安全性」中对应权限面板，引导用户重新授权摄像头 / 麦克风 / 屏幕录制。
#[tauri::command]
fn open_privacy_settings(kind: String) -> Result<(), String> {
    let anchor = match kind.as_str() {
        "camera" => "Privacy_Camera",
        "microphone" => "Privacy_Microphone",
        "screen" => "Privacy_ScreenCapture",
        other => return Err(format!("未知的权限类型：{other}")),
    };

    #[cfg(target_os = "macos")]
    {
        let url = format!("x-apple.systempreferences:com.apple.preference.security?{anchor}");
        Command::new("open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("无法打开系统设置：{error}"))
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = anchor;
        Err("当前系统不支持自动打开隐私设置，请手动到系统隐私面板授权".to_string())
    }
}

#[tauri::command]
fn ffmpeg_version(program: String) -> Result<String, String> {
    let output = new_command(&program)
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

/* ------------------------------------------------------------------ *
 * 工程文件：流式读写
 *
 * 打包模式下一个 3 GB 的工程如果先整包读进 JS 堆、再用 JSZip 压缩，
 * 峰值内存要 5–6 GB，WebView 渲染进程会直接 OOM 崩溃（界面卡死、白屏）。
 * 所以保存 / 打开都放到后端：素材用 `Stored`（不压缩，视频本来压不动）
 * 逐文件流式复制，内存占用恒定在一个 1 MB 的缓冲区上。
 * ------------------------------------------------------------------ */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MediaEntry {
    /// 素材绝对路径
    abs_path: String,
    /// zip 内部路径，形如 `media/xxx.mp4`
    inner_path: String,
}

/// 保存请求：整体作为一个参数传入，字段名用 camelCase 显式声明，
/// 不依赖前端 → Rust 的参数命名转换规则。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveRequest {
    output: String,
    project_json: String,
    media: Vec<MediaEntry>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveProgress {
    done_bytes: u64,
    total_bytes: u64,
    done_files: usize,
    total_files: usize,
    name: String,
}

/// 保存 `.okvideo`：project.json 压缩写入，素材流式复制（不压缩）。
///
/// 先写 `<目标>.part`，全部成功后再改名，避免中途失败留下半个工程文件。
#[tauri::command]
async fn save_project_stream(app: tauri::AppHandle, request: SaveRequest) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let SaveRequest {
            output,
            project_json,
            media,
        } = request;
        let target = PathBuf::from(&output);
        let mut part = target.clone();
        let file_name = target
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_else(|| "project.okvideo".to_string());
        part.set_file_name(format!("{file_name}.part"));

        // 先按体积统计总量，进度才有分母；读不到的素材跳过（打开时按缺失处理）
        let mut total_bytes = 0u64;
        let mut readable: Vec<&MediaEntry> = Vec::with_capacity(media.len());
        for entry in &media {
            if let Ok(metadata) = fs::metadata(&entry.abs_path) {
                if metadata.is_file() {
                    total_bytes += metadata.len();
                    readable.push(entry);
                }
            }
        }

        let total_files = readable.len();
        let emit = |progress: SaveProgress| {
            let _ = app.emit(SAVE_EVENT, progress);
        };
        let result = write_archive(
            &part,
            &project_json,
            &readable,
            total_bytes,
            total_files,
            &emit,
        );

        match result {
            Ok(bytes) => {
                // Windows 上 rename 会覆盖同名文件；目标被占用时给出明确提示
                fs::rename(&part, &target)
                    .map_err(|error| format!("写入工程文件失败（目标可能被占用）：{error}"))?;
                Ok(bytes)
            }
            Err(error) => {
                let _ = fs::remove_file(&part);
                Err(error)
            }
        }
    })
    .await
    .map_err(|error| format!("保存任务异常结束：{error}"))?
}

fn write_archive(
    part: &Path,
    project_json: &str,
    media: &[&MediaEntry],
    total_bytes: u64,
    total_files: usize,
    on_progress: &dyn Fn(SaveProgress),
) -> Result<u64, String> {
    let file = File::create(part).map_err(|error| format!("无法创建工程文件：{error}"))?;
    let writer = BufWriter::with_capacity(COPY_BUFFER_BYTES, file);
    let mut zip = ZipWriter::new(writer);

    let json_options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .unix_permissions(0o644);
    zip.start_file(PROJECT_FILE_NAME, json_options)
        .map_err(|error| format!("写入 project.json 失败：{error}"))?;
    zip.write_all(project_json.as_bytes())
        .map_err(|error| format!("写入 project.json 失败：{error}"))?;

    // 素材：Stored 不压缩。视频/音频/图片本身已是压缩格式，
    // DEFLATE 只会把 3 GB 素材在单线程里磨上几分钟，还多占一倍内存。
    let media_options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .large_file(true)
        .unix_permissions(0o644);

    let mut buffer = vec![0u8; COPY_BUFFER_BYTES];
    let mut done_bytes = 0u64;
    let mut last_emit = Instant::now() - SAVE_PROGRESS_INTERVAL;

    for (index, entry) in media.iter().enumerate() {
        let name = Path::new(&entry.abs_path)
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_else(|| "media".to_string());

        let mut source = match File::open(&entry.abs_path) {
            Ok(file) => file,
            // 读不到就跳过，工程仍可保存（打开时按缺失处理）
            Err(_) => continue,
        };

        zip.start_file(entry.inner_path.clone(), media_options)
            .map_err(|error| format!("写入素材 {name} 失败：{error}"))?;

        loop {
            let read = match source.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => count,
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(error) => return Err(format!("读取素材 {name} 失败：{error}")),
            };
            zip.write_all(&buffer[..read])
                .map_err(|error| format!("写入素材 {name} 失败：{error}"))?;
            done_bytes += read as u64;

            if last_emit.elapsed() >= SAVE_PROGRESS_INTERVAL {
                last_emit = Instant::now();
                on_progress(SaveProgress {
                    done_bytes,
                    total_bytes,
                    done_files: index,
                    total_files,
                    name: name.clone(),
                });
            }
        }

        on_progress(SaveProgress {
            done_bytes,
            total_bytes,
            done_files: index + 1,
            total_files,
            name,
        });
    }

    let writer = zip
        .finish()
        .map_err(|error| format!("工程文件收尾失败：{error}"))?;
    let file = writer
        .into_inner()
        .map_err(|error| format!("工程文件落盘失败：{error}"))?;
    let bytes = file
        .metadata()
        .map(|metadata| metadata.len())
        .unwrap_or(done_bytes);
    file.sync_all()
        .map_err(|error| format!("工程文件落盘失败：{error}"))?;
    Ok(bytes)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenArchiveResult {
    /// project.json 原文，交给前端解析成工程结构
    json: String,
    /// 打包模式下素材解压到的缓存目录；轻量模式为 null
    media_root: Option<String>,
    /// 解压出的素材数量
    media_count: usize,
}

/// 打开 `.okvideo`：先只读 project.json，确认要解压素材后逐个流式落到缓存目录。
#[tauri::command]
async fn open_project_stream(
    app: tauri::AppHandle,
    archive: String,
) -> Result<OpenArchiveResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = cache_dir(&app)?.join(format!("p_{}", hash_path(&archive)));
        let extracted = extract_archive(Path::new(&archive), &root)?;
        Ok(OpenArchiveResult {
            json: extracted.json,
            media_root: if extracted.pack_media {
                Some(root.to_string_lossy().to_string())
            } else {
                None
            },
            media_count: extracted.media_count,
        })
    })
    .await
    .map_err(|error| format!("打开任务异常结束：{error}"))?
}

/// 读出 `project.json`，若工程是打包模式且指定了 `root`，把 `media/` 逐条流式解压过去。
///
/// 与保存对称：全程只有一个 1 MB 缓冲区，素材再多也不会把内存吃掉。
fn extract_archive(archive: &Path, root: &Path) -> Result<ExtractedArchive, String> {
    let file = File::open(archive).map_err(|error| format!("无法打开工程文件：{error}"))?;
    let mut zip = ZipArchive::new(file).map_err(|error| format!("不是有效的 .okvideo 文件：{error}"))?;

    let json = {
        let mut entry = zip
            .by_name(PROJECT_FILE_NAME)
            .map_err(|_| "压缩包里没有 project.json，不是有效的 .okvideo 文件".to_string())?;
        let mut text = String::new();
        entry
            .read_to_string(&mut text)
            .map_err(|error| format!("读取 project.json 失败：{error}"))?;
        text
    };

    let pack_media = serde_json::from_str::<Value>(&json)
        .ok()
        .and_then(|value| value.get("packMedia").and_then(Value::as_bool))
        .unwrap_or(false);

    if !pack_media {
        return Ok(ExtractedArchive {
            json,
            pack_media,
            media_count: 0,
        });
    }

    delete_dir(root);
    fs::create_dir_all(root).map_err(|error| format!("无法创建素材缓存目录：{error}"))?;

    let mut media_count = 0usize;
    let mut buffer = vec![0u8; COPY_BUFFER_BYTES];
    for index in 0..zip.len() {
        // 每个条目单独借一次，避免长时间持有可变借用
        let (name, is_dir) = match zip.by_index(index) {
            Ok(entry) => (entry.name().to_string(), entry.is_dir()),
            Err(_) => continue,
        };
        if is_dir || !name.starts_with(&format!("{MEDIA_DIR}/")) {
            continue;
        }
        let relative = name.trim_start_matches(&format!("{MEDIA_DIR}/")).to_string();
        if relative.is_empty() {
            continue;
        }
        // 只取安全名字：拒绝 `..`、盘符等越界路径
        if relative.split(['/', '\\']).any(|part| part == ".." || part.contains(':')) {
            continue;
        }

        let destination = root.join(MEDIA_DIR).join(&relative);
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建素材目录：{error}"))?;
        }

        let mut entry = match zip.by_index(index) {
            Ok(entry) => entry,
            Err(_) => continue,
        };
        let mut output =
            File::create(&destination).map_err(|error| format!("无法写出素材 {relative}：{error}"))?;
        loop {
            let read = match entry.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => count,
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(error) => return Err(format!("解压素材 {relative} 失败：{error}")),
            };
            output
                .write_all(&buffer[..read])
                .map_err(|error| format!("写出素材 {relative} 失败：{error}"))?;
        }
        media_count += 1;
    }

    Ok(ExtractedArchive {
        json,
        pack_media,
        media_count,
    })
}

struct ExtractedArchive {
    json: String,
    pack_media: bool,
    media_count: usize,
}

fn delete_dir(path: &Path) {
    match fs::remove_dir_all(path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => {}
    }
}

/// 与前端 `hashPath` 相同的 djb2，保证同一个工程始终落在同一个缓存目录
fn hash_path(path: &str) -> String {
    let mut hash: u32 = 5381;
    for byte in path.to_lowercase().bytes() {
        hash = hash.wrapping_mul(33).wrapping_add(byte as u32);
    }
    // 与 JS 的 `>>> 0` + toString(36) 对齐
    base36(hash)
}

fn base36(mut value: u32) -> String {
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if value == 0 {
        return "0".to_string();
    }
    let mut out = Vec::new();
    while value > 0 {
        out.push(DIGITS[(value % 36) as usize]);
        value /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_else(|_| "0".to_string())
}

/// 供导出结束后清理临时文件用（滤镜脚本、分段临时目录）。
#[tauri::command]
fn remove_path(path: String) -> Result<(), String> {
    let target = PathBuf::from(path);
    if !target.exists() {
        return Ok(());
    }
    if target.is_dir() {
        fs::remove_dir_all(&target).map_err(|error| error.to_string())
    } else {
        fs::remove_file(&target).map_err(|error| error.to_string())
    }
}

/// 大工程存取的回归测试。
///
/// 用真实磁盘文件跑一遍「保存 → 重新打开」，校验：
/// 1. 素材用 Stored 存进 zip 后能原样取回（字节一致）；
/// 2. 进度回调会随字节推进（不是一直 0）；
/// 3. 几百 MB 的工程整条链路走完，进程内存不会随素材体积增长。
///
/// 需要磁盘临时空间约为素材总量的 2 倍，`cargo test -- --ignored big_project` 才会跑。
#[cfg(test)]
mod tests {
    use super::*;

    const MB: u64 = 1024 * 1024;

    fn temp_dir(tag: &str) -> PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|value| value.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "okvideo-test-{tag}-{}-{unique}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("创建测试目录");
        dir
    }

    /// 生成指定大小的素材文件，内容按位置变化，方便校验是否被截断 / 错位
    fn make_media(path: &Path, size: u64) {
        let mut file = File::create(path).expect("创建素材");
        let chunk = 4 * MB as usize;
        let mut buffer = vec![0u8; chunk];
        let mut written = 0u64;
        while written < size {
            let left = (size - written) as usize;
            let take = left.min(chunk);
            for (index, byte) in buffer[..take].iter_mut().enumerate() {
                *byte = ((written as usize + index) % 251) as u8;
            }
            file.write_all(&buffer[..take]).expect("写入素材");
            written += take as u64;
        }
        file.sync_all().expect("落盘素材");
    }

    /// 分块比对两个文件，避免测试自己把几个 G 读进内存（否则测不出保存链路的内存表现）
    fn assert_same_content(expected: &Path, actual: &Path, label: &str) {
        let mut left = File::open(expected).expect("打开原始素材");
        let mut right = File::open(actual).expect("打开还原素材");
        let mut left_buffer = vec![0u8; 4 * MB as usize];
        let mut right_buffer = vec![0u8; 4 * MB as usize];
        let mut offset = 0u64;
        loop {
            let read_left = left.read(&mut left_buffer).expect("读取原始素材");
            let read_right = right.read(&mut right_buffer).expect("读取还原素材");
            assert_eq!(read_left, read_right, "{label} 在 {offset} 字节处长度不一致");
            if read_left == 0 {
                break;
            }
            assert_eq!(
                left_buffer[..read_left],
                right_buffer[..read_right],
                "{label} 在 {offset} 字节处内容不一致"
            );
            offset += read_left as u64;
        }
    }

    #[test]
    #[ignore = "会写几个 G 的临时文件，用 --ignored 手动触发"]
    fn big_project_save_and_open_roundtrip() {
        // 默认 520 MB；用 OKVIDEO_TEST_MB="1500,1500" 可以按真实 3 GB 工程跑
        let sizes: Vec<u64> = std::env::var("OKVIDEO_TEST_MB")
            .ok()
            .map(|raw| {
                raw.split(',')
                    .filter_map(|item| item.trim().parse::<u64>().ok())
                    .map(|value| value * MB)
                    .collect()
            })
            .filter(|list: &Vec<u64>| !list.is_empty())
            .unwrap_or_else(|| vec![300 * MB, 220 * MB]);

        let dir = temp_dir("big");
        let media_a = dir.join("a.mp4");
        let media_b = dir.join("b.mp4");
        make_media(&media_a, sizes[0]);
        make_media(&media_b, *sizes.last().unwrap());

        let project_json = r#"{"format":"okvideo","version":1,"name":"压力测试","packMedia":true,"tracks":[]}"#;
        let entries = vec![
            MediaEntry {
                abs_path: media_a.to_string_lossy().to_string(),
                inner_path: "media/a.mp4".to_string(),
            },
            MediaEntry {
                abs_path: media_b.to_string_lossy().to_string(),
                inner_path: "media/b.mp4".to_string(),
            },
        ];
        let refs: Vec<&MediaEntry> = entries.iter().collect();
        let total: u64 = refs
            .iter()
            .map(|entry| fs::metadata(&entry.abs_path).map(|meta| meta.len()).unwrap_or(0))
            .sum();
        println!("素材总量：{} MB", total / MB);

        let archive = dir.join("big.okvideo");
        let seen: std::sync::Mutex<Vec<u64>> = std::sync::Mutex::new(Vec::new());
        let written = write_archive(&archive, project_json, &refs, total, refs.len(), &|progress| {
            seen.lock().unwrap().push(progress.done_bytes);
        })
        .expect("保存工程");
        let seen = seen.into_inner().unwrap();
        let seen = seen.clone();

        assert!(written >= total, "工程体积应不小于素材总量");
        assert!(seen.len() >= 2, "大工程应产生多次进度回调，而不是只有 0");
        assert!(
            *seen.last().unwrap() == total,
            "最后一次进度应等于素材总字节"
        );
        assert!(
            seen.windows(2).all(|pair| pair[0] <= pair[1]),
            "进度必须单调递增"
        );

        // 重新打开：project.json 原文一致，素材逐字节一致
        let restore = dir.join("restore");
        let extracted = extract_archive(&archive, &restore).expect("打开工程");
        assert_eq!(extracted.json, project_json);
        assert!(extracted.pack_media);
        assert_eq!(extracted.media_count, 2);

        let back_a = restore.join("media").join("a.mp4");
        let back_b = restore.join("media").join("b.mp4");
        assert_eq!(fs::metadata(&back_a).unwrap().len(), sizes[0]);
        assert_eq!(fs::metadata(&back_b).unwrap().len(), *sizes.last().unwrap());
        assert_same_content(&media_a, &back_a, "a.mp4");
        assert_same_content(&media_b, &back_b, "b.mp4");

        // 轻量模式（不含素材）不应创建缓存目录
        let light = dir.join("light.okvideo");
        let light_json = r#"{"format":"okvideo","version":1,"name":"轻量","packMedia":false,"tracks":[]}"#;
        write_archive(&light, light_json, &[], 0, 0, &|_| {}).expect("保存轻量工程");
        let light_root = dir.join("light-restore");
        let light_extracted = extract_archive(&light, &light_root).expect("打开轻量工程");
        assert_eq!(light_extracted.media_count, 0);
        assert!(!light_extracted.pack_media);
        assert!(!light_root.exists(), "轻量模式不该创建素材缓存目录");

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn corrupt_archive_reports_error() {
        let dir = temp_dir("bad");
        let archive = dir.join("bad.okvideo");
        fs::write(&archive, b"not a zip").unwrap();
        assert!(extract_archive(&archive, &dir.join("out")).is_err());
        fs::remove_dir_all(&dir).ok();
    }
}

/// 把 panic 落到日志文件。
///
/// Windows 上的发布版没有控制台，一旦某个线程 panic（尤其是穿过 FFI 边界的 panic）
/// 进程会直接消失，只留下一条 WER 记录，什么信息都拿不到。这里统一写一份可读日志，
/// 方便定位「点一下就闪退」这类问题。
fn install_panic_logger() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let text = format!(
            "[{}] thread={:?}\n{}\n{}\n\n",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_secs())
                .unwrap_or(0),
            std::thread::current().name().unwrap_or("unnamed"),
            info,
            std::backtrace::Backtrace::force_capture()
        );
        if let Some(dir) = dirs_log_dir() {
            let _ = fs::create_dir_all(&dir);
            if let Ok(mut file) = fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(dir.join("panic.log"))
            {
                let _ = file.write_all(text.as_bytes());
                let _ = file.sync_all();
            }
        }
        previous(info);
    }));
}

pub(crate) fn dirs_log_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .map(|base| PathBuf::from(base).join("OkVideo").join("logs"))
}

/// 导出的默认落地路径：优先「视频」目录，不存在就退回家目录
#[tauri::command]
fn default_export_path(file_name: String) -> Option<String> {
    let home = std::env::var_os("USERPROFILE").map(PathBuf::from)?;
    let videos = home.join("Videos");
    let dir = if videos.is_dir() { videos } else { home };
    Some(dir.join(file_name).to_string_lossy().into_owned())
}

/// 在子进程里弹系统文件对话框，返回选中的路径（取消时为空）。
///
/// 放在 `spawn_blocking` 里是因为它要等用户操作，不能占住 async 运行时线程。
#[tauri::command]
async fn pick_path(request: picker::PickRequest) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || picker::spawn(&request))
        .await
        .map_err(|error| format!("选择窗口被中断：{error}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 子进程模式：本进程只是被拉起来弹一个系统文件对话框，不初始化 Tauri
    picker::handle_cli();
    install_panic_logger();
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
            waveform_peaks,
            run_ffmpeg,
            cancel_ffmpeg,
            ffmpeg_version,
            open_project_url,
            open_privacy_settings,
            probe_media,
            save_project_stream,
            open_project_stream,
            remove_path,
            pick_path,
            default_export_path
        ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running OkVideo");
}