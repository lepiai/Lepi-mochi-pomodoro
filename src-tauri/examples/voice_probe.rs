use std::time::Instant;

use mochi_pomodoro_lib::announce::{local_voice, player, tts};
use rodio::Source;

#[tokio::main]
async fn main() {
    let text = "这是团子的测试播报，声音还清楚吗？";

    let t0 = Instant::now();
    match tts::synth(text, "zh-CN-XiaoxiaoNeural", 0).await {
        Ok(bytes) => {
            println!("TTS_OK bytes={} elapsed={:?}", bytes.len(), t0.elapsed());
            match rodio::Decoder::new(std::io::Cursor::new(bytes.clone())) {
                Ok(decoder) => {
                    let rate = decoder.sample_rate();
                    let channels = decoder.channels() as u32;
                    let samples = decoder.count() as u32;
                    let secs = samples as f64 / (rate * channels) as f64;
                    println!(
                        "MP3_DURATION={secs:.2}s rate={rate} channels={channels} samples={samples}"
                    );
                }
                Err(e) => println!("MP3_DECODE_ERR {e}"),
            }
            let t1 = Instant::now();
            match player::play_mp3(bytes, 0.7) {
                Ok(()) => println!("EDGE_PLAY_DONE elapsed={:?}", t1.elapsed()),
                Err(e) => println!("EDGE_PLAY_ERR {e}"),
            }
        }
        Err(e) => println!("TTS_ERR {e} elapsed={:?}", t0.elapsed()),
    }

    println!("CHIME_START");
    player::chime("focus_end", 0.7);
    println!("CHIME_DONE");

    let t2 = Instant::now();
    match local_voice::speak(text, 0.7, 0) {
        Ok(name) => println!("LOCAL_OK voice={name} elapsed={:?}", t2.elapsed()),
        Err(e) => println!("LOCAL_ERR {e}"),
    }
}
