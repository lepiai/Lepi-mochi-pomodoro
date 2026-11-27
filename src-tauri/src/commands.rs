// ===== 窗口 / 应用级命令 =====

use tauri::Manager;

#[tauri::command]
pub fn panel_show(app: tauri::AppHandle, tab: Option<String>) {
    crate::show_panel(&app, tab);
}

#[tauri::command]
pub fn panel_hide(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("panel") {
        let _ = win.hide();
    }
}

#[tauri::command]
pub fn pet_set_dragging(state: tauri::State<'_, crate::AppState>, dragging: bool) {
    *state.pet_dragging.lock().unwrap() = if dragging {
        Some(std::time::Instant::now())
    } else {
        None
    };
}

#[tauri::command]
pub fn about_show(app: tauri::AppHandle) {
    crate::show_about(&app);
}

#[tauri::command]
pub fn app_quit(app: tauri::AppHandle) {
    crate::quit_app(&app);
}

/// 桌宠快捷启动：exe 直接拉起，其余（.lnk / 文档 / URL）交给系统默认程序。
/// 需要管理员权限的程序会先报 740，这时改用 ShellExecuteW("runas") 弹 UAC 授权。
#[tauri::command]
pub fn launch_app(path: String) -> Result<(), String> {
    let path = path.trim().to_string();
    if path.is_empty() {
        return Err("快捷方式路径为空".into());
    }
    let lower = path.to_lowercase();
    let spawn_result = if lower.ends_with(".exe") {
        std::process::Command::new(&path).spawn()
    } else {
        std::process::Command::new("explorer").arg(&path).spawn()
    };
    match spawn_result {
        Ok(_) => Ok(()),
        Err(e) => {
            let needs_elevation = e.raw_os_error() == Some(740);
            #[cfg(windows)]
            if needs_elevation {
                return launch_elevated(&path);
            }
            let hint = if needs_elevation {
                "；该程序需要管理员权限，请确认系统 UAC 设置"
            } else {
                ""
            };
            Err(format!("启动失败：{e}{hint}"))
        }
    }
}

/// 以管理员权限启动：ShellExecuteW 的 runas 会走 UAC 提示，用户确认后拉起目标程序
#[cfg(windows)]
fn launch_elevated(path: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let verb = wide("runas");
    let file = wide(path);
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    let code = result as usize;
    if code > 32 {
        return Ok(());
    }
    let detail = match code {
        2 => "找不到文件",
        3 => "找不到路径",
        5 => "用户取消了管理员授权",
        8 => "系统资源不足",
        26 => "文件关联错误",
        27 => "权限验证失败",
        _ => "系统拒绝了启动请求",
    };
    Err(format!("启动失败：{detail}（ShellExecute 错误码 {code}）"))
}

/// 齿轮弹出快捷启动菜单期间临时关闭点击穿透，让菜单项可点
#[tauri::command]
pub fn pet_set_interactive(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::AppState>,
    on: bool,
) {
    *state.interactive.lock().unwrap() = on;
    if let Some(win) = app.get_webview_window("pet") {
        if on {
            let _ = win.set_ignore_cursor_events(false);
        }
    }
}

/// 分享卡 PNG 落盘：优先保存到"图片"文件夹，失败回落配置目录，返回完整路径
#[tauri::command]
pub fn share_card_save(
    state: tauri::State<'_, crate::AppState>,
    data_base64: String,
    file_name: String,
) -> Result<String, String> {
    let bytes = decode_base64(&data_base64).ok_or_else(|| "分享卡数据解析失败".to_string())?;
    let dir = std::env::var("USERPROFILE")
        .map(|p| std::path::PathBuf::from(p).join("Pictures"))
        .unwrap_or_else(|_| state.config_dir.clone());
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe_name: String = file_name
        .chars()
        .map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c })
        .collect();
    let path = dir.join(format!("{safe_name}.png"));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

/// 极简 base64 解码（分享卡 dataURL 用），不依赖额外 crate
fn decode_base64(input: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let bytes: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    let mut chunks = bytes.chunks_exact(4);
    for chunk in &mut chunks {
        if chunk[3] == b'=' {
            let a = val(chunk[0])?;
            let b = val(chunk[1])?;
            let c = val(chunk[2]).unwrap_or(0);
            out.push((a << 2) | (b >> 4));
            if chunk[2] != b'=' {
                out.push((b << 4) | (c >> 2));
            }
            break;
        }
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let c = val(chunk[2])?;
        let d = val(chunk[3])?;
        out.push((a << 2) | (b >> 4));
        out.push((b << 4) | (c >> 2));
        out.push((c << 6) | d);
    }
    if chunks.remainder().len() == 2 {
        let r = chunks.remainder();
        let a = val(r[0])?;
        let b = val(r[1])?;
        out.push((a << 2) | (b >> 4));
    }
    Some(out)
}
