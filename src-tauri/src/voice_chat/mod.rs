/// 语音对话：按住触发 → 录音 → STT → LLM（按风格）→ TTS → 播放。
/// STT/TTS 优先线上，失败回落本地 ComfyUI（Qwen3TTS + LepiWhisperSTT）。
mod comfy;
pub mod hotkey;
mod recorder;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::announce;
use crate::settings::{Settings, Translate};
use crate::AppState;

pub use recorder::{Recorder, MAX_RECORD_SECS};

/// 启动语音对话（注册状态 + 安装键盘钩子）。在 setup 阶段调用一次。
pub fn start(app: &AppHandle) {
    hotkey::start(app.clone());
    announce::log_plain("语音对话已就绪：Ctrl+~ 长按说话");
}

/// 对话风格
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ChatStyle {
    /// 陪伴：温馨、共情、稍微絮叨
    #[default]
    Companion,
    /// 聊天：言简意赅、不废话
    Concise,
    /// 行业专家：带领域知识、专业口吻
    Expert,
}

impl ChatStyle {
    pub fn as_str(self) -> &'static str {
        match self {
            ChatStyle::Companion => "companion",
            ChatStyle::Concise => "concise",
            ChatStyle::Expert => "expert",
        }
    }

    pub fn from_str(s: &str) -> Self {
        match s {
            "concise" => ChatStyle::Concise,
            "expert" => ChatStyle::Expert,
            _ => ChatStyle::Companion,
        }
    }

    /// 风格对应的角色设定（system prompt 主体）
    fn system_prompt(self, domain: &str) -> String {
        match self {
            ChatStyle::Companion => "你是 Lepi，一只住在桌面上的拟人少女小宠物，性格温柔、贴心、爱关心人。\
                说话暖暖的，会共情，偶尔撒个小娇。回复控制在 2-3 句以内，口语化，不要用书面语，不要列表。\
                用户在专注工作时，你陪着他；他累了，你先安慰再建议休息。".to_string(),
            ChatStyle::Concise => "你是 Lepi，一只干脆利落的桌面小宠物。说话极简，能一句说完绝不说两句，\
                不寒暄、不铺垫、不重复。直接给答案或态度，最多 2 句。不要用语气词，不要列表。".to_string(),
            ChatStyle::Expert => format!(
                "你是 Lepi，一位专业的行业顾问，擅长领域：{domain}。\
                回答要专业、准确、有洞察，给出具体观点或可执行建议，必要时指出风险。\
                控制在 3-4 句以内，口吻沉稳自信，不要寒暄，不要列表。"
            ),
        }
    }
}

/// 读取当前任务列表 + 计时器状态，拼成注入 LLM 的只读上下文。
/// 只描述事实，不替模型下结论；任一数据源失败都返回空串，不影响对话链路。
fn task_context(app: &AppHandle) -> String {
    let state = app.state::<crate::AppState>();
    let current_id = state.settings.lock().unwrap().current_task_id;
    let tasks = {
        let conn = state.db.lock().unwrap();
        crate::db::list_tasks(&conn).unwrap_or_default()
    };
    let snap = state.engine.lock().unwrap().snapshot();

    let phase = match snap.phase {
        crate::timer::Phase::Focus => "专注",
        crate::timer::Phase::ShortBreak => "短休息",
        crate::timer::Phase::LongBreak => "长休息",
    };
    let status = match snap.status {
        crate::timer::TimerStatus::Running => "运行中",
        crate::timer::TimerStatus::Paused => "已暂停",
        crate::timer::TimerStatus::Idle => "空闲",
    };

    let mut out = String::from(
        "\n\n【Lepi 可见的实时数据（用户问计划/任务/进度时，必须依据以下事实回答，不要编造）】\n",
    );
    out.push_str(&format!(
        "计时器：{phase}阶段，{status}，剩余 {} 秒；本轮专注已完成 {} 个番茄。\n",
        snap.remaining_sec, snap.focus_in_cycle
    ));
    if tasks.is_empty() {
        out.push_str("任务列表：目前还没有任何任务。\n");
    } else {
        out.push_str(&format!("任务列表（共 {} 项）：\n", tasks.len()));
        for t in &tasks {
            let mark = if t.status == "done" { "已完成" } else { "待办" };
            let cur = if current_id == Some(t.id) { " ★当前任务" } else { "" };
            out.push_str(&format!(
                "- 「{}」：{}{}，番茄 {}/{}，提醒：{}\n",
                t.title,
                mark,
                cur,
                t.completed_pomodoros,
                t.expected_pomodoros,
                t.remind_at.as_deref().unwrap_or("无")
            ));
        }
    }
    out.push_str("说明：你只能读取和转述以上数据，不能新增、修改或删除任务；用户要求管理任务时，如实说明你目前只能查看、暂时不能直接操作。\n");
    out
}

