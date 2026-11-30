pub mod local_voice;
pub mod player;
pub mod tts;

use std::io::Write;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rand::Rng;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::Mutex as AsyncMutex;

use crate::settings::Voice;
use crate::AppState;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnnounceKind {
    FocusEnd,
    BreakEnd,
    TaskDone,
    Test,
    Pat,
    Idle,
}

impl AnnounceKind {
    pub fn key(&self) -> &'static str {
        match self {
            AnnounceKind::FocusEnd => "focus_end",
            AnnounceKind::BreakEnd => "break_end",
            AnnounceKind::TaskDone => "task_done",
            AnnounceKind::Test => "test",
            AnnounceKind::Pat => "pat",
            AnnounceKind::Idle => "idle",
        }
    }

    fn parse(kind: &str) -> Self {
        match kind {
            "focus_end" => AnnounceKind::FocusEnd,
            "break_end" => AnnounceKind::BreakEnd,
            "task_done" => AnnounceKind::TaskDone,
            "pat" => AnnounceKind::Pat,
            _ => AnnounceKind::Idle,
        }
    }
}

#[derive(Debug, Clone, Default)]
struct Context {
    pomodoro_today: i32,
    focus_min_today: i32,
    task_title: String,
}

fn context(app: &AppHandle) -> Context {
    let state = app.state::<AppState>();
    let task_id = state.settings.lock().unwrap().current_task_id;
    let stats = {
        let conn = state.db.lock().unwrap();
        crate::db::today_stats(&conn).ok()
    };
    let title = task_id
        .and_then(|id| {
            let conn = state.db.lock().unwrap();
            crate::db::get_task(&conn, id).ok()
        })
        .map(|t| t.title)
        .unwrap_or_default();
    Context {
        pomodoro_today: stats.as_ref().map(|s| s.pomodoros).unwrap_or(0),
        focus_min_today: stats.as_ref().map(|s| s.focus_sec / 60).unwrap_or(0),
        task_title: title,
    }
}

/// 本地话术库：不依赖网络与 LLM，永远可用
fn local_line(kind: AnnounceKind, ctx: &Context) -> String {
    let pool: &[&str] = match kind {
        AnnounceKind::FocusEnd => &[
            "第 {pomodoro} 个番茄完成啦，起来伸个懒腰吧～",
            "又专注了 {minutes} 分钟，喝口水，看看远处。",
            "辛苦啦，这个番茄很漂亮，休息一下吧。",
            "今日第 {pomodoro} 个番茄达成，我给你记上啦。",
        ],
        AnnounceKind::BreakEnd => &[
            "休息结束啦，我们继续吧。",
            "充好电了吗？下一段专注，慢慢来就好。",
            "回来啦，深呼吸，开始新的番茄。",
            "我一直在这儿等你，准备好就出发。",
        ],
        AnnounceKind::TaskDone => &[
            "「{task}」完成啦，好厉害！",
            "「{task}」搞定，今天也很棒。",
            "恭喜完成「{task}」，值得小小庆祝一下。",
        ],
        AnnounceKind::Test => &[
            "这是团子的测试播报，声音还清楚吗？",
            "听得到吗？之后每个番茄结束我都会来提醒你。",
        ],
        AnnounceKind::Pat => &[
            "嘿嘿，摸摸头～",
            "被你摸到啦，好舒服。",
            "我在的，一起加油吧。",
            "再来一下下也可以哦。",
        ],
        AnnounceKind::Idle => &[
            "今天想先专注哪一件事呀？",
            "把呼吸放慢，我们一起开始。",
            "要不要先定一个小目标？",
            "别忘了喝口水哦。",
            "我陪着你，慢慢来也没关系。",
        ],
    };
    let line = pool[rand::thread_rng().gen_range(0..pool.len())];
    let task = if ctx.task_title.is_empty() {
        "当前任务".to_string()
    } else {
        ctx.task_title.clone()
    };
    line.replace("{pomodoro}", &ctx.pomodoro_today.max(1).to_string())
        .replace("{minutes}", &ctx.focus_min_today.max(1).to_string())
        .replace("{task}", &task)
}

