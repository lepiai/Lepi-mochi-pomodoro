pub mod announce;
mod commands;
mod db;
mod selection;
mod settings;
pub mod translate;
mod timer;
pub mod voice_chat;

use std::sync::Mutex;
use std::time::Duration;

use rusqlite::Connection;
use tauri::{
    Emitter, Manager,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::settings::Settings;
use crate::timer::{Engine, EngineConfig, Phase};

pub struct AppState {
    pub engine: Mutex<Engine>,
    pub db: Mutex<Connection>,
    pub settings: Mutex<Settings>,
    pub config_dir: std::path::PathBuf,
    /// 拖动开始时间：拖动期间暂停穿透探测，3 秒未收到结束信号则自动失效，防止卡死
    pub pet_dragging: Mutex<Option<std::time::Instant>>,
    /// 快捷启动菜单打开期间强制窗口可交互（禁用点击穿透）
    pub interactive: Mutex<bool>,
    /// 窗口位置变更后待落盘
    pos_dirty: Mutex<bool>,
    /// 最后一次翻译结果：(kind, text)，前端 mount 时主动拉取一次，避免错过 setup 阶段的事件
    pub last_translate: Mutex<Option<(String, String)>>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 单实例：重复启动只唤出已有窗口，避免两个实例互抢 WebView2 数据目录
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("pet") {
                let _ = win.show();
            }
            show_panel(app, Some("timer".into()));
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            std::fs::create_dir_all(&config_dir)?;

            let conn = Connection::open(config_dir.join("mochi.db"))?;
            db::run_migrations(&conn)?;

            let settings = Settings::load(&config_dir)?;
            let engine = Engine::new(EngineConfig::from(&settings));

            app.manage(AppState {
                engine: Mutex::new(engine),
                db: Mutex::new(conn),
                settings: Mutex::new(settings),
                config_dir,
                pet_dragging: Mutex::new(None),
                interactive: Mutex::new(false),
                pos_dirty: Mutex::new(false),
                last_translate: Mutex::new(None),
            });
            // 语音对话状态：单独 manage，voice_chat 模块用 app.state::<VoiceChatState>() 读取。
            // 之前只作为 AppState 字段存在，导致长按触发时 app.state::<VoiceChatState>() 直接 panic。
            app.manage(voice_chat::VoiceChatState::default());

            setup_pet_window(app);
            setup_panel_window(app);
            setup_about_window(app);
            setup_tray(app)?;
            start_ticker(app.handle().clone());
            start_cursor_watcher(app.handle().clone());
            start_reminder_watcher(app.handle().clone());

            // 划词翻译：全局监听鼠标，选中文本即自动翻译
            selection::start(app.handle().clone());
            // 语音对话：Ctrl+空格长按（未启用时钩子也装但不触发，开关在设置里）
            voice_chat::start(app.handle());

            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    // 关闭面板 / 关于 = 隐藏；桌宠永远不退出，退出走托盘菜单
                    api.prevent_close();
                    if window.label() == "panel" || window.label() == "about" {
                        let _ = window.hide();
                    }
                }
                tauri::WindowEvent::Moved(pos) => {
                    if window.label() == "pet" {
                        if let Some(state) = app.try_state::<AppState>() {
                            let mut s = state.settings.lock().unwrap();
                            s.window = settings::WindowPos {
                                x: Some(pos.x as f64),
                                y: Some(pos.y as f64),
                            };
                            *state.pos_dirty.lock().unwrap() = true;
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            timer::timer_start,
            timer::timer_pause,
            timer::timer_toggle,
            timer::timer_reset,
            timer::timer_skip,
            timer::timer_snapshot,
            timer::timer_set_phase,
            db::task_list,
            db::task_create,
            db::task_update,
            db::task_delete,
            db::task_set_current,
            db::stats_today,
            db::stats_week,
            settings::settings_get,
            settings::settings_save,
            settings::settings_save_window,
            settings::settings_save_voice,
            settings::settings_save_translate,
            settings::settings_save_voice_chat,
            announce::pet_line,
            announce::voice_test,
            selection::translate_text,
            selection::translate_status_get,
            voice_chat::voice_chat_set_enabled,
            voice_chat::voice_chat_set_style,
            voice_chat::voice_chat_get_status,
            voice_chat::voice_chat_clear,
            voice_chat::voice_chat_comfy_test,
            voice_chat::hotkey::voice_chat_record_toggle,
            commands::panel_show,
            commands::panel_hide,
            commands::pet_set_dragging,
            commands::pet_set_interactive,
            commands::about_show,
            commands::app_quit,
            commands::launch_app,
            commands::share_card_save,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// 桌宠窗口的逻辑尺寸：随缩放设置等比放大。
/// CSS 里角色用 transform: scale(pet.scale) 放大，若窗口尺寸不跟着变大，
/// 举手帧（再 ×1.29）会超出窗口顶部被裁切。两者同步放大则相对占比恒定。
pub(crate) fn pet_logical_size(scale: f64) -> (f64, f64) {
    let s = scale.clamp(0.7, 1.3);
    (300.0 * s, 380.0 * s)
}

/// 把桌宠窗口左上角限制在当前显示器内，至少保留 40% 宽高可见，
/// 防止被拖到屏幕外后鼠标再也抓不回来。入参/返回均为物理像素。
pub(crate) fn clamp_pet_position(win: &tauri::WebviewWindow, x: i32, y: i32) -> (i32, i32) {
    let Ok(Some(monitor)) = win.current_monitor() else {
        return (x, y);
    };
    let mp = monitor.position();
    let ms = monitor.size();
    let Ok(ws) = win.outer_size() else {
        return (x, y);
    };
    let (w, h) = (ws.width as i32, ws.height as i32);
    let (left, top) = (mp.x, mp.y);
    let (right, bottom) = (mp.x + ms.width as i32, mp.y + ms.height as i32);
    let keep_x = (w as f64 * 0.4).round() as i32;
    let keep_y = (h as f64 * 0.4).round() as i32;
    let (min_x, max_x) = (left - (w - keep_x), right - keep_x);
    let (min_y, max_y) = (top - (h - keep_y), bottom - keep_y);
    (
        if min_x <= max_x { x.clamp(min_x, max_x) } else { left },
        if min_y <= max_y { y.clamp(min_y, max_y) } else { top },
    )
}

/// 桌宠窗口：记忆位置或停靠右下角
fn setup_pet_window(app: &tauri::App) {
    let Some(win) = app.get_webview_window("pet") else {
        return;
    };
    // 配置里的尺寸会被按物理像素创建，这里显式按逻辑像素校正，避免高 DPI 下内容被裁切
    let scale = win.scale_factor().unwrap_or(1.0);
    let (saved, pet_scale) = {
        let state = app.state::<AppState>();
        let s = state.settings.lock().unwrap();
        (s.window.clone(), s.pet.scale)
    };
    let (lw, lh) = pet_logical_size(pet_scale);
    let _ = win.set_size(tauri::LogicalSize::new(lw, lh));
    if let (Some(x), Some(y)) = (saved.x, saved.y) {
        let (x, y) = clamp_pet_position(&win, x as i32, y as i32);
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        return;
    }
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let msize = monitor.size();
        let (w, h) = (lw * scale, lh * scale);
        let x = msize.width as f64 - w - 44.0 * scale;
        let y = msize.height as f64 - h - 92.0 * scale;
        let _ = win.set_position(tauri::PhysicalPosition::new(x.max(0.0), y.max(0.0)));
    }
}

/// 面板同理：按逻辑像素校正尺寸，避免高 DPI 下右侧/底部被裁切
fn setup_panel_window(app: &tauri::App) {
    if let Some(win) = app.get_webview_window("panel") {
        let _ = win.set_size(tauri::LogicalSize::new(420.0, 648.0));
    }
}

/// 关于弹窗：按逻辑像素校正，保证小窗口内容完整
fn setup_about_window(app: &tauri::App) {
    if let Some(win) = app.get_webview_window("about") {
        let _ = win.set_size(tauri::LogicalSize::new(360.0, 404.0));
        let _ = win.center();
    }
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open_panel", "打开控制面板", true, None::<&str>)?;
    let show = MenuItem::with_id(app, "show_pet", "显示 / 隐藏桌宠", true, None::<&str>)?;
    let toggle = MenuItem::with_id(app, "toggle_timer", "开始 / 暂停计时", true, None::<&str>)?;
    let reset = MenuItem::with_id(app, "reset_pet_pos", "复位桌宠位置", true, None::<&str>)?;
    let about = MenuItem::with_id(app, "about", "关于团子番茄", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &open,
            &show,
            &toggle,
            &reset,
            &PredefinedMenuItem::separator(app)?,
            &about,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("mochi-tray")
        .menu(&menu)
        .tooltip("团子番茄 · 乐皮ai 出品")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open_panel" => show_panel(app, None),
            "show_pet" => toggle_pet(app),
            "toggle_timer" => tray_toggle_timer(app),
            "reset_pet_pos" => reset_pet_position(app),
            "about" => show_about(app),
            "quit" => quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_panel(tray.app_handle(), None);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

fn toggle_pet(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("pet") {
        match win.is_visible() {
            Ok(true) => {
                let _ = win.hide();
            }
            _ => {
                let _ = win.show();
            }
        }
    }
}

/// 托盘「复位桌宠位置」：窗口被拖到屏幕外抓不回来时，放回主显示器右下角
fn reset_pet_position(app: &tauri::AppHandle) {
    let Some(win) = app.get_webview_window("pet") else {
        return;
    };
    let scale = win.scale_factor().unwrap_or(1.0);
    let pet_scale = app.state::<AppState>().settings.lock().unwrap().pet.scale;
    let (lw, lh) = pet_logical_size(pet_scale);
    let _ = win.set_size(tauri::LogicalSize::new(lw, lh));
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let msize = monitor.size();
        let (w, h) = (lw * scale, lh * scale);
        let x = (msize.width as f64 - w - 44.0 * scale).max(0.0);
        let y = (msize.height as f64 - h - 92.0 * scale).max(0.0);
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    }
    let _ = win.show();
    let _ = win.set_focus();
}

fn tray_toggle_timer(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    let snapshot = {
        let mut engine = state.engine.lock().unwrap();
        engine.toggle();
        engine.snapshot()
    };
    let _ = app.emit("timer://tick", &snapshot);
}

pub(crate) fn show_panel(app: &tauri::AppHandle, tab: Option<String>) {
    if let Some(win) = app.get_webview_window("panel") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        if let Some(tab) = tab {
            let _ = app.emit_to("panel", "panel://tab", tab);
        }
    }
}

pub(crate) fn show_about(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("about") {
        let _ = win.center();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub(crate) fn quit_app(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<AppState>() {
        let s = state.settings.lock().unwrap();
        let _ = s.save(&state.config_dir);
    }
    app.exit(0);
}

/// 唯一的秒针：真相源在 Rust，前端只负责渲染
fn start_ticker(handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(1));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            let state = handle.state::<AppState>();

            // 拖动中的位置变更，秒级落盘即可
            if *state.pos_dirty.lock().unwrap() {
                let s = state.settings.lock().unwrap();
                if s.save(&state.config_dir).is_ok() {
                    *state.pos_dirty.lock().unwrap() = false;
                }
            }

            let (finished, snapshot, auto_started) = {
                let mut engine = state.engine.lock().unwrap();
                let finished = engine.tick();
                let mut auto_started = false;
                if finished.is_some() {
                    let auto = state.settings.lock().unwrap().behavior.auto_continue;
                    if auto {
                        engine.start();
                        auto_started = true;
                    }
                }
                (finished, engine.snapshot(), auto_started)
            };

            if let Some(info) = finished {
                if info.phase == Phase::Focus {
                    record_focus_session(&handle, info.duration_sec);
                }
                let kind = match info.phase {
                    Phase::Focus => announce::AnnounceKind::FocusEnd,
                    Phase::ShortBreak | Phase::LongBreak => announce::AnnounceKind::BreakEnd,
                };
                announce::spawn_broadcast(&handle, kind);
                let _ = handle.emit(
                    "timer://finished",
                    serde_json::json!({
                        "phase": info.phase,
                        "durationSec": info.duration_sec,
                        "nextPhase": snapshot.phase,
                        "autoStarted": auto_started,
                    }),
                );
                let _ = handle.emit("stats://changed", ());
            }
            let _ = handle.emit("timer://tick", &snapshot);
        }
    });
}

/// 专注阶段自然完成：记一条 session + 当前任务番茄数 +1
fn record_focus_session(handle: &tauri::AppHandle, duration_sec: u32) {
    let state = handle.state::<AppState>();
    let task_id = state.settings.lock().unwrap().current_task_id;
    let conn = state.db.lock().unwrap();
    let now = chrono::Local::now();
    let started = now - chrono::Duration::seconds(duration_sec as i64);
    let fmt = "%Y-%m-%d %H:%M:%S";
    let _ = db::insert_session(
        &conn,
        "focus",
        task_id,
        &started.format(fmt).to_string(),
        &now.format(fmt).to_string(),
        duration_sec as i32,
    );
    if let Some(id) = task_id {
        let _ = db::increment_task_pomodoros(&conn, id);
    }
}

/// 每 120ms 探测系统光标：桌宠透明区域自动点击穿透，角色区域保持可交互
fn start_cursor_watcher(handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut ignoring = false;
        loop {
            tokio::time::sleep(Duration::from_millis(120)).await;
            let dragging = handle
                .state::<AppState>()
                .pet_dragging
                .lock()
                .unwrap()
                .map(|t| t.elapsed() < Duration::from_secs(3))
                .unwrap_or(false);
            if dragging {
                continue;
            }
            // 快捷启动菜单打开时保持窗口可交互
            if *handle.state::<AppState>().interactive.lock().unwrap() {
                continue;
            }
            let Some(win) = handle.get_webview_window("pet") else {
                continue;
            };
            if !win.is_visible().unwrap_or(false) {
                continue;
            }
            let (Ok(cursor), Ok(pos), Ok(size)) =
                (handle.cursor_position(), win.outer_position(), win.outer_size())
            else {
                continue;
            };
            let rel_x = (cursor.x - pos.x as f64) / size.width as f64;
            let rel_y = (cursor.y - pos.y as f64) / size.height as f64;
            // 命中盒：角色与底部计时条所在区域（顶部气泡区域可穿透）
            // 位图形象更高更窄，单独给一份命中盒
            let skin = handle
                .state::<AppState>()
                .settings
                .lock()
                .unwrap()
                .pet
                .skin
                .clone();
            let (x0, x1, y0) = if skin == "mochi" {
                (0.05, 0.95, 0.27)
            } else {
                (0.18, 0.82, 0.22)
            };
            let in_pet = (x0..=x1).contains(&rel_x) && (y0..=1.0).contains(&rel_y);
            let want_ignore = !in_pet;
            if want_ignore != ignoring {
                if win.set_ignore_cursor_events(want_ignore).is_ok() {
                    ignoring = want_ignore;
                }
            }
        }
    });
}

/// 每 20 秒扫描一次到期的待办提醒：标记已提醒后交给播报链路（气泡+可选提示音/语音）
fn start_reminder_watcher(handle: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(20));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            interval.tick().await;
            let state = handle.state::<AppState>();
            let due = {
                let conn = state.db.lock().unwrap();
                db::due_reminders(&conn).unwrap_or_default()
            };
            for task in due {
                {
                    let conn = state.db.lock().unwrap();
                    let _ = db::mark_reminded(&conn, task.id);
                }
                announce::spawn_remind(
                    &handle,
                    format!("该做「{}」啦", task.title),
                );
            }
        }
    });
}

// ===== 窗口命令见 commands.rs =====
