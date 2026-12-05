//! Deterministic synthesis of the bundled click and typing sounds.
//!
//! The WAVs are generated from filtered noise and sine partials so the app ships
//! no third-party samples. Output is mono 16-bit PCM at 22.05 kHz, small enough
//! to keep in the repository. Running [`generate`] twice produces identical
//! bytes.

use std::f64::consts::TAU;
use std::fs;
use std::path::Path;

use anyhow::{Context, Result};

/// Sample rate of the bundled sounds, in hertz.
pub(crate) const SAMPLE_RATE: u32 = 22_050;

const CLICK_SECONDS: f64 = 0.07;
const TYPING_SECONDS: f64 = 2.6;
const TICK_SECONDS: f64 = 0.045;

/// Deterministic 32-bit linear congruential generator, matching the original
/// TypeScript generator so the committed WAVs stay reproducible.
#[derive(Debug, Clone)]
pub(crate) struct Lcg {
    state: u32,
}

impl Lcg {
    /// Create a generator from `seed`.
    pub(crate) fn new(seed: u32) -> Self {
        Self { state: seed }
    }

    /// Return the next value in `[0, 1)`.
    pub(crate) fn next_f64(&mut self) -> f64 {
        self.state = self
            .state
            .wrapping_mul(1_664_525)
            .wrapping_add(1_013_904_223);
        f64::from(self.state) / 4_294_967_296.0
    }
}

/// One short mechanical tick: filtered noise plus a resonant body.
fn tick(out: &mut [f32], start_sample: usize, gain: f64, rng: &mut Lcg, body_hz: f64) {
    let length = (f64::from(SAMPLE_RATE) * TICK_SECONDS).round() as usize;
    let rate = f64::from(SAMPLE_RATE);
    let mut low = 0.0;
    for index in 0..length {
        let target = start_sample + index;
        if target >= out.len() {
            break;
        }
        let t = index as f64 / rate;
        let attack = (t / 0.0015).min(1.0);
        let decay = (-t * 150.0).exp();
        let noise = rng.next_f64() * 2.0 - 1.0;
        // One-pole low pass keeps the noise from hissing at 22 kHz.
        low += (noise - low) * 0.55;
        let body = (TAU * body_hz * t).sin() * (-t * 220.0).exp();
        let value = (low * 0.7 + body * 0.45) * attack * decay * gain;
        out[target] = (f64::from(out[target]) + value) as f32;
    }
}

/// Synthesise the mouse-click sound.
pub(crate) fn click() -> Vec<f32> {
    let rate = f64::from(SAMPLE_RATE);
    let mut out = vec![0.0; (rate * CLICK_SECONDS).round() as usize];
    let mut rng = Lcg::new(0x5eed);
    tick(&mut out, 0, 0.8, &mut rng, 2350.0);
    tick(
        &mut out,
        (rate * 0.011).round() as usize,
        0.35,
        &mut rng,
        1500.0,
    );
    out
}

/// Synthesise the typing bed used for grouped keystroke SFX.
pub(crate) fn typing() -> Vec<f32> {
    let rate = f64::from(SAMPLE_RATE);
    let mut out = vec![0.0; (rate * TYPING_SECONDS).round() as usize];
    let mut rng = Lcg::new(0x00c0_ffee);
    let mut cursor = 0.02;
    // Irregular, moderately quick typing so an arbitrary window sounds natural.
    while cursor < TYPING_SECONDS - 0.08 {
        let gain = 0.32 + rng.next_f64() * 0.2;
        let body = 1700.0 + rng.next_f64() * 1100.0;
        tick(
            &mut out,
            (cursor * rate).round() as usize,
            gain,
            &mut rng,
            body,
        );
        cursor += 0.055 + rng.next_f64() * 0.11;
    }
    out
}

/// Encode mono `f64` samples in `[-1, 1]` as a 16-bit PCM WAV file.
pub(crate) fn encode_wav(samples: &[f32]) -> Vec<u8> {
    let data_bytes = samples.len() * 2;
    let mut out = Vec::with_capacity(44 + data_bytes);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&((36 + data_bytes) as u32).to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    out.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&(data_bytes as u32).to_le_bytes());
    for &sample in samples {
        let value = f64::from(sample).clamp(-1.0, 1.0);
        let quantised = (value * 32_767.0 + 0.5).floor() as i32;
        let quantised = quantised.clamp(i32::from(i16::MIN), i32::from(i16::MAX));
        out.extend_from_slice(&(quantised as i16).to_le_bytes());
    }
    out
}

/// Write `click.wav` and `typing.wav` into `dir`, creating it if needed.
pub(crate) fn generate(dir: &Path) -> Result<()> {
    fs::create_dir_all(dir).with_context(|| format!("could not create {}", dir.display()))?;
    for (name, samples) in [("click.wav", click()), ("typing.wav", typing())] {
        let wav = encode_wav(&samples);
        let path = dir.join(name);
        fs::write(&path, &wav).with_context(|| format!("could not write {}", path.display()))?;
        println!("{}: {} bytes", path.display(), wav.len());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lcg_is_deterministic_and_in_range() {
        let mut a = Lcg::new(0x5eed);
        let mut b = Lcg::new(0x5eed);
        for _ in 0..1000 {
            let value = a.next_f64();
            assert_eq!(value, b.next_f64());
            assert!((0.0..1.0).contains(&value));
        }
    }

    #[test]
    fn wav_header_matches_sample_count() {
        let samples = vec![0.0, 0.5, -0.5];
        let wav = encode_wav(&samples);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(&wav[36..40], b"data");
        let data_bytes = u32::from_le_bytes([wav[40], wav[41], wav[42], wav[43]]);
        assert_eq!(data_bytes as usize, samples.len() * 2);
        assert_eq!(wav.len(), 44 + samples.len() * 2);
    }

    #[test]
    fn sounds_are_deterministic() {
        assert_eq!(click(), click());
        assert_eq!(typing(), typing());
    }

    #[test]
    fn sounds_have_expected_lengths() {
        assert_eq!(click().len(), 1544); // 0.07 s at 22.05 kHz
        assert_eq!(typing().len(), 57_330); // 2.6 s at 22.05 kHz
    }

    #[test]
    fn committed_sounds_match_the_generator() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/sounds");
        for (name, samples) in [("click.wav", click()), ("typing.wav", typing())] {
            let expected = fs::read(root.join(name)).unwrap_or_default();
            assert_eq!(
                expected,
                encode_wav(&samples),
                "assets/sounds/{name} is stale; run `cargo xtask generate-sfx`"
            );
        }
    }
}
