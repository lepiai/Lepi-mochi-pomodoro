/// 划词翻译：全局监听鼠标，选中文本（拖选或双击）后自动复制并翻译，
/// 桌宠头顶先显示「收到，翻译中...」气泡，语音真正开播时收起。
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

use crate::announce;
use crate::settings::Translate;
use crate::{translate, AppState};

static APP: OnceLock<AppHandle> = OnceLock::new();
static DOWN_POS: Mutex<(i32, i32)> = Mutex::new((0, 0));
static LAST_UP: Mutex<Option<(Instant, i32, i32)>> = Mutex::new(None);
static LAST_TEXT: Mutex<Option<(String, Instant)>> = Mutex::new(None);

/// 启动全局鼠标监听（只装一次，进程生命周期内常驻）
pub fn start(app: AppHandle) {
    if APP.set(app).is_err() {
        return;
    }
    start_hook();
}

#[cfg(windows)]
fn start_hook() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, GetMessageW, SetWindowsHookExW, TranslateMessage, MSG, WH_MOUSE_LL,
    };

    std::thread::spawn(move || unsafe {
        let hook = SetWindowsHookExW(WH_MOUSE_LL, Some(hook_proc), std::ptr::null_mut(), 0);
        if hook.is_null() {
            if let Some(app) = APP.get() {
                announce::log(app, "WARN", "划词监听启动失败（SetWindowsHookEx 返回 0）");
            }
            return;
        }
        if let Some(app) = APP.get() {
            announce::log(app, "INFO", "划词监听已启动：选中文本后自动翻译");
        }
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}

#[cfg(not(windows))]
fn start_hook() {}

#[cfg(windows)]
unsafe extern "system" fn hook_proc(
    code: i32,
    wparam: usize,
    lparam: isize,
) -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, MSLLHOOKSTRUCT, WM_LBUTTONDOWN, WM_LBUTTONUP,
    };

    if code >= 0 {
        let info = &*(lparam as *const MSLLHOOKSTRUCT);
        let (x, y) = (info.pt.x, info.pt.y);
        match wparam as u32 {
            WM_LBUTTONDOWN => {
                *DOWN_POS.lock().unwrap() = (x, y);
            }
            WM_LBUTTONUP => {
                let (dx, dy) = {
                    let d = *DOWN_POS.lock().unwrap();
                    (x - d.0, y - d.1)
                };
                let dragged = dx.abs() > 8 || dy.abs() > 8;
                // 双击选词：两次抬起间隔 <400ms 且位置几乎不变
                let double = {
                    let mut last = LAST_UP.lock().unwrap();
                    let is_double = last
                        .as_ref()
                        .map(|(t, lx, ly)| {
                            t.elapsed() < Duration::from_millis(400)
                                && (x - lx).abs() < 6
                                && (y - ly).abs() < 6
                        })
                        .unwrap_or(false);
                    *last = Some((Instant::now(), x, y));
                    is_double
                };
                // 只处理外部应用里的选中，避免在面板里选字也触发
                if (dragged || double) && !foreground_is_ours() {
                    spawn_capture();
                }
            }
            _ => {}
        }
    }
    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}

#[cfg(windows)]
fn foreground_is_ours() -> bool {
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId,
    };
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        pid == GetCurrentProcessId()
    }
}

/// 选中结束后：把选中内容复制进剪贴板，读出来交给翻译流程
fn spawn_capture() {
    let Some(app) = APP.get().cloned() else {
        return;
    };
    std::thread::spawn(move || {
        // 等用户彻底松开鼠标，再模拟复制
        std::thread::sleep(Duration::from_millis(120));
        if !translate_enabled(&app) {
            return;
        }
        // 先记下剪贴板序列号：模拟 Ctrl+C 后只有序列号变了，才说明这次真的复制到了新内容。
        let seq_before = clipboard_seq();
        send_copy_selection();
        let mut copied = false;
        for _ in 0..12 {
            std::thread::sleep(Duration::from_millis(40));
            if clipboard_seq() != seq_before {
                copied = true;
                break;
            }
        }
        if !copied {
            // 复制没生效（焦点丢失 / 没有选中 / 快捷键被拦截）：直接放弃，
            // 避免把上一次遗留的剪贴板文本当成新选中反复朗读。
            announce::log(&app, "INFO", "划词复制未生效（剪贴板未变化），跳过本次");
            return;
        }
        // 序列号变化后再等一拍，确保剪贴板内容已可读
        std::thread::sleep(Duration::from_millis(60));

        let text = read_clipboard_text();
        let trimmed = text.trim().to_string();
        if trimmed.is_empty() {
            return;
        }
        {
            let mut last = LAST_TEXT.lock().unwrap();
            let recent_same = last
                .as_ref()
                .map(|(t, at)| t == &trimmed && at.elapsed() < Duration::from_millis(2500))
                .unwrap_or(false);
            if recent_same {
                return;
            }
            *last = Some((trimmed.clone(), Instant::now()));
        }
        announce::log(&app, "INFO", &format!("划词捕获 {} 字", trimmed.chars().count()));

        tauri::async_runtime::spawn(async move {
            if let Err(e) = translate_flow(&app, &trimmed).await {
                announce::log(&app, "WARN", &format!("划词翻译失败: {e}"));
            }
        });
    });
}

