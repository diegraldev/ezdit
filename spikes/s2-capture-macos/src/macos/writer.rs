//! AVAssetWriter wiring: hardware H.264 video + AAC audio written as a
//! **fragmented** MP4 (`movieFragmentInterval`), so a killed recording keeps
//! its already-written fragments.
//!
//! ScreenCaptureKit hands us `CMSampleBuffer`s on its own dispatch queue. They
//! are appended directly (the writer converts BGRA/420v to the encoder's
//! native format), which keeps this spike small; the production port will use
//! `AVAssetWriterInputPixelBufferAdaptor` with a reused pixel-buffer pool.

use std::path::Path;

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject};
use objc2_av_foundation::{
    AVAssetWriter, AVAssetWriterInput, AVFileTypeMPEG4, AVMediaTypeAudio, AVMediaTypeVideo,
    AVVideoAverageBitRateKey, AVVideoCodecKey, AVVideoCodecTypeH264,
    AVVideoCompressionPropertiesKey, AVVideoExpectedSourceFrameRateKey, AVVideoHeightKey,
    AVVideoWidthKey,
};
use objc2_avf_audio::{AVEncoderBitRateKey, AVFormatIDKey, AVNumberOfChannelsKey, AVSampleRateKey};
use objc2_core_media::{CMSampleBuffer, CMTime, CMTimeFlags};
use objc2_foundation::{NSDictionary, NSMutableDictionary, NSNumber, NSString, NSURL};
use objc2_screen_capture_kit::SCStreamOutputType;

use crate::macos::SpikeError;
use crate::metrics::{SyncAnalyzer, SyncSummary};
use crate::plan::CapturePlan;

/// `kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange` ('420v'), the encoder's
/// preferred input format.
pub const PIXEL_FORMAT_420V: u32 = 0x3432_3076;

/// `kAudioFormatMPEG4AAC` ('aac ').
const AUDIO_FORMAT_AAC: u32 = 0x6161_6320;

/// One movie fragment every second; Apple recommends >= 1 s and <= 10 s.
const FRAGMENT_INTERVAL_SECONDS: f64 = 1.0;

/// Statistics gathered by the writer besides A/V sync.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct WriterStats {
    /// Sample buffers dropped because the encoder was not ready.
    pub dropped: u64,
    /// Microphone sample buffers seen.
    pub mic_buffers: u64,
    /// True once `finishWriting` returned success.
    pub finished: bool,
}

/// Fragmented-MP4 writer fed from ScreenCaptureKit sample buffers.
pub struct FragmentedWriter {
    writer: Retained<AVAssetWriter>,
    video: Retained<AVAssetWriterInput>,
    audio: Retained<AVAssetWriterInput>,
    mic: Option<Retained<AVAssetWriterInput>>,
    session_start: Option<CMTime>,
    metrics: SyncAnalyzer,
    stats: WriterStats,
    first_error: Option<String>,
}