/// 在线语音失败后的冷却期：期内直接走本地系统语音，避免每次阶段切换都卡几秒
static EDGE_FAIL_AT: Mutex<Option<Instant>> = Mutex::new(None);
const EDGE_COOLDOWN: Duration = Duration::from_secs(180);

/// 全局播报串行锁：阶段提醒、待办提醒、划词翻译都走 `speak`，
/// 同一时间只允许一段语音占用音频设备，后到的排队等待，避免多段播报重叠。
static SPEAK_LOCK: AsyncMutex<()> = AsyncMutex::const_new(());

#[derive(Debug, Clone, Serialize)]
pub struct VoiceReport {
    pub engine: String,
    pub voice: String,
    pub ms: u64,
}

/// 音色配置值：`local` 表示强制使用 Windows 本地系统语音（不走在线）
pub const LOCAL_ENGINE_CHOICE: &str = "local";

/// 轻量日志：没有 AppHandle 的上下文（如语音对话子模块）也能记一行到 stderr
pub fn log_plain(msg: &str) {
    eprintln!("[{}] [INFO] {msg}", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"));
}

/// 语音链路日志：写入 config_dir/voice.log，release 下也能事后排查
pub fn log(app: &AppHandle, level: &str, msg: &str) {
    let line = format!(
        "[{}] [{level}] {msg}\n",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S")
    );
    eprint!("{line}");
    let path = app.state::<AppState>().config_dir.join("voice.log");
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = f.write_all(line.as_bytes());
    }
}

/// 阶段完成播报入口：气泡立即出现，提示音 + 可选语音异步播放
pub fn spawn_broadcast(app: &AppHandle, kind: AnnounceKind) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = broadcast(handle.clone(), kind).await {
            log(
                &handle,
                "ERROR",
                &format!("阶段播报失败 kind={}: {e}", kind.key()),
            );
        }
    });
}

async fn broadcast(app: AppHandle, kind: AnnounceKind) -> Result<Option<VoiceReport>, String> {
    let state = app.state::<AppState>();
    let (voice_cfg, sound_cfg) = {
        let s = state.settings.lock().unwrap();
        (s.voice.clone(), s.sound.clone())
    };
    let is_test = kind == AnnounceKind::Test;
    if !is_test && !sound_cfg.enabled && !voice_cfg.enabled {
        return Ok(None);
    }

    let text = local_line(kind, &context(&app));

    let _ = app.emit_to(
        "pet",
        "pet://say",
        serde_json::json!({ "text": text, "kind": kind.key() }),
    );

    log(
        &app,
        "INFO",
        &format!(
            "阶段播报 kind={} sound={} voice={} 音色={} text={text}",
            kind.key(),
            sound_cfg.enabled,
            voice_cfg.enabled,
            voice_cfg.voice
        ),
    );

    // 从提示音到语音整段独占，避免多段播报的声音交叠
    let _media_guard = SPEAK_LOCK.lock().await;
    if is_test || sound_cfg.enabled {
        let volume = sound_cfg.volume;
        let key = kind.key().to_string();
        if tauri::async_runtime::spawn_blocking(move || player::chime(&key, volume))
            .await
            .is_err()
        {
            log(&app, "ERROR", "提示音线程异常");
        }
    }

    if is_test || voice_cfg.enabled {
        match speak_locked(&app, &text, &voice_cfg, sound_cfg.volume, is_test, false).await {
            Ok(report) => return Ok(Some(report)),
            Err(e) => {
                log(&app, "ERROR", &format!("语音播报失败: {e}"));
                if is_test {
                    return Err(e);
                }
            }
        }
    }
    Ok(None)
}