fn translate_enabled(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    let guard = state.settings.lock().unwrap();
    guard.translate.enabled
}

fn read_clipboard_text() -> String {
    arboard::Clipboard::new()
        .and_then(|mut c| c.get_text())
        .unwrap_or_default()
}

/// 剪贴板序列号：每次剪贴板内容被写入都会自增，用来判断 Ctrl+C 是否真的生效
#[cfg(windows)]
fn clipboard_seq() -> u32 {
    use windows_sys::Win32::System::DataExchange::GetClipboardSequenceNumber;
    unsafe { GetClipboardSequenceNumber() }
}

#[cfg(not(windows))]
fn clipboard_seq() -> u32 {
    0
}

/// 模拟按一次 Ctrl+C，把当前选中的文本复制进剪贴板
#[cfg(windows)]
fn send_copy_selection() {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL, VK_C,
    };

    fn key(vk: u16, up: bool) -> INPUT {
        let mut input: INPUT = unsafe { std::mem::zeroed() };
        input.r#type = INPUT_KEYBOARD;
        input.Anonymous.ki = KEYBDINPUT {
            wVk: vk,
            wScan: 0,
            dwFlags: if up { KEYEVENTF_KEYUP } else { 0 },
            time: 0,
            dwExtraInfo: 0,
        };
        input
    }

    let inputs = [
        key(VK_CONTROL, false),
        key(VK_C, false),
        key(VK_C, true),
        key(VK_CONTROL, true),
    ];
    unsafe {
        SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        );
    }
}

#[cfg(not(windows))]
fn send_copy_selection() {}

/// 发送 translate://status 事件给前端设置卡片显示状态
fn emit_status(app: &AppHandle, payload: serde_json::Value) {
    let kind = payload.get("kind").and_then(|v| v.as_str()).unwrap_or("?");
    announce::log(app, "INFO", &format!("translate://status emit kind={kind}"));
    let _ = app.emit("translate://status", payload);
}

fn set_last_translate(app: &AppHandle, kind: &str, text: impl Into<String>) {
    let state = app.state::<AppState>();
    *state.last_translate.lock().unwrap() = Some((kind.to_string(), text.into()));
}

fn snapshot_state(app: &AppHandle) -> serde_json::Value {
    let state = app.state::<AppState>();
    let enabled = state.settings.lock().unwrap().translate.enabled;
    let (last_kind, last_text) = state
        .last_translate
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_else(|| ("".to_string(), "".to_string()));
    serde_json::json!({
        "enabled": enabled,
        "lastKind": last_kind,
        "lastText": last_text,
    })
}

/// 前端主动拉取当前状态（挂载早于事件时兜底）
#[tauri::command]
pub fn translate_status_get(app: AppHandle) -> serde_json::Value {
    snapshot_state(&app)
}