impl FragmentedWriter {
    /// Create `<path>` (replacing any previous file) and start a writing session.
    pub fn new(path: &Path, plan: &CapturePlan, mic: bool) -> Result<Self, SpikeError> {
        if path.exists() {
            std::fs::remove_file(path).map_err(|source| SpikeError::Io {
                path: path.display().to_string(),
                source,
            })?;
        }

        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.display().to_string()));
        let file_type = sym(unsafe { AVFileTypeMPEG4 }, "AVFileTypeMPEG4")?;
        let writer = unsafe { AVAssetWriter::assetWriterWithURL_fileType_error(&url, file_type) }
            .map_err(|error| {
            SpikeError::AssetWriter(error.localizedDescription().to_string())
        })?;

        let video_type = sym(unsafe { AVMediaTypeVideo }, "AVMediaTypeVideo")?;
        let audio_type = sym(unsafe { AVMediaTypeAudio }, "AVMediaTypeAudio")?;
        let video_dict = video_settings(plan)?;
        let audio_dict = audio_settings(plan.audio_sample_rate, plan.audio_channels)?;

        let video = unsafe {
            AVAssetWriterInput::assetWriterInputWithMediaType_outputSettings(
                video_type,
                Some(&video_dict),
            )
        };
        let audio = unsafe {
            AVAssetWriterInput::assetWriterInputWithMediaType_outputSettings(
                audio_type,
                Some(&audio_dict),
            )
        };
        let mic_input = if mic {
            Some(unsafe {
                AVAssetWriterInput::assetWriterInputWithMediaType_outputSettings(
                    audio_type,
                    Some(&audio_dict),
                )
            })
        } else {
            None
        };

        unsafe {
            // Real-time source: drop samples instead of blocking the capture queue.
            video.setExpectsMediaDataInRealTime(true);
            audio.setExpectsMediaDataInRealTime(true);
            if let Some(input) = &mic_input {
                input.setExpectsMediaDataInRealTime(true);
            }
            writer.addInput(&video);
            writer.addInput(&audio);
            if let Some(input) = &mic_input {
                writer.addInput(input);
            }
            writer.setMovieFragmentInterval(CMTime::with_seconds(FRAGMENT_INTERVAL_SECONDS, 600));
            if !writer.startWriting() {
                return Err(SpikeError::AssetWriter(writer_error(&writer)));
            }
        }

        Ok(Self {
            writer,
            video,
            audio,
            mic: mic_input,
            session_start: None,
            metrics: SyncAnalyzer::default(),
            stats: WriterStats::default(),
            first_error: None,
        })
    }

    /// Append one ScreenCaptureKit sample buffer.
    pub fn push(&mut self, sample: &CMSampleBuffer, kind: SCStreamOutputType) {
        if self.first_error.is_some() {
            return;
        }
        let pts = unsafe { sample.presentation_time_stamp() };
        if !pts.flags.contains(CMTimeFlags::Valid) {
            return;
        }
        let seconds = unsafe { pts.seconds() };
        if !seconds.is_finite() {
            return;
        }

        if self.session_start.is_none() {
            self.session_start = Some(pts);
            unsafe { self.writer.startSessionAtSourceTime(pts) };
        }

        if kind == SCStreamOutputType::Screen {
            self.metrics.push_video(seconds);
            let (dropped, error) = append(&self.video, sample);
            self.record_append(dropped, error);
        } else if kind == SCStreamOutputType::Audio {
            self.metrics.push_audio(seconds);
            let (dropped, error) = append(&self.audio, sample);
            self.record_append(dropped, error);
        } else if kind == SCStreamOutputType::Microphone {
            self.stats.mic_buffers = self.stats.mic_buffers.saturating_add(1);
            if let Some(input) = &self.mic {
                let (dropped, error) = append(input, sample);
                self.record_append(dropped, error);
            }
        }
    }

    fn record_append(&mut self, dropped: bool, error: Option<String>) {
        if dropped {
            self.stats.dropped = self.stats.dropped.saturating_add(1);
        }
        if let Some(message) = error {
            self.first_error = Some(message);
        }
    }

    /// Current A/V statistics; safe while capture is running.
    pub fn metrics(&self) -> SyncSummary {
        self.metrics.summary()
    }

    /// Writer statistics plus any deferred error.
    pub fn stats(&self) -> (WriterStats, Option<&str>) {
        (self.stats, self.first_error.as_deref())
    }

    /// Mark every input finished and finalise the file.
    pub fn finish(&mut self) -> Result<(), SpikeError> {
        if let Some(message) = &self.first_error {
            return Err(SpikeError::Capture(message.clone()));
        }
        unsafe {
            self.video.markAsFinished();
            self.audio.markAsFinished();
            if let Some(input) = &self.mic {
                input.markAsFinished();
            }
            #[allow(deprecated)]
            if !self.writer.finishWriting() {
                return Err(SpikeError::AssetWriter(writer_error(&self.writer)));
            }
        }
        self.stats.finished = true;
        Ok(())
    }
}