/// 在线神经语音优先，失败才回落 Windows 本地系统语音；两条链路都写 voice.log。
/// 所有外部调用都从这里进，统一排队，避免多段语音重叠。
pub(crate) async fn speak(
    app: &AppHandle,
    text: &str,
    voice: &Voice,
    volume: f64,
    force_edge: bool,
    clear_bubble: bool,
) -> Result<VoiceReport, String> {
    let _speak_guard = SPEAK_LOCK.lock().await;
    speak_locked(app, text, voice, volume, force_edge, clear_bubble).await
}

/// 语音对话专用：播放已经合成好的音频字节（本地 Qwen3TTS 的 flac / mp3 等）。
/// 走同一把 SPEAK_LOCK，与阶段播报、划词翻译串行，避免抢音频设备。
pub async fn speak_bytes(app: &AppHandle, audio: Vec<u8>, volume: f64, engine: &str) -> Result<VoiceReport, String> {
    let started = std::time::Instant::now();
    let _speak_guard = SPEAK_LOCK.lock().await;
    let bytes = audio.len();
    let _ = app.emit("pet://speaking", serde_json::json!({"on": true}));
    let playback = tauri::async_runtime::spawn_blocking(move || player::play_mp3(audio, volume)).await;
    let _ = app.emit("pet://speaking", serde_json::json!({"on": false}));
    match playback {
        Ok(Ok(())) => {
            let ms = started.elapsed().as_millis() as u64;
            log(app, "INFO", &format!("engine={engine} 对话音频播放完成 bytes={bytes} 用时={ms}ms"));
            Ok(VoiceReport { engine: engine.to_string(), voice: engine.to_string(), ms })
        }
        Ok(Err(e)) => Err(format!("对话音频播放失败: {e}")),
        Err(e) => Err(format!("对话音频播放线程异常: {e}")),
    }
}

/// 调用方已持有 SPEAK_LOCK 时使用（阶段播报会把提示音和语音作为整段串行）
async fn speak_locked(
    app: &AppHandle,
    text: &str,
    voice: &Voice,
    volume: f64,
    force_edge: bool,
    clear_bubble: bool,
) -> Result<VoiceReport, String> {
    let started = Instant::now();
    let online_voice = voice.voice.trim();
    let local_only = online_voice.is_empty() || online_voice == LOCAL_ENGINE_CHOICE;
    let cooling = EDGE_FAIL_AT
        .lock()
        .unwrap()
        .map(|t| t.elapsed() < EDGE_COOLDOWN)
        .unwrap_or(false);

    if local_only {
        log(app, "INFO", "音色设为本地系统语音，跳过在线合成");
    } else if cooling && !force_edge {
        log(app, "INFO", "在线语音处于失败冷却期，直接使用本地系统语音");
    } else {
        match tts::synth(text, online_voice, voice.rate).await {
            Ok(mp3) => {
                let bytes = mp3.len();
                // 语音真正开播前才收起「收到，翻译中...」等待气泡
                if clear_bubble {
                    let _ = app.emit("pet://bubble_clear", serde_json::json!({}));
                }
                let _ = app.emit("pet://speaking", serde_json::json!({"on": true}));
                let playback =
                    tauri::async_runtime::spawn_blocking(move || player::play_mp3(mp3, volume))
                        .await;
                let _ = app.emit("pet://speaking", serde_json::json!({"on": false}));
                match playback {
                    Ok(Ok(())) => {
                        *EDGE_FAIL_AT.lock().unwrap() = None;
                        let ms = started.elapsed().as_millis() as u64;
                        log(
                            app,
                            "INFO",
                            &format!(
                                "engine=online:{online_voice} 在线神经语音完成 mp3={bytes}B 用时={ms}ms"
                            ),
                        );
                        return Ok(VoiceReport {
                            engine: format!("online:{online_voice}"),
                            voice: online_voice.to_string(),
                            ms,
                        });
                    }
                    Ok(Err(e)) => log(
                        app,
                        "ERROR",
                        &format!("engine=online:{online_voice} 在线语音播放失败: {e}"),
                    ),
                    Err(e) => log(
                        app,
                        "ERROR",
                        &format!("engine=online:{online_voice} 在线语音播放线程异常: {e}"),
                    ),
                }
            }
            Err(e) => {
                *EDGE_FAIL_AT.lock().unwrap() = Some(Instant::now());
                log(
                    app,
                    "WARN",
                    &format!(
                        "engine=online:{online_voice} 在线语音失败: {e}；回落到本地系统语音"
                    ),
                );
            }
        }
    }

    let local_text = text.to_string();
    let rate = voice.rate;
    if clear_bubble {
        let _ = app.emit("pet://bubble_clear", serde_json::json!({}));
    }
    let _ = app.emit("pet://speaking", serde_json::json!({"on": true}));
    let local_result = tauri::async_runtime::spawn_blocking(move || {
        local_voice::speak(&local_text, volume, rate)
    })
    .await;
    let _ = app.emit("pet://speaking", serde_json::json!({"on": false}));
    match local_result {
        Ok(Ok(name)) => {
            let ms = started.elapsed().as_millis() as u64;
            log(
                app,
                "INFO",
                &format!("engine=local:{name} 本地系统语音完成 用时={ms}ms"),
            );
            Ok(VoiceReport {
                engine: format!("local:{name}"),
                voice: name,
                ms,
            })
        }
        Ok(Err(e)) => {
            log(app, "ERROR", &format!("engine=local 本地系统语音失败: {e}"));
            Err(format!("本地系统语音失败: {e}"))
        }
        Err(e) => {
            log(
                app,
                "ERROR",
                &format!("engine=local 本地系统语音线程异常: {e}"),
            );
            Err(format!("本地系统语音线程异常: {e}"))
        }
    }
}

