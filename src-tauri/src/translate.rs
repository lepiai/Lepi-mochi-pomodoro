/// 屏幕取词 → OpenAI 兼容接口翻译。返回中文译文，或带上下文的错误串。
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, CONTENT_TYPE};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::settings::Translate;

const TIMEOUT_SECS: u64 = 20;
const MAX_CHARS: usize = 1200; // 避免超长剪贴板爆 token

#[derive(Debug, Deserialize)]
struct ApiError {
    message: String,
    #[allow(dead_code)]
    r#type: Option<String>,
}

pub async fn translate(cfg: &Translate, text: &str) -> Result<String, String> {
    if cfg.api_key.trim().is_empty() {
        return Err("翻译 API Key 未配置".into());
    }
    if cfg.model.trim().is_empty() {
        return Err("翻译模型名未配置".into());
    }
    if cfg.endpoint.trim().is_empty() {
        return Err("翻译接口地址未配置".into());
    }
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("剪贴板里没有可用文本".into());
    }
    let input: String = trimmed
        .chars()
        .take(MAX_CHARS)
        .collect();

    // 拼 URL：只去掉末尾斜杠，直接拼 /chat/completions。
    // 用户给的 endpoint 可能包含 /v1 或 /compatible-mode/v1，这些都是合法路径前缀，不要 trim 掉。
    let base = cfg.endpoint.trim_end_matches('/');
    let url = format!("{base}/chat/completions");

    let mut headers = HeaderMap::new();
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
    let auth = format!("Bearer {}", cfg.api_key.trim());
    let mut hv = HeaderValue::from_str(&auth).map_err(|e| format!("API Key 格式异常: {e}"))?;
    hv.set_sensitive(true);
    headers.insert("Authorization", hv);

    let body = json!({
        "model": cfg.model.trim(),
        "temperature": 0.2,
        "messages": [
            {"role": "system", "content": "你是一个中英互译助手。把用户提供的英文段落翻译成自然的简体中文，只输出译文，不要加任何解释或前后缀。如果用户给的是中文，就把其中夹杂的英文译成中文；如果整段都是中文，返回原文。"},
            {"role": "user", "content": input}
        ]
    });

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))?;

    let resp = client
        .post(&url)
        .headers(headers)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("请求失败: {e}"))?;

    let status = resp.status();
    let bytes = resp.bytes().await.map_err(|e| format!("读取响应失败: {e}"))?;

    if !status.is_success() {
        let body_str = String::from_utf8_lossy(&bytes).into_owned();
        let err_msg: String = serde_json::from_slice::<ApiError>(&bytes)
            .map(|e| e.message)
            .unwrap_or_else(|_| body_str.chars().take(400).collect());
        return Err(format!("接口返回 {status}: {err_msg}"));
    }

    let val: Value = serde_json::from_slice(&bytes).map_err(|e| format!("解析 JSON 失败: {e}"))?;
    let content = val
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .ok_or_else(|| {
            let snippet: String = serde_json::to_string_pretty(&val)
                .unwrap_or_default()
                .chars()
                .take(400)
                .collect();
            format!("响应里没找到译文，原始片段: {snippet}")
        })?;

    if content.is_empty() {
        return Err("模型返回了空译文".into());
    }
    Ok(content)
}
