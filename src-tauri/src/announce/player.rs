use std::io::Cursor;
use std::time::Duration;

use rodio::{OutputStream, Sink, Source, decoder::Decoder};

fn default_stream() -> Result<OutputStream, String> {
    rodio::OutputStreamBuilder::open_default_stream()
        .map_err(|e| format!("音频设备打开失败: {e}"))
}

/// 同步播放 MP3 字节（阻塞至播完）。在 spawn_blocking 中调用。
pub fn play_mp3(mp3: Vec<u8>, volume: f64) -> Result<(), String> {
    let stream = default_stream()?;
    let sink = Sink::connect_new(stream.mixer());
    let source = Decoder::new(Cursor::new(mp3)).map_err(|e| format!("MP3 解码失败: {e}"))?;
    sink.set_volume(volume.clamp(0.0, 1.0) as f32);
    sink.append(source);
    sink.sleep_until_end();
    Ok(())
}

/// 阶段切换提示音：不同事件用不同旋律，纯本地合成，离线可用。
pub fn chime(kind: &str, volume: f64) {
    let Ok(stream) = default_stream() else {
        return;
    };
    let sink = Sink::connect_new(stream.mixer());
    let notes: &[f32] = match kind {
        "break_end" => &[620.0, 760.0, 940.0],
        "task_done" => &[660.0, 880.0, 1080.0],
        _ => &[900.0, 760.0, 620.0],
    };
    sink.set_volume((volume.clamp(0.0, 1.0) as f32) * 0.32);
    for (i, freq) in notes.iter().enumerate() {
        let tone = rodio::source::SineWave::new(*freq)
            .take_duration(Duration::from_millis(220))
            .amplify(0.85 - i as f32 * 0.12);
        sink.append(tone);
        sink.append(
            rodio::source::SineWave::new(440.0)
                .take_duration(Duration::from_millis(90))
                .amplify(0.0),
        );
    }
    sink.sleep_until_end();
}