/// 后端直接翻译指定文本（不读剪贴板），给前端「测试翻译」按钮用
#[tauri::command]
pub async fn translate_text(app: AppHandle, text: String) -> Result<String, String> {
    let (voice_cfg, translate_cfg, sound_cfg) = {
        let state = app.state::<AppState>();
        let s = state.settings.lock().unwrap();
        (s.voice.clone(), s.translate.clone(), s.sound.clone())
    };
    let announced = run(&app, &translate_cfg, &text).await?;
    let _ = app.emit_to(
        "pet",
        "pet://say",
        serde_json::json!({"text": announced, "kind": "translate"}),
    );
    if voice_cfg.enabled {
        let _ = announce::speak(&app, &announced, &voice_cfg, sound_cfg.volume, false, false).await;
    }
    set_last_translate(&app, "success", &announced);
    emit_status(
        &app,
        serde_json::json!({
            "kind": "last_result",
            "lastKind": "success",
            "lastText": &announced,
        }),
    );
    Ok(announced)
}

/// 翻译一段文本并完成「气泡 → 翻译 → 语音」整条链路
async fn translate_flow(app: &AppHandle, text: &str) -> Result<(), String> {
    let (voice_cfg, translate_cfg, sound_cfg) = {
        let state = app.state::<AppState>();
        let s = state.settings.lock().unwrap();
        (s.voice.clone(), s.translate.clone(), s.sound.clone())
    };

    // 纯中文直出不需要「翻译中」等待态，避免误报和气泡闪烁
    let direct = !translate::needs_llm(text);
    if !direct {
        let _ = app.emit_to(
            "pet",
            "pet://say",
            serde_json::json!({ "text": "收到，翻译中...", "kind": "translate_pending" }),
        );
        set_last_translate(app, "translating", "正在翻译…");
        emit_status(
            app,
            serde_json::json!({"kind": "last_result", "lastKind": "translating", "lastText": "正在翻译…"}),
        );
    }

    match run(app, &translate_cfg, text).await {
        Ok(announced) => {
            if voice_cfg.enabled {
                if direct {
                    let _ = app.emit_to(
                        "pet",
                        "pet://say",
                        serde_json::json!({"text": announced.clone(), "kind": "translate"}),
                    );
                    let _ = announce::speak(
                        app,
                        &announced,
                        &voice_cfg,
                        sound_cfg.volume,
                        false,
                        false,
                    )
                    .await;
                } else {
                    // 翻译完成 → 合成语音 → 真正开播那一刻收起等待气泡
                    let _ = announce::speak(
                        app,
                        &announced,
                        &voice_cfg,
                        sound_cfg.volume,
                        false,
                        true,
                    )
                    .await;
                }
            } else {
                let _ = app.emit_to(
                    "pet",
                    "pet://say",
                    serde_json::json!({"text": announced, "kind": "translate"}),
                );
            }
            set_last_translate(app, "success", &announced);
            emit_status(
                app,
                serde_json::json!({
                    "kind": "last_result",
                    "lastKind": "success",
                    "lastText": &announced,
                }),
            );
            Ok(())
        }
        Err(e) => {
            let msg = format!("翻译失败：{e}");
            let _ = app.emit_to(
                "pet",
                "pet://say",
                serde_json::json!({"text": msg, "kind": "translate_error"}),
            );
            if voice_cfg.enabled {
                let _ = announce::speak(app, &msg, &voice_cfg, sound_cfg.volume, false, false).await;
            }
            set_last_translate(app, "error", &msg);
            emit_status(
                app,
                serde_json::json!({
                    "kind": "last_result",
                    "lastKind": "error",
                    "lastText": &msg,
                }),
            );
            Err(e)
        }
    }
}

async fn run(app: &AppHandle, cfg: &Translate, text: &str) -> Result<String, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("没有可用文本".into());
    }
    let input: String = trimmed.chars().take(translate::MAX_CHARS).collect();
    // 方案 2：先本地判定，纯中文直接播报原文，不碰 API Key 与网络
    if !translate::needs_llm(&input) {
        announce::log(
            app,
            "INFO",
            &format!("纯中文直出，跳过大模型 in={}B", input.chars().count()),
        );
        return Ok(input);
    }
    if cfg.api_key.trim().is_empty() {
        return Err("翻译 API Key 未配置，去设置里填一下吧".into());
    }
    match translate::translate(cfg, &input).await {
        Ok(zh) => {
            announce::log(
                app,
                "INFO",
                &format!(
                    "翻译完成 model={} in={}B out={}B",
                    cfg.model,
                    input.chars().count(),
                    zh.chars().count()
                ),
            );
            Ok(zh)
        }
        Err(e) => {
            announce::log(app, "WARN", &format!("翻译接口失败: {e}"));
            Err(e)
        }
    }
}
