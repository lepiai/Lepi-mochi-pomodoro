/// ComfyUI API 客户端：上传音频、提交工作流、轮询 history、取回输出。
/// 服务地址由用户在「设置 → 语音对话 → 本地 ComfyUI 地址」填写，程序不内置任何固定 IP。
use std::time::Duration;

use reqwest::multipart;
use serde_json::{json, Value};

/// 轮询参数
const POLL_INTERVAL_MS: u64 = 400;
const POLL_TIMEOUT_SECS: u64 = 120; // Qwen3TTS 1.7B 首次加载可能要 1 分钟
/// 连接超时：地址不可达时快速失败，不等待整体超时
const CONNECT_TIMEOUT_SECS: u64 = 5;

/// 校验并规范化用户填写的 ComfyUI 地址。未配置时立即返回可操作的提示，
/// 避免拿空地址去请求、白等一轮超时。
pub fn base_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(
            "未配置本地 ComfyUI 地址：请在「设置 → 语音对话 → 本地 ComfyUI 地址」填写（例如 http://127.0.0.1:7861），\
             或在「屏幕取词翻译」里填写大模型 API Key 使用纯线上链路"
                .into(),
        );
    }
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err(format!(
            "本地 ComfyUI 地址无效：{trimmed}，需以 http:// 或 https:// 开头"
        ));
    }
    Ok(trimmed.to_string())
}

/// 统一的 HTTP 客户端：连接超时 5 秒（地址写错/服务没开时立刻报错），
/// 整体超时按用途放宽，避免大音频上传或模型首次加载被误杀。
fn client(timeout_secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))
}

/// 连接类错误统一带上可操作的排查提示
fn conn_err(e: reqwest::Error, base: &str) -> String {
    format!("连接本地 ComfyUI（{base}）失败：{e}。请确认 ComfyUI 已启动、地址与端口正确，且本机可访问")
}

/// 连通性探测：设置面板「测试连接」按钮用，5 秒内给出明确结果。
pub async fn probe(raw: &str) -> Result<String, String> {
    let base = base_url(raw)?;
    let client = client(8)?;
    let resp = client
        .get(format!("{base}/system_stats"))
        .send()
        .await
        .map_err(|e| conn_err(e, &base))?;
    if !resp.status().is_success() {
        return Err(format!(
            "ComfyUI 返回 HTTP {}：地址可访问，但不是 ComfyUI 服务（请检查端口）",
            resp.status()
        ));
    }
    let val: Value = resp.json().await.unwrap_or_else(|_| json!({}));
    let version = val
        .get("system")
        .and_then(|s| s.get("comfyui_version"))
        .and_then(|v| v.as_str())
        .unwrap_or("未知版本");
    Ok(format!("连接成功（ComfyUI {version}）"))
}

/// 上传音频到 ComfyUI input 目录，返回可直接填进 LoadAudio 节点的文件名
pub async fn upload_audio(base: &str, bytes: Vec<u8>, filename: &str) -> Result<String, String> {
    let base = base_url(base)?;
    let client = client(20)?;

    let part = multipart::Part::bytes(bytes)
        .file_name(filename.to_string())
        .mime_str("audio/wav")
        .map_err(|e| format!("构造上传数据失败: {e}"))?;
    let form = multipart::Form::new()
        .part("image", part)
        .text("type", "input");

    let resp = client
        .post(format!("{base}/upload/image"))
        .multipart(form)
        .send()
        .await
        .map_err(|e| conn_err(e, &base))?;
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
pub async fn submit_prompt(base: &str, prompt: Value, client_id: &str) -> Result<String, String> {
    let base = base_url(base)?;
    let client = client(20)?;
    let body = json!({ "prompt": prompt, "client_id": client_id });

    let resp = client
        .post(format!("{base}/prompt"))
        .json(&body)
        .send()
        .await
        .map_err(|e| conn_err(e, &base))?;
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
pub async fn wait_history(base: &str, prompt_id: &str) -> Result<Value, String> {
    let base = base_url(base)?;
    let client = client(15)?;
    let url = format!("{base}/history/{prompt_id}");
    let started = std::time::Instant::now();

    loop {
        let resp = client
            .get(&url)
            .send()
            .await
            .map_err(|e| conn_err(e, &base))?;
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
pub async fn fetch_audio(base: &str, filename: &str, subfolder: &str, kind: &str) -> Result<Vec<u8>, String> {
    let base = base_url(base)?;
    let client = client(20)?;
    let url = format!(
        "{base}/view?filename={}&subfolder={}&type={}",
        urlencode(filename),
        urlencode(subfolder),
        urlencode(kind)
    );
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| conn_err(e, &base))?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_url_gives_actionable_error() {
        let err = base_url("").unwrap_err();
        assert!(err.contains("未配置本地 ComfyUI 地址"), "{err}");
        assert!(err.contains("设置"), "{err}");
        let err = base_url("   ").unwrap_err();
        assert!(err.contains("未配置"), "{err}");
    }

    #[test]
    fn invalid_scheme_is_rejected() {
        let err = base_url("127.0.0.1:7861").unwrap_err();
        assert!(err.contains("http://"), "{err}");
    }

    #[test]
    fn trailing_slash_is_normalized() {
        assert_eq!(base_url("http://127.0.0.1:7861/").unwrap(), "http://127.0.0.1:7861");
        assert_eq!(base_url("  https://example.com/// ").unwrap(), "https://example.com");
    }
}