/// Append with a readiness check; returns `(dropped, deferred_error)`.
fn append(input: &AVAssetWriterInput, sample: &CMSampleBuffer) -> (bool, Option<String>) {
    if !unsafe { input.isReadyForMoreMediaData() } {
        return (true, None);
    }
    if unsafe { input.appendSampleBuffer(sample) } {
        (false, None)
    } else {
        (
            false,
            Some("AVAssetWriter rejected a sample buffer".to_owned()),
        )
    }
}

fn writer_error(writer: &AVAssetWriter) -> String {
    unsafe { writer.error() }
        .map(|error| error.localizedDescription().to_string())
        .unwrap_or_else(|| "AVAssetWriter reported failure without an error".to_owned())
}

fn video_settings(
    plan: &CapturePlan,
) -> Result<Retained<NSDictionary<NSString, AnyObject>>, SpikeError> {
    let compression = NSMutableDictionary::<NSString, AnyObject>::new();
    set_number(
        &compression,
        sym(
            unsafe { AVVideoAverageBitRateKey },
            "AVVideoAverageBitRateKey",
        )?,
        plan.video_bitrate,
    );
    set_number(
        &compression,
        sym(
            unsafe { AVVideoExpectedSourceFrameRateKey },
            "AVVideoExpectedSourceFrameRateKey",
        )?,
        plan.fps,
    );

    let settings = NSMutableDictionary::<NSString, AnyObject>::new();
    set_object(
        &settings,
        sym(unsafe { AVVideoCodecKey }, "AVVideoCodecKey")?,
        sym(unsafe { AVVideoCodecTypeH264 }, "AVVideoCodecTypeH264")?.as_ref(),
    );
    set_number(
        &settings,
        sym(unsafe { AVVideoWidthKey }, "AVVideoWidthKey")?,
        plan.width,
    );
    set_number(
        &settings,
        sym(unsafe { AVVideoHeightKey }, "AVVideoHeightKey")?,
        plan.height,
    );
    set_object(
        &settings,
        sym(
            unsafe { AVVideoCompressionPropertiesKey },
            "AVVideoCompressionPropertiesKey",
        )?,
        compression.as_ref(),
    );
    Ok(settings.into_super())
}

fn audio_settings(
    sample_rate: u32,
    channels: u16,
) -> Result<Retained<NSDictionary<NSString, AnyObject>>, SpikeError> {
    let settings = NSMutableDictionary::<NSString, AnyObject>::new();
    set_number(
        &settings,
        sym(unsafe { AVFormatIDKey }, "AVFormatIDKey")?,
        AUDIO_FORMAT_AAC,
    );
    set_number(
        &settings,
        sym(unsafe { AVSampleRateKey }, "AVSampleRateKey")?,
        sample_rate,
    );
    set_number(
        &settings,
        sym(unsafe { AVNumberOfChannelsKey }, "AVNumberOfChannelsKey")?,
        u32::from(channels),
    );
    set_number(
        &settings,
        sym(unsafe { AVEncoderBitRateKey }, "AVEncoderBitRateKey")?,
        192_000,
    );
    Ok(settings.into_super())
}

/// Read a framework constant that may be weak-linked.
fn sym<T>(value: Option<&'static T>, name: &'static str) -> Result<&'static T, SpikeError> {
    value.ok_or(SpikeError::MissingFrameworkSymbol(name))
}

fn set_object(
    dictionary: &NSMutableDictionary<NSString, AnyObject>,
    key: &NSString,
    value: &AnyObject,
) {
    // SAFETY: the key is a framework constant, the dictionary is mutable and
    // both objects outlive the call (the dictionary retains them).
    unsafe { dictionary.setObject_forKey(value, ProtocolObject::from_ref(key)) };
}

fn set_number(dictionary: &NSMutableDictionary<NSString, AnyObject>, key: &NSString, value: u32) {
    let number = NSNumber::numberWithUnsignedInt(value);
    set_object(dictionary, key, number.as_ref());
}
