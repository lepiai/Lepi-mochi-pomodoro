/// ComfyUI API 客户端：上传音频、提交工作流、轮询 history、取回输出。
/// 语音场景固定用本地 192.168.3.18:7861（Qwen3TTS + LepiWhisperSTT 节点都在那台机器）。
use std::time::Duration;

use reqwest::multipart;
use serde_json::{json, Value};

/// 本地 ComfyUI 地址
pub const COMFY_URL: &str = "http://192.168.3.18:7861";

/// 轮询参数
const POLL_INTERVAL_MS: u64 = 400;
const POLL_TIMEOUT_SECS: u64 = 120; // Qwen3TTS 1.7B 首次加载可能要 1 分钟

/// 上传音频到 ComfyUI input 目录，返回可直接填进 LoadAudio 节点的文件名
pub async fn upload_audio(bytes: Vec<u8>, filename: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))?;

    let part = multipart::Part::bytes(bytes)
        .file_name(filename.to_string())
        .mime_str("audio/wav")
        .map_err(|e| format!("构造上传数据失败: {e}"))?;
    let form = multipart::Form::new()
        .part("image", part)
        .text("type", "input");

    let resp = client
        .post(format!("{COMFY_URL}/upload/image"))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("上传音频失败: {e}"))?;
    let status = resp.status();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("读取上传响应失败: {e}"))?;
    if !status.is_success() {
        return Err(format!("上传音频 HTTP {status}: {}", body.chars().take(200).collect::<String>()));
    }
    let val: Value = serde_json::from_str(&body).map_err(|e| format!("解析上传响应失败: {e}"))?;
    val.get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "上传响应里没有 name 字段".into())
}

/// 提交工作流，返回 prompt_id
pub async fn submit_prompt(prompt: Value, client_id: &str) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))?;
    let body = json!({ "prompt": prompt, "client_id": client_id });

    let resp = client
        .post(format!("{COMFY_URL}/prompt"))
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("提交工作流失败: {e}"))?;
    let status = resp.status();
    let bytes = resp.bytes().await.map_err(|e| format!("读取提交响应失败: {e}"))?;
    if !status.is_success() {
        let msg: String = serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.get("message")).and_then(|m| m.as_str()).map(str::to_string))
            .unwrap_or_else(|| String::from_utf8_lossy(&bytes).chars().take(300).collect());
        return Err(format!("工作流提交失败 HTTP {status}: {msg}"));
    }
    let val: Value = serde_json::from_slice(&bytes).map_err(|e| format!("解析提交响应失败: {e}"))?;
    val.get("prompt_id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "提交响应里没有 prompt_id".into())
}

/// 轮询 history，直到任务完成，返回整个 history entry（含 outputs / status）
pub async fn wait_history(prompt_id: &str) -> Result<Value, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))?;
    let url = format!("{COMFY_URL}/history/{prompt_id}");
    let started = std::time::Instant::now();

    loop {
        let resp = client
            .get(&url)
            .send()
            .await
            .map_err(|e| format!("查询任务状态失败: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("查询任务状态 HTTP {}", resp.status()));
        }
        let val: Value = resp
            .json()
            .await
            .map_err(|e| format!("解析任务状态失败: {e}"))?;
        if let Some(entry) = val.get(prompt_id) {
            if !entry.is_null() {
                if let Some(status) = entry.get("status").and_then(|s| s.get("status_str")).and_then(|s| s.as_str()) {
                    if status == "error" {
                        let msg = entry
                            .get("status")
                            .and_then(|s| s.get("messages"))
                            .and_then(|m| m.as_array())
                            .and_then(|arr| arr.iter().find(|x| x.get(0).and_then(|v| v.as_str()) == Some("execution_error")))
                            .and_then(|x| x.get(1))
                            .and_then(|e| e.get("exception_message"))
                            .and_then(|m| m.as_str())
                            .unwrap_or("未知错误");
                        return Err(format!("工作流执行失败: {msg}"));
                    }
                }
                // 有 outputs 即视为完成
                if entry.get("outputs").is_some() {
                    return Ok(entry.clone());
                }
            }
        }
        if started.elapsed() > Duration::from_secs(POLL_TIMEOUT_SECS) {
            return Err(format!("工作流超时（{} 秒）", POLL_TIMEOUT_SECS));
        }
        tokio::time::sleep(Duration::from_millis(POLL_INTERVAL_MS)).await;
    }
}

/// 从 history entry 取 ShowText 节点的文本输出
pub fn extract_text(entry: &Value, node_id: &str) -> Result<String, String> {
    entry
        .get("outputs")
        .and_then(|o| o.get(node_id))
        .and_then(|n| n.get("text"))
        .and_then(|t| t.as_array())
        .and_then(|a| a.first())
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .ok_or_else(|| format!("节点 {node_id} 没有文本输出"))
}

/// 从 history entry 取 PreviewAudio 节点的音频输出信息 (filename, subfolder, type)
pub fn extract_audio(entry: &Value, node_id: &str) -> Result<(String, String, String), String> {
    let item = entry
        .get("outputs")
        .and_then(|o| o.get(node_id))
        .and_then(|n| n.get("audio"))
        .and_then(|a| a.as_array())
        .and_then(|arr| arr.first())
        .ok_or_else(|| format!("节点 {node_id} 没有音频输出"))?;
    let filename = item.get("filename").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let subfolder = item.get("subfolder").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let kind = item.get("type").and_then(|v| v.as_str()).unwrap_or("temp").to_string();
    Ok((filename, subfolder, kind))
}

/// 下载 ComfyUI 输出音频字节
pub async fn fetch_audio(filename: &str, subfolder: &str, kind: &str) -> Result<Vec<u8>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))?;
    let url = format!(
        "{COMFY_URL}/view?filename={}&subfolder={}&type={}",
        urlencode(filename),
        urlencode(subfolder),
        urlencode(kind)
    );
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("下载音频失败: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载音频 HTTP {}", resp.status()));
    }
    Ok(resp.bytes().await.map_err(|e| format!("读取音频失败: {e}"))?.to_vec())
}

/// 极简 URL 编码（文件名一般是 ASCII，这里处理空格和中文等）
fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}
