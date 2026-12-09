//! 在独立子进程里运行系统文件对话框。
//!
//! 系统「另存为 / 打开」对话框不是本程序的代码：它会把 explorerframe、缩略图缓存、
//! 属性处理程序、便携设备 / DLNA 等一堆 shell 扩展加载进**调用者进程**里。任何一个
//! 扩展在这种情况下挂掉，整个编辑器就会跟着消失——用户看到的就是「一点浏览就闪退」，
//! 而 WER 里只留下 `APPCRASH` + `KERNELBASE.dll`，没有任何可读信息。
//!
//! 所以这里把对话框挪出去：父进程只负责 `okvideo.exe --pick-dialog <json>` 拉起一个
//! 子进程、拿回选中的路径。子进程崩掉时父进程只会收到一个异常退出码，编辑器本身
//! 毫发无损，前端可以退化成「手动填写路径」。

use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::PathBuf;

/// 子进程模式标识，出现在命令行第一个参数
pub const PICK_ARG: &str = "--pick-dialog";
/// 子进程把结果写在标准输出的这一行里
const RESULT_PREFIX: &str = "PICKED:";

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PickFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PickRequest {
    /// `save` 保存文件 / `open` 打开文件 / `dir` 选择文件夹
    pub kind: String,
    pub title: String,
    /// 保存时的默认文件名
    pub file_name: String,
    /// 对话框打开时所在的目录
    pub directory: String,
    pub filters: Vec<PickFilter>,
    /// 打开文件时是否允许多选
    pub multiple: bool,
    /// 子进程把结果写在这个文件里（标准输出在部分环境下拿不到，文件最稳）
    pub result_path: String,
}

/// 父进程入口：拉起子进程并取回结果。用户取消时返回空列表。
pub fn spawn(request: &PickRequest) -> Result<Vec<String>, String> {
    let exe = std::env::current_exe().map_err(|error| format!("无法定位程序自身：{error}"))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or(0);
    let result_path = std::env::temp_dir().join(format!(
        "okvideo-pick-{}-{stamp}.json",
        std::process::id()
    ));

    let mut request = request.clone();
    request.result_path = result_path.to_string_lossy().into_owned();
    let payload = serde_json::to_string(&request).map_err(|error| error.to_string())?;

    let mut command = std::process::Command::new(exe);
    command.arg(PICK_ARG);
    command.stdin(std::process::Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // 子进程是 GUI 程序，别让它在后台闪一个控制台窗口
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    // 请求体走标准输入：命令行在 Windows 上有长度与转义两重坑，JSON 里又全是引号
    let mut child = command
        .spawn()
        .map_err(|error| format!("无法打开选择窗口：{error}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(payload.as_bytes());
    }

    let output = child
        .wait_with_output()
        .map_err(|error| format!("选择窗口异常结束：{error}"))?;
    trace(&format!(
        "parent status={:?} resultFile={}",
        output.status,
        result_path.is_file()
    ));

    // 结果优先从文件读；标准输出在一些环境下拿不到，只当兜底
    let from_file = std::fs::read_to_string(&result_path).ok();
    let _ = std::fs::remove_file(&result_path);
    let stdout = String::from_utf8_lossy(&output.stdout);

    if let Some(text) = from_file
        .as_deref()
        .or_else(|| stdout.lines().find_map(|line| line.trim().strip_prefix(RESULT_PREFIX)))
    {
        return Ok(serde_json::from_str(text.trim()).unwrap_or_default());
    }

    if output.status.success() {
        // 用户取消
        return Ok(Vec::new());
    }

    let code = match output.status.code() {
        Some(value) => format!("退出码 {value}"),
        None => "被系统强制终止".to_owned(),
    };

    Err(format!("系统文件对话框异常退出（{code}）"))
}

/// 子进程入口：命中了 `--pick-dialog` 就弹对话框、打印结果并退出。
///
/// 返回 true 表示当前进程就是选择器子进程，调用方不应再启动 Tauri。
pub fn handle_cli() -> bool {
    let mut args = std::env::args();
    let _ = args.next();
    if args.next().as_deref() != Some(PICK_ARG) {
        return false;
    }

    let code = match read_payload() {
        Ok(payload) => match serde_json::from_str::<PickRequest>(&payload) {
            Ok(request) => show(&request),
            Err(error) => {
                eprintln!("无法解析选择请求：{error}");
                2
            }
        },
        Err(error) => {
            eprintln!("无法读取选择请求：{error}");
            2
        }
    };
    std::process::exit(code)
}

fn read_payload() -> std::io::Result<String> {
    let mut buffer = String::new();
    std::io::stdin().read_to_string(&mut buffer)?;
    Ok(buffer)
}

fn show(request: &PickRequest) -> i32 {
    trace(&format!(
        "start kind={} name={} dir={} parentless",
        request.kind, request.file_name, request.directory
    ));
    let mut dialog = rfd::FileDialog::new();
    if !request.title.is_empty() {
        dialog = dialog.set_title(request.title.as_str());
    }
    if !request.directory.is_empty() {
        dialog = dialog.set_directory(request.directory.as_str());
    }
    for filter in &request.filters {
        if filter.extensions.is_empty() {
            continue;
        }
        let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        let name = if filter.name.is_empty() {
            "文件"
        } else {
            filter.name.as_str()
        };
        dialog = dialog.add_filter(name, &extensions);
    }

    match request.kind.as_str() {
        "save" => {
            if !request.file_name.is_empty() {
                dialog = dialog.set_file_name(request.file_name.as_str());
            }
            report(request, dialog.save_file().map(|path| vec![path]));
        }
        "dir" => report(request, dialog.pick_folder().map(|path| vec![path])),
        _ => {
            if request.multiple {
                report(request, dialog.pick_files());
            } else {
                report(request, dialog.pick_file().map(|path| vec![path]));
            }
        }
    }
    0
}

fn report(request: &PickRequest, paths: Option<Vec<PathBuf>>) {
    let list: Vec<String> = paths
        .unwrap_or_default()
        .into_iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect();
    let json = serde_json::to_string(&list).unwrap_or_else(|_| "[]".to_owned());

    trace(&format!("done count={}", list.len()));
    if !request.result_path.is_empty() {
        let _ = std::fs::write(&request.result_path, &json);
    }
    println!("{RESULT_PREFIX}{json}");
    let _ = std::io::stdout().flush();
}

/// 记录选择器子进程的运行轨迹，出问题时能看出是没弹出来还是被系统终止了
fn trace(message: &str) {
    let Some(dir) = crate::dirs_log_dir() else {
        return;
    };
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("picker.log"))
    {
        let _ = writeln!(file, "{} pid={} {}", now_stamp(), std::process::id(), message);
    }
}

fn now_stamp() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or(0)
}