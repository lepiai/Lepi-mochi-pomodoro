use std::process::Command;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 用 Windows 自带 SAPI 语音离线播报（不依赖网络）。
/// 返回实际使用的音色名，便于日志确认走的是中文离线语音。
pub fn speak(text: &str, volume: f64, rate_pct: i32) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("本地系统语音仅支持 Windows".into());
    }

    let dir = std::env::temp_dir().join("mochi-voice");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建临时目录失败: {e}"))?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let text_path = dir.join(format!("line-{stamp}.txt"));
    let script_path = dir.join(format!("speak-{stamp}.ps1"));

    std::fs::write(&text_path, text).map_err(|e| format!("写入播报文本失败: {e}"))?;

    // 脚本保持纯 ASCII，中文文本走 UTF-8 文件读取，避免 PowerShell 5.1 的编码坑
    let volume_pct = (volume.clamp(0.0, 1.0) * 100.0).round() as i32;
    let sapi_rate = ((rate_pct as f32) / 10.0).round().clamp(-10.0, 10.0) as i32;
    let script = format!(
        r#"$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$text = [System.IO.File]::ReadAllText('{text}', [System.Text.Encoding]::UTF8)
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.Volume = {volume}
$s.Rate = {rate}
$zh = $s.GetInstalledVoices() | Where-Object {{ $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'zh*' }} | Select-Object -First 1
if ($zh) {{ $s.SelectVoice($zh.VoiceInfo.Name); Write-Output ('zh:' + $zh.VoiceInfo.Name) }} else {{ Write-Output 'default' }}
$s.Speak($text)
"#,
        text = text_path.display().to_string().replace('\'', "''"),
        volume = volume_pct,
        rate = sapi_rate,
    );
    std::fs::write(&script_path, script).map_err(|e| format!("写入播报脚本失败: {e}"))?;

    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
    ])
    .arg(&script_path);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let output = cmd.output().map_err(|e| format!("无法启动系统语音: {e}"))?;
    let _ = std::fs::remove_file(&text_path);
    let _ = std::fs::remove_file(&script_path);

    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!("系统语音失败: {}", err.trim()));
    }
    let voice = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok(if voice.is_empty() {
        "default".into()
    } else {
        voice
    })
}
