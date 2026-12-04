//! Whisper.cpp bindings: model loading, word timestamps, language detection and
//! cooperative cancellation.
//!
//! The GPU backend is selected at compile time through the crate's `gpu-*`
//! features. When initialisation with a GPU fails, loading retries on the CPU
//! so the feature can never make the app unusable.

use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use ezdit_model::CaptionWord;
use whisper_rs::{
    FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, get_lang_str,
};

use crate::models::ModelManager;
use crate::transcript::{is_speech_word, words_to_text};
use crate::{MlError, Transcript};

/// A loaded Whisper model. Cheap to keep alive; transcription creates a fresh
/// decoder state per call so concurrent requests cannot corrupt each other.
#[derive(Debug)]
pub struct Transcriber {
    context: WhisperContext,
    model_name: String,
}

impl Transcriber {
    /// Loads a GGML model from disk, falling back to the CPU when the GPU
    /// backend is unavailable.
    pub fn load(path: impl AsRef<Path>) -> Result<Self, MlError> {
        let path = path.as_ref();
        let model_name = path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or("whisper")
            .to_owned();
        let gpu = WhisperContextParameters::new();
        let context = match WhisperContext::new_with_params(path, gpu) {
            Ok(context) => context,
            Err(error) => {
                tracing::warn!(%error, "whisper GPU init failed; retrying on the CPU");
                let mut cpu = WhisperContextParameters::new();
                cpu.use_gpu(false);
                WhisperContext::new_with_params(path, cpu).map_err(|error| MlError::Inference {
                    message: format!(
                        "The Whisper model at {} could not be loaded: {error}.",
                        path.display()
                    ),
                })?
            }
        };
        Ok(Self {
            context,
            model_name,
        })
    }

    /// Loads a model managed by [`ModelManager`].
    pub fn from_manager(manager: &ModelManager, name: &str) -> Result<Self, MlError> {
        Self::load(manager.model_path(name)?)
    }

    /// Model name shown in the transcript and the UI.
    #[must_use]
    pub fn model_name(&self) -> &str {
        &self.model_name
    }

    /// Transcribes 16 kHz mono audio.
    ///
    /// `language` is an ISO code, or `None` / `"auto"` to let Whisper detect it.
    /// `cancel` is polled by whisper.cpp during inference; setting it returns
    /// [`MlError::Cancelled`] and discards the partial result.
    pub fn transcribe<F>(
        &self,
        samples: &[f32],
        language: Option<&str>,
        cancel: &Arc<AtomicBool>,
        mut on_progress: F,
    ) -> Result<Transcript, MlError>
    where
        F: FnMut(f64) + 'static,
    {
        if samples.is_empty() {
            return Err(MlError::Inference {
                message: "There is no audio to transcribe.".to_owned(),
            });
        }
        if cancel.load(Ordering::Relaxed) {
            return Err(MlError::Cancelled);
        }

        let mut state = self
            .context
            .create_state()
            .map_err(|error| MlError::Inference {
                message: format!("Whisper could not create a decoder: {error}."),
            })?;

        let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 5 });
        let threads =
            std::thread::available_parallelism().map_or(4, |count| count.get().min(8)) as i32;
        params.set_n_threads(threads);
        params.set_translate(false);
        params.set_language(normalize_language(language));
        params.set_no_context(true);
        params.set_token_timestamps(true);
        params.set_split_on_word(true);
        params.set_print_special(false);
        params.set_print_progress(false);
        params.set_print_realtime(false);
        params.set_print_timestamps(false);
        let progress: Option<Box<dyn FnMut(i32)>> = Some(Box::new(move |percent: i32| {
            on_progress(f64::from(percent) / 100.0);
        }));
        params.set_progress_callback_safe::<_, Box<dyn FnMut(i32)>>(progress);
        let abort = Arc::clone(cancel);
        let is_cancelled: Option<Box<dyn FnMut() -> bool>> =
            Some(Box::new(move || abort.load(Ordering::Relaxed)));
        params.set_abort_callback_safe::<_, Box<dyn FnMut() -> bool>>(is_cancelled);

        if let Err(error) = state.full(params, samples) {
            return Err(if cancel.load(Ordering::Relaxed) {
                MlError::Cancelled
            } else {
                MlError::Inference {
                    message: format!("Whisper could not transcribe the audio: {error}."),
                }
            });
        }
        if cancel.load(Ordering::Relaxed) {
            return Err(MlError::Cancelled);
        }

        let words = collect_words(&state);
        let text = words_to_text(&words);
        let detected = if language.is_some_and(|value| !value.is_empty() && value != "auto") {
            language.map(str::to_owned)
        } else {
            get_lang_str(state.full_lang_id_from_state()).map(str::to_owned)
        };

        Ok(Transcript {
            text,
            words,
            language: detected,
            model: self.model_name.clone(),
            duration: samples.len() as f64 / f64::from(crate::audio::WHISPER_SAMPLE_RATE),
        })
    }
}