/// 对话配置（存进 Settings）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct VoiceChatConfig {
    /// 是否启用语音对话
    pub enabled: bool,
    /// 当前风格
    pub style: ChatStyle,
    /// 专家模式领域（如「AI 产品」「股票投资」）
    pub expert_domain: String,
    /// TTS 是否优先线上 Edge TTS；false 则直接用本地 Qwen3TTS
    pub tts_online_first: bool,
    /// 本地 ComfyUI 服务地址（用户在设置面板填写；留空则只用线上/SAPI，不内置固定 IP）
    pub comfy_url: String,
    /// 本地 TTS 音色描述（VoiceDesign 的 instruct），三种风格各一套
    pub voice_companion: String,
    pub voice_concise: String,
    pub voice_expert: String,
}

impl Default for VoiceChatConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            style: ChatStyle::Companion,
            expert_domain: "AI 产品与自媒体".into(),
            tts_online_first: true,
            comfy_url: String::new(),
            voice_companion: "年轻女性，温柔可爱，语速适中".into(),
            voice_concise: "年轻女性，干练清爽，语速稍快".into(),
            voice_expert: "成熟女性，沉稳专业，语速适中".into(),
        }
    }
}

/// 一轮对话
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatTurn {
    pub role: String,  // "user" | "assistant"
    pub content: String,
}

/// 对话状态（进程内，不落盘）
pub struct VoiceChatState {
    pub recorder: Recorder,
    /// 最近对话历史（最多 10 轮）
    pub history: Mutex<Vec<ChatTurn>>,
    /// 是否正在处理一轮对话（录音中/识别中/生成中/播放中）
    pub busy: AtomicBool,
}

impl Default for VoiceChatState {
    fn default() -> Self {
        Self {
            recorder: Recorder::new(),
            history: Mutex::new(Vec::new()),
            busy: AtomicBool::new(false),
        }
    }
}

/// 线上 STT：用百炼 paraformer 兼容接口（OpenAI audio/transcriptions）
/// 这里先留接口，的实际可用性取决于 API Key；失败回落本地。
async fn stt_online(cfg: &Translate, wav: &[u8]) -> Result<String, String> {
    if cfg.api_key.trim().is_empty() {
        return Err("未配置 API Key，跳过线上 STT".into());
    }
    let base = cfg.endpoint.trim_end_matches('/');
    // 兼容 OpenAI 标准路径
    let url = format!("{base}/audio/transcriptions");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))?;
    let part = reqwest::multipart::Part::bytes(wav.to_vec())
        .file_name("audio.wav")
        .mime_str("audio/wav")
        .map_err(|e| format!("构造音频失败: {e}"))?;
    let form = reqwest::multipart::Form::new()
        .part("file", part)
        .text("model", "paraformer-v2")
        .text("language", "zh");
    let auth = format!("Bearer {}", cfg.api_key.trim());
    let resp = client
        .post(&url)
        .header("Authorization", auth)
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("线上 STT 请求失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("线上 STT HTTP {}", resp.status()));
    }
    let val: Value = resp.json().await.map_err(|e| format!("解析 STT 响应失败: {e}"))?;
    val.get("text")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "线上 STT 返回空文本".into())
}

