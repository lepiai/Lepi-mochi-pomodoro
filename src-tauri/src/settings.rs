use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};

use crate::timer::EngineConfig;
use crate::voice_chat::VoiceChatConfig;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub durations: Durations,
    pub long_break_every: u32,
    pub behavior: Behavior,
    pub sound: Sound,
    pub voice: Voice,
    pub translate: Translate,
    /// 语音对话配置（风格 / 音色 / 降级策略）
    pub voice_chat: VoiceChatConfig,
    pub pet: Pet,
    pub window: WindowPos,
    pub current_task_id: Option<i64>,
    /// 齿轮快捷启动菜单里的桌面程序
    pub shortcuts: Vec<Shortcut>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Shortcut {
    pub name: String,
    pub path: String,
}

impl Default for Shortcut {
    fn default() -> Self {
        Self {
            name: String::new(),
            path: String::new(),
        }
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            durations: Durations::default(),
            long_break_every: 4,
            behavior: Behavior::default(),
            sound: Sound::default(),
            voice: Voice::default(),
            translate: Translate::default(),
            voice_chat: VoiceChatConfig::default(),
            pet: Pet::default(),
            window: WindowPos::default(),
            current_task_id: None,
            shortcuts: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Durations {
    pub focus_min: u32,
    pub short_min: u32,
    pub long_min: u32,
}

impl Default for Durations {
    fn default() -> Self {
        Self {
            focus_min: 25,
            short_min: 5,
            long_min: 15,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Behavior {
    pub auto_continue: bool,
    pub always_on_top: bool,
}

impl Default for Behavior {
    fn default() -> Self {
        Self {
            auto_continue: true,
            always_on_top: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Sound {
    pub enabled: bool,
    pub volume: f64,
}

impl Default for Sound {
    fn default() -> Self {
        Self {
            enabled: true,
            volume: 0.7,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Voice {
    pub enabled: bool,
    pub voice: String,
    pub rate: i32,
}

impl Default for Voice {
    fn default() -> Self {
        Self {
            enabled: true,
            voice: "zh-CN-XiaoxiaoNeural".into(),
            rate: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Translate {
    /// 是否启用划词翻译（选中文本后自动翻译）
    pub enabled: bool,
    /// OpenAI 兼容接口地址（结尾不要带 /chat/completions，translate.rs 会自动拼）
    pub endpoint: String,
    /// 模型名
    pub model: String,
    /// API Key（前端显示密码框，后端原样落盘；没有填就不启用翻译）
    pub api_key: String,
}

impl Default for Translate {
    fn default() -> Self {
        Self {
            enabled: false,
            endpoint: "https://llm-u7gau3h957ok5i0m.cn-beijing.maas.aliyuncs.com/compatible-mode/v1".into(),
            model: "qwen3.8-flash".into(),
            api_key: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Pet {
    pub scale: f64,
    pub opacity: f64,
    /// 桌宠形象：lepi（位图） / mochi（原 SVG 分层）
    pub skin: String,
}

impl Default for Pet {
    fn default() -> Self {
        Self {
            scale: 1.0,
            opacity: 0.96,
            skin: "lepi".into(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WindowPos {
    pub x: Option<f64>,
    pub y: Option<f64>,
}

impl From<&Settings> for EngineConfig {
    fn from(s: &Settings) -> Self {
        Self {
            focus_sec: s.durations.focus_min.max(1) * 60,
            short_break_sec: s.durations.short_min.max(1) * 60,
            long_break_sec: s.durations.long_min.max(1) * 60,
            long_break_every: s.long_break_every.max(1),
        }
    }
}

impl Settings {
    pub fn load(dir: &Path) -> std::io::Result<Self> {
        let path = dir.join("settings.json");
        if !path.exists() {
            return Ok(Self::default());
        }
        let text = std::fs::read_to_string(path)?;
        Ok(serde_json::from_str(&text).unwrap_or_default())
    }

    pub fn save(&self, dir: &Path) -> std::io::Result<()> {
        let path = dir.join("settings.json");
        let text = serde_json::to_string_pretty(self).map_err(std::io::Error::other)?;
        std::fs::write(path, text)
    }
}

// ===== Tauri 命令 =====

#[tauri::command]
pub fn settings_get(state: tauri::State<'_, crate::AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

/// 前端提交完整设置；窗口位置与当前任务由专用命令管理，不从此处覆盖
#[tauri::command]
pub fn settings_save(
    state: tauri::State<'_, crate::AppState>,
    app: tauri::AppHandle,
    settings: Settings,
) -> Result<(), String> {
    if settings.durations.focus_min == 0
        || settings.durations.short_min == 0
        || settings.durations.long_min == 0
        || settings.long_break_every == 0
    {
        return Err("时长必须大于 0".into());
    }
    let (translate_changed, scale_changed) = {
        let mut s = state.settings.lock().unwrap();
        let window = s.window.clone();
        let current_task_id = s.current_task_id;
        let old_translate = s.translate.clone();
        let old_scale = s.pet.scale;
        *s = settings;
        s.window = window;
        s.current_task_id = current_task_id;
        s.pet.scale = s.pet.scale.clamp(0.7, 1.3);
        s.pet.opacity = s.pet.opacity.clamp(0.5, 1.0);
        if s.pet.skin != "mochi" && s.pet.skin != "lepi" {
            s.pet.skin = Pet::default().skin;
        }
        s.sound.volume = s.sound.volume.clamp(0.0, 1.0);
        s.voice.rate = s.voice.rate.clamp(-50, 50);
        // 快捷启动：去掉空路径、裁剪名称、最多 8 个
        s.shortcuts = s
            .shortcuts
            .iter()
            .filter(|sc| !sc.path.trim().is_empty())
            .take(8)
            .map(|sc| Shortcut {
                name: sc.name.trim().chars().take(20).collect(),
                path: sc.path.trim().to_string(),
            })
            .collect();
        let changed = s.translate != old_translate;
        let scale_changed = (s.pet.scale - old_scale).abs() > f64::EPSILON;
        s.save(&state.config_dir).map_err(|e| e.to_string())?;
        (changed, scale_changed)
    };
    {
        let cfg = EngineConfig::from(&*state.settings.lock().unwrap());
        state.engine.lock().unwrap().apply_config(cfg);
    }
    if let Some(win) = app.get_webview_window("pet") {
        let (on_top, pet_scale) = {
            let s = state.settings.lock().unwrap();
            (s.behavior.always_on_top, s.pet.scale)
        };
        let _ = win.set_always_on_top(on_top);
        // 缩放变化：窗口尺寸同步等比变化，保持底边中心锚点不动（CSS 以 bottom center 缩放），
        // 否则角色举手帧会被窗口边界裁掉。用实际尺寸差推算位移，不依赖旧 scale 值。
        if scale_changed {
            let (lw, lh) = crate::pet_logical_size(pet_scale);
            if let (Ok(old_pos), Ok(old_size)) = (win.outer_position(), win.outer_size()) {
                let _ = win.set_size(tauri::LogicalSize::new(lw, lh));
                if let Ok(new_size) = win.outer_size() {
                    let dw = new_size.width as i64 - old_size.width as i64;
                    let dh = new_size.height as i64 - old_size.height as i64;
                    let nx = old_pos.x - (dw / 2) as i32;
                    let ny = old_pos.y - dh as i32;
                    let (nx, ny) = crate::clamp_pet_position(&win, nx, ny);
                    let _ = win.set_position(tauri::PhysicalPosition::new(nx, ny));
                }
            } else {
                let _ = win.set_size(tauri::LogicalSize::new(lw, lh));
            }
        }
    }
    // 锁已释放，emit 不会触发死锁
    let _ = app.emit_to("pet", "settings://changed", ());
    let _ = app.emit_to("panel", "settings://changed", ());
    if translate_changed {
        let _ = app.emit("translate://changed", ());
    }
    Ok(())
}

/// 单独落盘音色/语速：试听和切换音色时立即生效，不必先点「保存设置」。
/// 只改这两项，不触发整表刷新，避免丢掉面板里其它还没保存的编辑。
#[tauri::command]
pub fn settings_save_voice(
    state: tauri::State<'_, crate::AppState>,
    voice: String,
    rate: i32,
) -> Result<(), String> {
    let mut s = state.settings.lock().unwrap();
    s.voice.voice = voice;
    s.voice.rate = rate.clamp(-50, 50);
    s.save(&state.config_dir).map_err(|e| e.to_string())
}

/// 单独落盘语音对话配置，保存后立即生效。
#[tauri::command]
pub fn settings_save_voice_chat(
    state: tauri::State<'_, crate::AppState>,
    voice_chat: VoiceChatConfig,
) -> Result<(), String> {
    let mut s = state.settings.lock().unwrap();
    s.voice_chat = voice_chat;
    s.save(&state.config_dir).map_err(|e| e.to_string())
}

/// 单独落盘翻译配置（启用/接口/模型/Key），保存后立即生效。
#[tauri::command]
pub fn settings_save_translate(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::AppState>,
    translate: Translate,
) -> Result<(), String> {
    {
        let mut s = state.settings.lock().unwrap();
        s.translate = translate;
        s.save(&state.config_dir).map_err(|e| e.to_string())?;
    }
    // 通知所有窗口刷新 settings（右键菜单「划词翻译：开/关」与设置面板必须同步）
    let _ = app.emit("settings://changed", ());
    Ok(())
}

/// 拖动结束后保存桌宠位置（物理像素）
#[tauri::command]
pub fn settings_save_window(
    state: tauri::State<'_, crate::AppState>,
    x: f64,
    y: f64,
) -> Result<(), String> {
    let mut s = state.settings.lock().unwrap();
    s.window = WindowPos {
        x: Some(x),
        y: Some(y),
    };
    s.save(&state.config_dir).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn load_missing_file_returns_default() {
        let dir = tempfile::tempdir().unwrap();
        let s = Settings::load(dir.path()).unwrap();
        assert_eq!(s.durations.focus_min, 25);
        assert_eq!(s.long_break_every, 4);
        assert_eq!(s.current_task_id, None);
        assert!(s.behavior.auto_continue);
    }

    #[test]
    fn save_then_load_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Settings::default();
        s.durations.focus_min = 30;
        s.current_task_id = Some(7);
        s.pet.scale = 1.2;
        s.save(dir.path()).unwrap();
        let loaded = Settings::load(dir.path()).unwrap();
        assert_eq!(loaded.durations.focus_min, 30);
        assert_eq!(loaded.current_task_id, Some(7));
        assert_eq!(loaded.pet.scale, 1.2);
    }

    #[test]
    fn engine_config_from_settings_minutes_to_seconds() {
        let s = Settings::default();
        let cfg = EngineConfig::from(&s);
        assert_eq!(cfg.focus_sec, 1500);
        assert_eq!(cfg.short_break_sec, 300);
        assert_eq!(cfg.long_break_sec, 900);
        assert_eq!(cfg.long_break_every, 4);
    }

    #[test]
    fn legacy_settings_json_fills_new_fields_with_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = r#"{
          "durations": {"focusMin": 30, "shortMin": 5, "longMin": 15},
          "longBreakEvery": 4,
          "behavior": {"autoContinue": false, "alwaysOnTop": true},
          "window": {"x": 100, "y": 200},
          "currentTaskId": null
        }"#;
        std::fs::write(dir.path().join("settings.json"), legacy).unwrap();
        let s = Settings::load(dir.path()).unwrap();
        assert_eq!(s.durations.focus_min, 30);
        assert_eq!(s.sound.volume, 0.7);
        assert!(s.voice.enabled);
        assert_eq!(s.pet.scale, 1.0);
        assert_eq!(s.pet.skin, "lepi");
        assert!(s.shortcuts.is_empty());
    }

    #[test]
    fn shortcuts_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let mut s = Settings::default();
        s.shortcuts = vec![Shortcut {
            name: "画图".into(),
            path: "mspaint.exe".into(),
        }];
        s.save(dir.path()).unwrap();
        let loaded = Settings::load(dir.path()).unwrap();
        assert_eq!(loaded.shortcuts.len(), 1);
        assert_eq!(loaded.shortcuts[0].name, "画图");
        assert_eq!(loaded.shortcuts[0].path, "mspaint.exe");
    }
}