fn normalize_language(language: Option<&str>) -> Option<&str> {
    match language {
        None | Some("") | Some("auto") => None,
        Some(code) => Some(code),
    }
}

fn is_annotation(text: &str) -> bool {
    let trimmed = text.trim();
    trimmed.starts_with("[_") && trimmed.ends_with(']')
}

fn collect_words(state: &whisper_rs::WhisperState) -> Vec<CaptionWord> {
    let mut words: Vec<CaptionWord> = Vec::new();
    let mut current: Option<CaptionWord> = None;

    for segment in state.as_iter() {
        for index in 0..segment.n_tokens() {
            let Some(token) = segment.get_token(index) else {
                continue;
            };
            let Ok(text) = token.to_str() else {
                continue;
            };
            if is_annotation(text) || !is_speech_word(text) {
                continue;
            }
            let data = token.token_data();
            let start = data.t0 as f64 / 100.0;
            let end = data.t1 as f64 / 100.0;
            let starts_new = text.starts_with(char::is_whitespace) || current.is_none();
            if starts_new {
                if let Some(finished) = current.take() {
                    words.push(finished);
                }
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    current = Some(CaptionWord {
                        text: trimmed.to_owned(),
                        start,
                        end,
                    });
                }
            } else if let Some(word) = current.as_mut() {
                word.text.push_str(text);
                word.end = end;
            }
        }
        if let Some(finished) = current.take() {
            words.push(finished);
        }
    }

    // Token timings can be missing for some models; fall back to segment text.
    if words.is_empty() {
        for segment in state.as_iter() {
            let Ok(text) = segment.to_str() else {
                continue;
            };
            let trimmed = text.trim();
            if !is_speech_word(trimmed) {
                continue;
            }
            words.push(CaptionWord {
                text: trimmed.to_owned(),
                start: segment.start_timestamp() as f64 / 100.0,
                end: segment.end_timestamp() as f64 / 100.0,
            });
        }
    }

    words
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn language_normalization_accepts_auto() {
        assert_eq!(normalize_language(None), None);
        assert_eq!(normalize_language(Some("")), None);
        assert_eq!(normalize_language(Some("auto")), None);
        assert_eq!(normalize_language(Some("es")), Some("es"));
    }

    /// Optional end-to-end smoke test. Point `EZDIT_WHISPER_MODEL` at a
    /// `ggml-tiny.bin` download (about 78 MB) and run with `--ignored`.
    #[test]
    #[ignore = "downloads / needs a local ggml-tiny.bin (set EZDIT_WHISPER_MODEL)"]
    fn tiny_model_transcribes_silence() {
        let Ok(path) = std::env::var("EZDIT_WHISPER_MODEL") else {
            return;
        };
        let transcriber = Transcriber::load(path).expect("load tiny model");
        let samples = vec![0.0_f32; 16_000];
        let cancel = Arc::new(AtomicBool::new(false));
        let transcript = transcriber
            .transcribe(&samples, Some("en"), &cancel, |_| {})
            .expect("transcribe");
        assert!((transcript.duration - 1.0).abs() < 1e-6);
        assert_eq!(transcript.model, "ggml-tiny");
    }
}