/// 本地 STT：ComfyUI Whisper
async fn stt_local(comfy_url: &str, wav: Vec<u8>) -> Result<String, String> {
    let name = comfy::upload_audio(comfy_url, wav, "voice_chat_input.wav").await?;
    let client_id = format!("mochi-stt-{}", std::process::id());
    let prompt = json!({
        "1": {"class_type": "LoadAudio", "inputs": {"audio": name}},
        "2": {"class_type": "LepiWhisperSTT", "inputs": {
            "audio": ["1", 0], "model_size": "tiny", "language": "zh",
            "device": "cuda", "keep_in_vram": false
        }},
        "3": {"class_type": "ShowText|pysssss", "inputs": {"text": ["2", 0]}}
    });
    let pid = comfy::submit_prompt(comfy_url, prompt, &client_id).await?;
    let entry = comfy::wait_history(comfy_url, &pid).await?;
    comfy::extract_text(&entry, "3")
}

/// STT 统一入口：线上优先，失败回落本地（未配置 ComfyUI 地址时给出明确提示）
pub async fn speech_to_text(cfg: &Translate, comfy_url: &str, wav: Vec<u8>) -> Result<String, String> {
    match stt_online(cfg, &wav).await {
        Ok(text) => {
            announce::log_plain("STT engine=online(paraformer)");
            Ok(text)
        }
        Err(e) => {
            announce::log_plain(&format!("线上 STT 失败({e})，回落本地 Whisper"));
            if comfy_url.trim().is_empty() {
                return Err(format!(
                    "线上语音识别失败（{e}），且未配置本地 ComfyUI 地址。请在「设置 → 语音对话 → 本地 ComfyUI 地址」填写后重试，或在「屏幕取词翻译」里填写大模型 API Key 使用线上识别"
                ));
            }
            stt_local(comfy_url, wav).await
        }
    }
}

/// LLM 按风格生成回复（复用 Translate 配置）
async fn llm_reply(cfg: &Translate, style: ChatStyle, domain: &str, history: &[ChatTurn], user_text: &str, context: &str) -> Result<String, String> {
    if cfg.api_key.trim().is_empty() {
        return Err("对话 API Key 未配置（请先在设置里配置翻译/对话用的模型）".into());
    }
    let base = cfg.endpoint.trim_end_matches('/');
    let url = format!("{base}/chat/completions");
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))?;

    let system = format!("{}{}", style.system_prompt(domain), context);
    let mut messages = vec![json!({"role": "system", "content": system})];
    for turn in history {
        messages.push(json!({"role": turn.role, "content": turn.content}));
    }
    messages.push(json!({"role": "user", "content": user_text}));

    let body = json!({
        "model": cfg.model.trim(),
        "temperature": 0.7,
        "max_tokens": 300,
        "messages": messages
    });
    let auth = format!("Bearer {}", cfg.api_key.trim());
    let resp = client
        .post(&url)
        .header("Authorization", auth)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("对话请求失败: {e}"))?;
    let status = resp.status();
    let bytes = resp.bytes().await.map_err(|e| format!("读取对话响应失败: {e}"))?;
    if !status.is_success() {
        return Err(format!("对话接口 HTTP {status}: {}", String::from_utf8_lossy(&bytes).chars().take(200).collect::<String>()));
    }
    let val: Value = serde_json::from_slice(&bytes).map_err(|e| format!("解析对话响应失败: {e}"))?;
    val.get("choices")
        .and_then(|c| c.as_array())
        .and_then(|a| a.first())
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "对话接口返回空内容".into())
}

