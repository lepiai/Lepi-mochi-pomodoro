/// 全局键盘钩子：Ctrl + ~ 长按触发语音对话。
/// 短按（<300ms）不触发，事件透传给系统；长按进入录音，松开结束。
/// 用 ~（VK_OEM_3）而非空格：Ctrl+空格是中文输入法的中英文切换热键，会被 IME 抢先吞掉；
/// ~ 键不撞任何输入法切换组合，中文/英文输入状态下都能拿到事件。
/// 钩子回调只做状态记录 + 发信号，不做录音/网络等重活。
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

/// 长按阈值：按住超过这个时长才进入录音
const HOLD_MS: u64 = 300;

static APP: OnceLock<AppHandle> = OnceLock::new();
/// Ctrl 是否按下：自己从 keydown/keyup 维护，不用 GetAsyncKeyState
/// （钩子回调里 GetAsyncKeyState 在输入法介入时极不可靠）
static CTRL_DOWN: AtomicBool = AtomicBool::new(false);
/// 空格是否按下（且 Ctrl 同时按下）
static SPACE_DOWN: AtomicBool = AtomicBool::new(false);
/// 本次按键是否已经进入录音（防止重复 + 决定松开时是否收尾）
static RECORDING: AtomicBool = AtomicBool::new(false);

/// 统一日志入口：写 config_dir/voice.log，release 下也能事后排查
fn vlog(app: &AppHandle, msg: &str) {
    crate::announce::log(app, "VC", msg);
}

/// 启动键盘钩子（进程内只装一次）
pub fn start(app: AppHandle) {
    let _ = APP.set(app.clone());
    #[cfg(windows)]
    install_hook();
    vlog(&app, "键盘钩子已安装：Ctrl+~ 长按 300ms 说话");
}

/// 开始录音（键盘长按 / 面板测试按钮共用）
pub fn begin_recording(app: &AppHandle) -> Result<(), String> {
    let enabled = app.state::<crate::AppState>().settings.lock().unwrap().voice_chat.enabled;
    if !enabled {
        vlog(app, "触发但功能未启用，跳过");
        let _ = app.emit("voice_chat://status", json!({"phase": "disabled", "text": "语音对话未开启，去设置里打开"}));
        return Ok(());
    }
    let state = app.state::<super::VoiceChatState>();
    match state.recorder.start() {
        Ok(()) => {
            RECORDING.store(true, Ordering::Relaxed);
            vlog(app, "录音开始（麦克风已打开）");
            let _ = app.emit("voice_chat://status", json!({"phase": "recording", "text": "在听，说吧…松开结束"}));
        }
        Err(e) => {
            vlog(app, &format!("录音启动失败: {e}"));
            let _ = app.emit("voice_chat://status", json!({"phase": "error", "text": e}));
        }
    }
    Ok(())
}

/// 结束录音：把 WAV 交给 STT→LLM→TTS 链路
pub fn end_recording(app: &AppHandle) {
    if !RECORDING.swap(false, Ordering::Relaxed) {
        vlog(app, "松开空格，但当前未在录音，忽略");
        return;
    }
    vlog(app, "松开空格，进入识别");
    let _ = app.emit("voice_chat://status", json!({"phase": "recognizing", "text": "识别中…"}));
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        finish_recording(app2).await;
    });
}

async fn finish_recording(app: AppHandle) {
    let state = app.state::<super::VoiceChatState>();
    let wav = match state.recorder.stop() {
        Ok(w) => w,
        Err(e) => {
            vlog(&app, &format!("停止录音失败: {e}"));
            let _ = app.emit("voice_chat://status", json!({"phase": "error", "text": e}));
            return;
        }
    };
    vlog(&app, &format!("录音结束，WAV {} 字节，开始识别", wav.len()));
    if let Err(e) = super::run_conversation(app.clone(), wav).await {
        vlog(&app, &format!("对话链路失败: {e}"));
        let _ = app.emit("voice_chat://status", json!({"phase": "error", "text": e}));
    }
}

/// 面板测试按钮：点一下开始录音，再点一下结束（绕开全局快捷键）
#[tauri::command]
pub fn voice_chat_record_toggle(app: AppHandle) -> Result<bool, String> {
    let state = app.state::<super::VoiceChatState>();
    if state.recorder.is_recording() {
        vlog(&app, "面板按钮：停止录音");
        end_recording(&app);
        Ok(false)
    } else {
        vlog(&app, "面板按钮：开始录音");
        begin_recording(&app)?;
        Ok(true)
    }
}

/// 长按定时器：由 keydown 触发，HOLD_MS 后若仍按住则开始录音
fn arm_long_press() {
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_millis(HOLD_MS));
        if SPACE_DOWN.load(Ordering::Relaxed) && !RECORDING.load(Ordering::Relaxed) {
            if let Some(app) = APP.get() {
                vlog(app, "长按 300ms 到达，触发录音");
                let _ = begin_recording(app);
            }
        }
    });
}

#[cfg(windows)]
fn install_hook() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetMessageW, SetWindowsHookExW, TranslateMessage, MSG, WH_KEYBOARD_LL,
    };

    std::thread::spawn(move || unsafe {
        let hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(key_proc), std::ptr::null_mut(), 0);
        if hook.is_null() {
            if let Some(app) = APP.get() {
                vlog(app, "键盘钩子安装失败");
            }
            return;
        }
        if let Some(app) = APP.get() {
            vlog(app, "键盘钩子安装成功");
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
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        VK_CONTROL, VK_LCONTROL, VK_OEM_3, VK_RCONTROL,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, KBDLLHOOKSTRUCT, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    if code >= 0 {
        let info = &*(lparam as *const KBDLLHOOKSTRUCT);
        let vk = info.vkCode;
        // Ctrl 用左右 Ctrl 的 keydown/keyup 自己维护，不依赖 GetAsyncKeyState
        let is_ctrl = vk == VK_CONTROL as u32 || vk == VK_LCONTROL as u32 || vk == VK_RCONTROL as u32;
        match wparam as u32 {
            WM_KEYDOWN | WM_SYSKEYDOWN => {
                if is_ctrl {
                    CTRL_DOWN.store(true, Ordering::Relaxed);
                } else if vk == VK_OEM_3 as u32 && CTRL_DOWN.load(Ordering::Relaxed) && !SPACE_DOWN.load(Ordering::Relaxed) {
                    SPACE_DOWN.store(true, Ordering::Relaxed);
                    if let Some(app) = APP.get() {
                        vlog(app, "检测到 Ctrl+~ 按下");
                    }
                    arm_long_press();
                }
            }
            WM_KEYUP | WM_SYSKEYUP => {
                if is_ctrl {
                    CTRL_DOWN.store(false, Ordering::Relaxed);
                } else if vk == VK_OEM_3 as u32 && SPACE_DOWN.load(Ordering::Relaxed) {
                    SPACE_DOWN.store(false, Ordering::Relaxed);
                    if let Some(app) = APP.get() {
                        vlog(app, "Ctrl+~ 松开");
                    }
                    if RECORDING.load(Ordering::Relaxed) {
                        if let Some(app) = APP.get() {
                            end_recording(app);
                        }
                    }
                }
            }
            _ => {}
        }
    }
    CallNextHookEx(std::ptr::null_mut(), code, wparam, lparam)
}
