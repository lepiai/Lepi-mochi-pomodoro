/// 全局键盘钩子：Ctrl + 空格长按触发语音对话。
/// 短按（<300ms）不触发，事件透传给系统；长按进入录音，松开结束。
/// 钩子回调只做状态记录 + 发信号，不做录音/网络等重活。
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::OnceLock;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

/// 长按阈值：按住超过这个时长才进入录音
const HOLD_MS: u64 = 300;

static TX: OnceLock<Sender<()>> = OnceLock::new();
static APP: OnceLock<AppHandle> = OnceLock::new();
/// 空格是否按下（且 Ctrl 同时按下）
static SPACE_DOWN: AtomicBool = AtomicBool::new(false);
/// 是否已经触发录音（防止重复 + 决定松开时是否收尾）
static TRIGGERED: AtomicBool = AtomicBool::new(false);

/// 启动键盘钩子（进程内只装一次）
pub fn start(app: AppHandle) {
    let _ = APP.set(app.clone());
    let (tx, rx) = mpsc::channel::<()>();
    let _ = TX.set(tx);

    // 松开事件处理线程：只有长按触发过才收尾
    std::thread::spawn(move || {
        while rx.recv().is_ok() {
            if TRIGGERED.swap(false, Ordering::Relaxed) {
                let _ = app.emit("voice_chat://status", serde_json::json!({"phase": "recognizing", "text": "识别中..."}));
                let app2 = app.clone();
                tauri::async_runtime::spawn(async move {
                    finish_recording(app2).await;
                });
            }
        }
    });

    #[cfg(windows)]
    install_hook();
}

/// 长按定时器：由 keydown 触发，HOLD_MS 后若仍按住则开始录音
fn arm_long_press() {
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(HOLD_MS));
        if SPACE_DOWN.load(Ordering::Relaxed) && !TRIGGERED.load(Ordering::Relaxed) {
            if let Some(app) = APP.get() {
                // 未启用时不触发，事件透传给系统
                let enabled = app.state::<crate::AppState>().settings.lock().unwrap().voice_chat.enabled;
                if !enabled {
                    return;
                }
                let state = app.state::<super::VoiceChatState>();
                match state.recorder.start() {
                    Ok(()) => {
                        TRIGGERED.store(true, Ordering::Relaxed);
                        let _ = app.emit("voice_chat://status", serde_json::json!({"phase": "recording", "text": "正在聆听..."}));
                    }
                    Err(e) => {
                        SPACE_DOWN.store(false, Ordering::Relaxed);
                        let _ = app.emit("voice_chat://status", serde_json::json!({"phase": "error", "text": e}));
                    }
                }
            }
        }
    });
}

async fn finish_recording(app: AppHandle) {
    let state = app.state::<super::VoiceChatState>();
    let wav = match state.recorder.stop() {
        Ok(w) => w,
        Err(e) => {
            let _ = app.emit("voice_chat://status", serde_json::json!({"phase": "error", "text": e}));
            return;
        }
    };
    if let Err(e) = super::run_conversation(app.clone(), wav).await {
        let _ = app.emit("voice_chat://status", serde_json::json!({"phase": "error", "text": e}));
    }
}

#[cfg(windows)]
fn install_hook() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetMessageW, SetWindowsHookExW, TranslateMessage, MSG, WH_KEYBOARD_LL,
    };

    std::thread::spawn(move || unsafe {
        let hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(key_proc), std::ptr::null_mut(), 0);
        if hook.is_null() {
            eprintln!("[voice_chat] 键盘钩子安装失败");
            return;
        }
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
        }
    });
}

#[cfg(not(windows))]
fn install_hook() {}

#[cfg(windows)]
unsafe extern "system" fn key_proc(code: i32, wparam: usize, lparam: isize) -> isize {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_SPACE};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, KBDLLHOOKSTRUCT, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    if code >= 0 {
        let info = &*(lparam as *const KBDLLHOOKSTRUCT);
        let vk = info.vkCode;
        let ctrl_down = (GetAsyncKeyState(VK_CONTROL as i32) as u16 & 0x8000) != 0;
        match wparam as u32 {
            WM_KEYDOWN | WM_SYSKEYDOWN => {
                if vk == VK_SPACE as u32 && ctrl_down && !SPACE_DOWN.load(Ordering::Relaxed) {
                    SPACE_DOWN.store(true, Ordering::Relaxed);
                    arm_long_press();
                }
            }
            WM_KEYUP | WM_SYSKEYUP => {
                if vk == VK_SPACE as u32 && SPACE_DOWN.load(Ordering::Relaxed) {
                    SPACE_DOWN.store(false, Ordering::Relaxed);
                    if let Some(tx) = TX.get() {
                        let _ = tx.send(());
                    }
                }
            }
            _ => {}
        }
    }
    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}