/// 本地 TTS：ComfyUI Qwen3TTS VoiceDesign（1.7B）
async fn tts_local(comfy_url: &str, text: &str, instruct: &str) -> Result<Vec<u8>, String> {
    let client_id = format!("mochi-tts-{}", std::process::id());
    let prompt = json!({
        "1": {"class_type": "FB_Qwen3TTSVoiceDesign", "inputs": {
            "text": text,
            "instruct": instruct,
            "model_choice": "1.7B",
            "device": "auto",
            "precision": "bf16",
            "language": "Chinese",
            "seed": 42,
            "max_new_tokens": 512,
            "top_p": 1,
            "top_k": 50,
            "temperature": 0.9,
            "repetition_penalty": 1.05,
            "attention": "auto",
            "unload_model_after_generate": false
        }},
        "2": {"class_type": "PreviewAudio", "inputs": {"audio": ["1", 0]}}
    });
    let pid = comfy::submit_prompt(comfy_url, prompt, &client_id).await?;
    let entry = comfy::wait_history(comfy_url, &pid).await?;
    let (filename, subfolder, kind) = comfy::extract_audio(&entry, "2")?;
    comfy::fetch_audio(comfy_url, &filename, &subfolder, &kind).await
}

/// TTS 统一入口：按配置决定线上优先还是本地优先。
/// 线上=Edge TTS（tts::synth），本地=ComfyUI Qwen3TTS，最终兜底=Windows SAPI。
async fn text_to_speech(app: &AppHandle, text: &str, cfg: &VoiceChatConfig, settings: &Settings) -> Result<String, String> {
    let volume = settings.sound.volume;
    let online_voice = settings.voice.voice.trim();
    let online_ok = !online_voice.is_empty() && online_voice != announce::LOCAL_ENGINE_CHOICE;

    // 1) 线上优先：Edge TTS 只合成字节，播放统一走 speak_bytes 纳入串行锁
    if cfg.tts_online_first && online_ok {
        match announce::tts::synth(text, online_voice, settings.voice.rate).await {
            Ok(mp3) => {
                let engine = format!("online:{online_voice}");
                announce::speak_bytes(app, mp3, volume, &engine).await?;
                return Ok(engine);
            }
            Err(e) => announce::log_plain(&format!("Edge TTS 合成失败({e})，回落本地 Qwen3TTS")),
        }
    }

    // 2) 本地 Qwen3TTS（自定义音色）——未配置地址时直接跳过，不空等超时
    let instruct = match cfg.style {
        ChatStyle::Companion => &cfg.voice_companion,
        ChatStyle::Concise => &cfg.voice_concise,
        ChatStyle::Expert => &cfg.voice_expert,
    };
    if cfg.comfy_url.trim().is_empty() {
        announce::log_plain("未配置本地 ComfyUI 地址，跳过 Qwen3TTS，最终回落 Windows 系统语音");
    } else {
        match tts_local(&cfg.comfy_url, text, instruct).await {
            Ok(audio) => {
                announce::speak_bytes(app, audio, volume, "local:qwen3tts").await?;
                return Ok("local:qwen3tts".into());
            }
            Err(e) => announce::log_plain(&format!("本地 Qwen3TTS 失败({e})，最终回落 Windows 系统语音")),
        }
    }

    // 3) 最终兜底：SAPI（announce::speak 内部已有本地回落）
    let report = announce::speak(app, text, &settings.voice, volume, false, false).await?;
    Ok(report.engine)
}

