use std::sync::Once;
use std::time::Duration;

use kothok_edge_tts::{EdgeTts, Engine as _, TtsEvent};

static TLS_INIT: Once = Once::new();

/// Edge 在线神经语音合成：文本 → MP3 字节
pub async fn synth(text: &str, voice: &str, rate_pct: i32) -> Result<Vec<u8>, String> {
    TLS_INIT.call_once(|| {
        kothok_edge_tts::init_tls();
    });
    let rate = format!("{}{}%", if rate_pct >= 0 { "+" } else { "" }, rate_pct);
    let fut = EdgeTts.synthesize(text, voice, &rate, "zh-CN");
    let events = tokio::time::timeout(Duration::from_secs(12), fut)
        .await
        .map_err(|_| "TTS 超时".to_string())?
        .map_err(|e| format!("TTS 失败: {e}"))?;
    let mut audio = Vec::new();
    for ev in events {
        if let TtsEvent::Audio(bytes) = ev {
            audio.extend_from_slice(&bytes);
        }
    }
    if audio.len() < 1000 {
        return Err("TTS 返回音频为空".into());
    }
    Ok(audio)
}