/// 待办提醒播报：气泡必出（保证离线可见），提示音与语音跟随各自开关
pub fn spawn_remind(app: &AppHandle, text: String) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = handle.state::<AppState>();
        let (voice_cfg, sound_cfg) = {
            let s = state.settings.lock().unwrap();
            (s.voice.clone(), s.sound.clone())
        };
        let _ = handle.emit_to(
            "pet",
            "pet://say",
            serde_json::json!({ "text": text, "kind": "remind" }),
        );
        log(&handle, "INFO", &format!("待办提醒播报 text={text}"));
        let _media_guard = SPEAK_LOCK.lock().await;
        if sound_cfg.enabled {
            let volume = sound_cfg.volume;
            let _ = tauri::async_runtime::spawn_blocking(move || player::chime("remind", volume))
                .await;
        }
        if voice_cfg.enabled {
            if let Err(e) =
                speak_locked(&handle, &text, &voice_cfg, sound_cfg.volume, false, false).await
            {
                log(&handle, "ERROR", &format!("待办提醒语音失败: {e}"));
            }
        }
    });
}

/// 桌宠互动台词（点击/待机），只返回文本，不播语音
#[tauri::command]
pub fn pet_line(app: AppHandle, kind: String) -> String {
    local_line(AnnounceKind::parse(&kind), &context(&app))
}

/// 设置面板“试听播报”：无视开关，完整走一次链路并返回实际使用的引擎与耗时
#[tauri::command]
pub async fn voice_test(app: AppHandle) -> Result<VoiceReport, String> {
    broadcast(app, AnnounceKind::Test)
        .await?
        .ok_or_else(|| "语音播报未执行".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ctx() -> Context {
        Context {
            pomodoro_today: 3,
            focus_min_today: 75,
            task_title: "写代码".into(),
        }
    }

    #[test]
    fn local_lines_never_leave_placeholders() {
        for kind in [
            AnnounceKind::FocusEnd,
            AnnounceKind::BreakEnd,
            AnnounceKind::TaskDone,
            AnnounceKind::Test,
            AnnounceKind::Pat,
            AnnounceKind::Idle,
        ] {
            for _ in 0..20 {
                let line = local_line(kind, &ctx());
                assert!(!line.contains('{'), "line: {line}");
            }
        }
    }

    #[test]
    fn unknown_kind_falls_back_to_idle() {
        assert_eq!(AnnounceKind::parse("nonsense"), AnnounceKind::Idle);
    }
}