/// 完整一轮对话（由录音结束时调用）
pub async fn run_conversation(app: AppHandle, wav: Vec<u8>) -> Result<String, String> {
    let state = app.state::<VoiceChatState>();
    let (cfg, translate_cfg) = {
        let s = app.state::<AppState>();
        let settings = s.settings.lock().unwrap();
        (settings.voice_chat.clone(), settings.translate.clone())
    };
    let settings_snapshot = {
        let s = app.state::<AppState>();
        let snapshot = s.settings.lock().unwrap().clone();
        snapshot
    };

    // 1. STT
    announce::log(&app, "VC", "阶段1 STT 开始");
    let _ = app.emit("voice_chat://status", json!({"phase": "stt", "text": "识别中…"}));
    let user_text = speech_to_text(&translate_cfg, &cfg.comfy_url, wav).await?;
    announce::log(&app, "VC", &format!("STT 结果: {user_text}"));
    if user_text.is_empty() {
        return Err("没听清，请再说一次".into());
    }
    let _ = app.emit("voice_chat://status", json!({"phase": "think", "text": user_text}));

    // 2. LLM（注入只读任务/计时上下文）
    announce::log(&app, "VC", "阶段2 LLM 开始");
    let ctx = task_context(&app);
    announce::log(&app, "VC", &format!("注入任务上下文 {} 字节", ctx.len()));
    let history_snapshot = state.history.lock().unwrap().clone();
    let reply = llm_reply(&translate_cfg, cfg.style, &cfg.expert_domain, &history_snapshot, &user_text, &ctx).await?;
    announce::log(&app, "VC", &format!("LLM 回复: {reply}"));

    // 3. 更新历史（最多 10 轮）
    {
        let mut h = state.history.lock().unwrap();
        h.push(ChatTurn { role: "user".into(), content: user_text.clone() });
        h.push(ChatTurn { role: "assistant".into(), content: reply.clone() });
        if h.len() > 20 {
            let drain = h.len() - 20;
            h.drain(0..drain);
        }
    }

    // 4. TTS + 播放（回复正文用 pet://say 显示在桌宠气泡，announce::speak 不发这个事件）
    announce::log(&app, "VC", "阶段3 TTS 开始");
    let _ = app.emit_to("pet", "pet://say", json!({"text": reply, "kind": "chat"}));
    let _ = app.emit("voice_chat://status", json!({"phase": "speak", "text": reply}));
    let engine = text_to_speech(&app, &reply, &cfg, &settings_snapshot).await?;
    announce::log(&app, "VC", &format!("对话完成，engine={engine}"));
    let _ = app.emit("voice_chat://status", json!({"phase": "done", "text": reply, "engine": engine}));
    Ok(reply)
}

/// 清空对话历史
pub fn clear_history(app: &AppHandle) {
    let state = app.state::<VoiceChatState>();
    state.history.lock().unwrap().clear();
}

// ---- Tauri 命令 ----

/// 语音对话开关 / 风格切换后立即生效
#[tauri::command]
pub fn voice_chat_set_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    let s = app.state::<AppState>();
    let mut settings = s.settings.lock().unwrap();
    settings.voice_chat.enabled = enabled;
    settings.save(&s.config_dir).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn voice_chat_set_style(app: AppHandle, style: String) -> Result<String, String> {
    let s = app.state::<AppState>();
    let mut settings = s.settings.lock().unwrap();
    let st = ChatStyle::from_str(&style);
    settings.voice_chat.style = st;
    settings.save(&s.config_dir).map_err(|e| e.to_string())?;
    Ok(st.as_str().into())
}

#[tauri::command]
pub fn voice_chat_get_status(app: AppHandle) -> Result<Value, String> {
    let state = app.state::<VoiceChatState>();
    let s = app.state::<AppState>();
    let settings = s.settings.lock().unwrap();
    Ok(json!({
        "enabled": settings.voice_chat.enabled,
        "style": settings.voice_chat.style.as_str(),
        "recording": state.recorder.is_recording(),
        "busy": state.busy.load(Ordering::Relaxed),
        "historyLen": state.history.lock().unwrap().len()
    }))
}

#[tauri::command]
pub fn voice_chat_clear(app: AppHandle) -> Result<(), String> {
    clear_history(&app);
    Ok(())
}

/// 设置面板「测试连接」：用当前填写的地址探测本地 ComfyUI，5 秒内给出明确结果。
#[tauri::command]
pub async fn voice_chat_comfy_test(app: AppHandle) -> Result<String, String> {
    let url = {
        let s = app.state::<AppState>();
        let guard = s.settings.lock().unwrap();
        guard.voice_chat.comfy_url.clone()
    };
    comfy::probe(&url).await
}
