//! Bhron fork: captures what the computer is playing (a YouTube video, a
//! call) so dictation can transcribe it together with the microphone.
//!
//! cpal records an output device by building an input stream on it: on macOS
//! 14.2+ it creates a private Core Audio process tap plus aggregate device for
//! the stream's lifetime (the System Audio Recording permission), and on
//! Windows it uses WASAPI loopback. Other platforms report an error and
//! dictation continues with the microphone alone.

use std::collections::VecDeque;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

use anyhow::{anyhow, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use log::{debug, warn};

use super::decode::Resampled;
use crate::audio_toolkit::constants::WHISPER_SAMPLE_RATE;

/// Device-rate audio the callback may queue before the sink drains it (2 s at
/// 48 kHz); past that the oldest is dropped.
const MAX_RAW_SAMPLES: usize = 96_000;
/// Resampled audio kept ahead of the microphone. Bounds how far computer
/// audio can lag the mic in the mix (250 ms).
const MAX_BUFFERED_16K: usize = WHISPER_SAMPLE_RATE as usize / 4;
/// How long opening the tap may take before dictation goes on without it.
const OPEN_TIMEOUT: Duration = Duration::from_secs(2);

/// A running capture of the default output device, downmixed to mono. The
/// cpal stream lives on its own thread (it isn't `Send`); dropping this
/// stops it and removes the tap.
pub struct SystemAudio {
    raw: Arc<Mutex<VecDeque<f32>>>,
    resampler: Resampled,
    ready: VecDeque<f32>,
    stop: Option<mpsc::Sender<()>>,
    /// For the log line at the end: 16 kHz samples mixed in, and their peak.
    mixed: usize,
    peak: f32,
}

impl SystemAudio {
    pub fn start() -> Result<Self> {
        let raw = Arc::new(Mutex::new(VecDeque::with_capacity(MAX_RAW_SAMPLES)));
        let (opened_tx, opened_rx) = mpsc::channel::<Result<u32>>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let queue = Arc::clone(&raw);
        thread::Builder::new()
            .name("system-audio".into())
            .spawn(move || {
                let stream = match open_stream(queue) {
                    Ok((stream, rate)) => {
                        let _ = opened_tx.send(Ok(rate));
                        stream
                    }
                    Err(e) => {
                        let _ = opened_tx.send(Err(e));
                        return;
                    }
                };
                // Until stopped, or the owner is gone.
                let _ = stop_rx.recv();
                drop(stream);
                debug!("System audio capture stopped");
            })?;
        let rate = opened_rx
            .recv_timeout(OPEN_TIMEOUT)
            .map_err(|_| anyhow!("Timed out opening system audio capture"))??;
        Ok(Self {
            raw,
            resampler: Resampled::new(rate)?,
            ready: VecDeque::new(),
            stop: Some(stop_tx),
            mixed: 0,
            peak: 0.0,
        })
    }

    /// Adds the next `out.len()` samples of 16 kHz computer audio into `out`.
    /// Not yet arrived is silence; audio more than `MAX_BUFFERED_16K` ahead
    /// is dropped so the two sources stay in step.
    pub fn mix_into(&mut self, out: &mut [f32]) {
        let pending: Vec<f32> = match self.raw.lock() {
            Ok(mut raw) => raw.drain(..).collect(),
            Err(_) => Vec::new(),
        };
        if !pending.is_empty() {
            if let Err(e) = self.resampler.push(pending.into_iter()) {
                warn!("System audio resampling failed: {e}");
            }
            self.ready.extend(self.resampler.drain_output());
        }
        let excess = self
            .ready
            .len()
            .saturating_sub(MAX_BUFFERED_16K + out.len());
        self.ready.drain(..excess);
        let take = out.len().min(self.ready.len());
        self.mixed += take;
        for (sample, system) in out.iter_mut().zip(self.ready.drain(..take)) {
            self.peak = self.peak.max(system.abs());
            *sample = (*sample + system).clamp(-1.0, 1.0);
        }
    }
}

impl Drop for SystemAudio {
    fn drop(&mut self) {
        debug!(
            "System audio: mixed {:.1} s, peak {:.3}",
            self.mixed as f32 / WHISPER_SAMPLE_RATE as f32,
            self.peak
        );
        if let Some(stop) = self.stop.take() {
            let _ = stop.send(());
        }
    }
}

fn open_stream(queue: Arc<Mutex<VecDeque<f32>>>) -> Result<(cpal::Stream, u32)> {
    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or_else(|| anyhow!("No output device to capture"))?;
    let config = device.default_output_config()?;
    let rate = config.sample_rate();
    let channels = config.channels().max(1) as usize;
    debug!(
        "Capturing system audio: {} Hz, {} channel(s), {:?}",
        rate,
        channels,
        config.sample_format()
    );
    let stream_config: cpal::StreamConfig = config.config();
    let stream = device.build_input_stream(
        stream_config,
        move |data: &[f32], _: &cpal::InputCallbackInfo| {
            // Real-time thread: never wait on the sink.
            let Ok(mut raw) = queue.try_lock() else {
                return;
            };
            for frame in data.chunks_exact(channels) {
                raw.push_back(frame.iter().sum::<f32>() / channels as f32);
            }
            let excess = raw.len().saturating_sub(MAX_RAW_SAMPLES);
            raw.drain(..excess);
        },
        |e| warn!("System audio stream error: {e}"),
        None,
    )?;
    stream.play()?;
    Ok((stream, rate))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn capture(rate: u32) -> (SystemAudio, Arc<Mutex<VecDeque<f32>>>) {
        let raw = Arc::new(Mutex::new(VecDeque::new()));
        let capture = SystemAudio {
            raw: Arc::clone(&raw),
            resampler: Resampled::new(rate).unwrap(),
            ready: VecDeque::new(),
            stop: None,
            mixed: 0,
            peak: 0.0,
        };
        (capture, raw)
    }

    #[test]
    fn nothing_captured_leaves_the_microphone_as_is() {
        let (mut capture, _) = capture(48_000);
        let mut chunk = vec![0.25; 480];
        capture.mix_into(&mut chunk);
        assert!(chunk.iter().all(|&s| s == 0.25));
    }

    #[test]
    fn computer_audio_is_resampled_and_added_to_the_microphone() {
        let (mut capture, raw) = capture(48_000);
        // 100 ms of a steady 0.5 signal at 48 kHz.
        raw.lock().unwrap().extend(std::iter::repeat_n(0.5, 4_800));
        let mut chunk = vec![0.25; 480];
        // Skip the resampler's ramp-in, then the mix is mic + computer.
        capture.mix_into(&mut chunk);
        let mut chunk = vec![0.25; 480];
        capture.mix_into(&mut chunk);
        let middle = chunk[200];
        assert!((middle - 0.75).abs() < 0.05, "mixed sample {middle}");
        // Loud sums are clipped, not wrapped.
        raw.lock().unwrap().extend(std::iter::repeat_n(0.9, 4_800));
        let mut loud = vec![0.9; 480];
        capture.mix_into(&mut loud);
        capture.mix_into(&mut loud);
        assert!(loud.iter().all(|&s| s <= 1.0));
    }

    #[test]
    fn computer_audio_never_runs_far_ahead_of_the_microphone() {
        let (mut capture, raw) = capture(16_000);
        raw.lock().unwrap().extend(std::iter::repeat_n(0.1, 16_000));
        let mut chunk = vec![0.0; 480];
        capture.mix_into(&mut chunk);
        assert!(capture.ready.len() <= MAX_BUFFERED_16K);
    }
}
