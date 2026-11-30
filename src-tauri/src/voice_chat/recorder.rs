/// 麦克风录音：按住说话时采集 PCM，松开后编码成 WAV 字节供 STT 使用。
/// 采集线程由 cpal 回调驱动，主线程只持有 Arc<Mutex<Vec<i16>>>，不阻塞音频回调。
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream};

/// 最长录音时长，超时自动停止，避免一直按住不放导致内存膨胀
pub const MAX_RECORD_SECS: u64 = 30;

/// 录音器：线程安全，可在任意线程 start/stop
pub struct Recorder {
    samples: Arc<Mutex<Vec<i16>>>,
    recording: Arc<AtomicBool>,
    /// 实际采样率，编码 WAV 时用
    sample_rate: AtomicU32,
    stream: Mutex<Option<Stream>>,
    started_at: Mutex<Option<Instant>>,
}

impl Recorder {
    pub fn new() -> Self {
        Self {
            samples: Arc::new(Mutex::new(Vec::new())),
            recording: Arc::new(AtomicBool::new(false)),
            sample_rate: AtomicU32::new(16000),
            stream: Mutex::new(None),
            started_at: Mutex::new(None),
        }
    }

    pub fn is_recording(&self) -> bool {
        self.recording.load(Ordering::Relaxed)
    }

    /// 当前已录时长（秒），供 UI 显示
    pub fn elapsed_secs(&self) -> f64 {
        self.started_at
            .lock()
            .unwrap()
            .map(|t| t.elapsed().as_secs_f64())
            .unwrap_or(0.0)
    }

    /// 开始录音。返回 Err 表示没有可用麦克风或设备不支持
    pub fn start(&self) -> Result<(), String> {
        if self.is_recording() {
            return Ok(());
        }
        let host = cpal::default_host();
        let device = host
            .default_input_device()
            .ok_or_else(|| "没有检测到麦克风输入设备".to_string())?;

        // 优先 16kHz 单声道 i16，whisper 也吃这个采样率；不支持则用设备默认
        let mut config = device
            .default_input_config()
            .map_err(|e| format!("读取麦克风配置失败: {e}"))?;
        if let Ok(supported) = device.supported_input_configs() {
            for c in supported {
                if c.channels() == 1
                    && c.min_sample_rate().0 <= 16000
                    && c.max_sample_rate().0 >= 16000
                    && c.sample_format() == SampleFormat::I16
                {
                    config = c.with_sample_rate(cpal::SampleRate(16000));
                    break;
                }
            }
        }
        let channels = config.channels() as usize;
        let sample_rate = config.sample_rate().0;

        self.samples.lock().unwrap().clear();
        let samples = Arc::clone(&self.samples);
        let recording = Arc::clone(&self.recording);

        let err_fn = |e| {
            let _ = e;
        };
        let stream = match config.sample_format() {
            SampleFormat::I16 => device.build_input_stream(
                &config.into(),
                move |data: &[i16], _| {
                    if recording.load(Ordering::Relaxed) {
                        // 多声道时取平均混成单声道
                        let mut buf = samples.lock().unwrap();
                        for chunk in data.chunks(channels) {
                            let v: i32 = chunk.iter().map(|&x| x as i32).sum();
                            buf.push((v / channels as i32) as i16);
                        }
                    }
                },
                err_fn,
                None,
            ),
            SampleFormat::F32 => device.build_input_stream(
                &config.into(),
                move |data: &[f32], _| {
                    if recording.load(Ordering::Relaxed) {
                        let mut buf = samples.lock().unwrap();
                        for chunk in data.chunks(channels) {
                            let v: f32 = chunk.iter().sum::<f32>() / channels as f32;
                            buf.push((v * i16::MAX as f32) as i16);
                        }
                    }
                },
                err_fn,
                None,
            ),
            fmt => return Err(format!("麦克风采样格式不支持: {fmt:?}")),
        }
        .map_err(|e| format!("打开麦克风失败: {e}"))?;

        // 记下实际采样率，编码 WAV 时要用
        *self.started_at.lock().unwrap() = Some(Instant::now());
        self.sample_rate.store(sample_rate, Ordering::Relaxed);
        stream.play().map_err(|e| format!("启动录音失败: {e}"))?;
        *self.stream.lock().unwrap() = Some(stream);
        self.recording.store(true, Ordering::Relaxed);
        Ok(())
    }

    /// 停止录音，返回 WAV 字节。若未录音或录到的是静音，返回 Err
    pub fn stop(&self) -> Result<Vec<u8>, String> {
        if !self.is_recording() {
            return Err("当前没有在录音".into());
        }
        self.recording.store(false, Ordering::Relaxed);
        *self.stream.lock().unwrap() = None; // drop stream 关闭设备
        *self.started_at.lock().unwrap() = None;

        let samples = self.samples.lock().unwrap().clone();
        if samples.is_empty() {
            return Err("没有录到声音".into());
        }
        let rate = self.sample_rate.load(Ordering::Relaxed);
        encode_wav(&samples, rate)
    }

    /// 丢弃当前录音（触发后用户取消时用）
    pub fn cancel(&self) {
        self.recording.store(false, Ordering::Relaxed);
        *self.stream.lock().unwrap() = None;
        *self.started_at.lock().unwrap() = None;
        self.samples.lock().unwrap().clear();
    }
}

impl Default for Recorder {
    fn default() -> Self {
        Self::new()
    }
}

/// 把 i16 PCM 编码成 16-bit 单声道 WAV（标准 44 字节头）
fn encode_wav(samples: &[i16], sample_rate: u32) -> Result<Vec<u8>, String> {
    if samples.is_empty() {
        return Err("空音频".into());
    }
    let data_len = samples.len() * 2;
    let mut wav = Vec::with_capacity(44 + data_len);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36u32 + data_len as u32).to_le_bytes());
    wav.extend_from_slice(b"WAVE");
    wav.extend_from_slice(b"fmt ");
    wav.extend_from_slice(&16u32.to_le_bytes()); // fmt chunk 长度
    wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
    wav.extend_from_slice(&1u16.to_le_bytes()); // 单声道
    wav.extend_from_slice(&sample_rate.to_le_bytes());
    wav.extend_from_slice(&(sample_rate * 2).to_le_bytes()); // byte rate
    wav.extend_from_slice(&2u16.to_le_bytes()); // block align
    wav.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&(data_len as u32).to_le_bytes());
    for &s in samples {
        wav.extend_from_slice(&s.to_le_bytes());
    }
    Ok(wav)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_header_is_correct() {
        let samples = vec![0i16, 1000, -1000];
        let wav = encode_wav(&samples, 16000).unwrap();
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(wav.len(), 44 + 6);
        // data 段长度应为 6 字节（3 个 i16）
        assert_eq!(u32::from_le_bytes([wav[40], wav[41], wav[42], wav[43]]), 6);
    }
}
