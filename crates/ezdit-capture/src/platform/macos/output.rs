//! The Objective-C object ScreenCaptureKit calls back on its sample-handler queue.
//!
//! Frames and audio blocks are converted here, on ScreenCaptureKit's own queue, and pushed into the
//! session's sinks. Nothing blocks on the encoding worker: the sinks only enqueue, so a slow encoder
//! can never stall the screen stream. A panic in this callback must not unwind into Objective-C, so
//! every call is wrapped in `catch_unwind`.

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use objc2::rc::Retained;
use objc2::runtime::{NSObject, NSObjectProtocol};
use objc2::{AllocAnyThread, DefinedClass, define_class, msg_send};
use objc2_core_audio_types::{AudioBuffer, AudioBufferList, AudioStreamBasicDescription};
use objc2_core_media::{
    CMAudioFormatDescriptionGetStreamBasicDescription, CMSampleBuffer, CMTimeFlags,
};
use objc2_core_video::{
    CVPixelBufferGetBaseAddress, CVPixelBufferGetBytesPerRow, CVPixelBufferGetHeight,
    CVPixelBufferGetPixelFormatType, CVPixelBufferGetWidth, CVPixelBufferLockBaseAddress,
    CVPixelBufferLockFlags, CVPixelBufferUnlockBaseAddress,
};
use objc2_screen_capture_kit::{SCStream, SCStreamOutput, SCStreamOutputType};

use crate::platform::macos::audio::{
    FLAG_IS_BIG_ENDIAN, FLAG_IS_FLOAT, FLAG_IS_NON_INTERLEAVED, PcmFormat, interleave,
};
use crate::platform::macos::pixel::{PIXEL_FORMAT_32BGRA, bgra_to_rgba};
use crate::{AssetKind, AudioSink, CapturedAudio, CapturedFrame, FrameSink};

/// Channels above this are mixed down by dropping the extras; macOS never reports more than 8.
const MAX_CHANNELS: usize = 8;
/// Words reserved for the variable-length `AudioBufferList` when a stream first reports its size.
const INITIAL_AUDIO_WORDS: usize = 16;

/// The frame sink shared between the screen stream and the webcam thread.
pub(crate) type SharedFrameSink = Arc<Mutex<FrameSink>>;

/// Kept alive by the backend so `start_audio` can attach the system-audio sink after `start`.
pub(crate) type SharedAudioSlot = Arc<Mutex<Option<AudioSink>>>;

/// Maps ScreenCaptureKit's host-clock timestamps onto the capture clock.
struct Timing {
    origin: f64,
    base_pts: Option<f64>,
}

impl Timing {
    fn timestamp(&mut self, pts: f64) -> f64 {
        let base = *self.base_pts.get_or_insert(pts);
        self.origin + (pts - base).max(0.0)
    }
}

/// Buffers reused across callbacks so the capture queue does not allocate per frame.
#[derive(Default)]
struct Scratch {
    pcm: Vec<f32>,
    audio_list: Vec<u64>,
}

/// Ivars of [`CaptureOutput`].
pub(crate) struct OutputIvars {
    frames: SharedFrameSink,
    audio: SharedAudioSlot,
    timing: Mutex<Timing>,
    scratch: Mutex<Scratch>,
    warned_pixels: AtomicBool,
    warned_audio: AtomicBool,
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements and this class only stores Rust data.
    #[unsafe(super(NSObject))]
    #[name = "EzditMacCaptureOutput"]
    #[ivars = OutputIvars]
    pub(crate) struct CaptureOutput;

    unsafe impl NSObjectProtocol for CaptureOutput {}

    // SAFETY: the method signature matches SCStreamOutput's only required method.
    unsafe impl SCStreamOutput for CaptureOutput {
        #[unsafe(method(stream:didOutputSampleBuffer:ofType:))]
        fn did_output_sample_buffer(
            &self,
            _stream: &SCStream,
            sample_buffer: &CMSampleBuffer,
            output_type: SCStreamOutputType,
        ) {
            // A panic must never unwind through an Objective-C callback frame.
            let result = catch_unwind(AssertUnwindSafe(|| {
                if output_type == SCStreamOutputType::Screen {
                    self.push_video(sample_buffer);
                } else if output_type == SCStreamOutputType::Audio {
                    self.push_audio(sample_buffer);
                }
            }));
            if result.is_err() {
                tracing::error!("a macOS capture callback panicked; the sample was dropped");
            }
        }
    }
);

impl CaptureOutput {
    /// Wraps the sinks in a fresh output object whose `t = 0` is `origin` seconds.
    pub(crate) fn new(
        frames: SharedFrameSink,
        audio: SharedAudioSlot,
        origin: f64,
    ) -> Retained<Self> {
        let this = Self::alloc().set_ivars(OutputIvars {
            frames,
            audio,
            timing: Mutex::new(Timing {
                origin,
                base_pts: None,
            }),
            scratch: Mutex::new(Scratch::default()),
            warned_pixels: AtomicBool::new(false),
            warned_audio: AtomicBool::new(false),
        });
        // SAFETY: `init` is NSObject's designated initialiser.
        unsafe { msg_send![super(this), init] }
    }

    /// Starts delivering system audio, or replaces the previous sink.
    pub(crate) fn attach_audio(&self, sink: AudioSink) {
        if let Ok(mut slot) = self.ivars().audio.lock() {
            *slot = Some(sink);
        }
    }

    /// True when a system-audio sink has been attached.
    pub(crate) fn has_audio(&self) -> bool {
        self.ivars()
            .audio
            .lock()
            .map(|slot| slot.is_some())
            .unwrap_or(false)
    }

    fn push_video(&self, sample: &CMSampleBuffer) {
        let Some(pts) = sample_time(sample) else {
            return;
        };
        // SAFETY: the sample buffer is valid for the duration of this callback.
        let Some(image) = (unsafe { sample.image_buffer() }) else {
            return;
        };

        let format = CVPixelBufferGetPixelFormatType(&image);
        if format != PIXEL_FORMAT_32BGRA {
            if !self.ivars().warned_pixels.swap(true, Ordering::Relaxed) {
                tracing::warn!(
                    format,
                    "ScreenCaptureKit delivered an unexpected pixel format; frames are skipped"
                );
            }
            return;
        }

        let width = CVPixelBufferGetWidth(&image);
        let height = CVPixelBufferGetHeight(&image);
        let stride = CVPixelBufferGetBytesPerRow(&image);
        let Some(len) = stride.checked_mul(height) else {
            return;
        };
        if width == 0 || height == 0 || len == 0 {
            return;
        }

        // SAFETY: locking makes the pixel memory CPU-readable until the matching unlock.
        if unsafe { CVPixelBufferLockBaseAddress(&image, CVPixelBufferLockFlags::ReadOnly) } != 0 {
            return;
        }
        let base = CVPixelBufferGetBaseAddress(&image).cast::<u8>();
        let mut rgba = Vec::new();
        if !base.is_null() {
            // SAFETY: the buffer is locked and CoreVideo guarantees `stride * height` bytes.
            let src = unsafe { std::slice::from_raw_parts(base, len) };
            if let Err(error) = bgra_to_rgba(src, width, height, stride, &mut rgba) {
                tracing::warn!(%error, "a screen frame could not be converted");
            }
        }
        // SAFETY: unlocks the same buffer locked above; the pixel data has been copied out.
        unsafe { CVPixelBufferUnlockBaseAddress(&image, CVPixelBufferLockFlags::ReadOnly) };

        if rgba.is_empty() {
            return;
        }
        let timestamp = self.timestamp(pts);
        let frame = CapturedFrame {
            timestamp,
            kind: AssetKind::Screen,
            width: u32::try_from(width).unwrap_or(u32::MAX),
            height: u32::try_from(height).unwrap_or(u32::MAX),
            rgba,
        };
        if let Ok(mut sink) = self.ivars().frames.lock() {
            (sink)(frame);
        }
    }

    fn push_audio(&self, sample: &CMSampleBuffer) {
        let Some(pts) = sample_time(sample) else {
            return;
        };
        let Ok(mut slot) = self.ivars().audio.lock() else {
            return;
        };
        let Some(sink) = slot.as_mut() else {
            return;
        };
        let Some(format) = audio_format(sample) else {
            return;
        };
        if !format.is_supported() {
            if !self.ivars().warned_audio.swap(true, Ordering::Relaxed) {
                tracing::warn!(
                    bits = format.bits_per_channel,
                    channels = format.channels,
                    "system audio uses an unsupported layout; the take records without it"
                );
            }
            return;
        }

        let mut scratch = match self.ivars().scratch.lock() {
            Ok(scratch) => scratch,
            Err(_) => return,
        };
        let planes = match read_planes(sample, &mut scratch.audio_list) {
            Some(planes) => planes,
            None => return,
        };
        let slices = &planes.slices[..planes.count];
        if let Err(error) = interleave(&format, slices, &mut scratch.pcm) {
            tracing::warn!(%error, "system audio could not be decoded");
            return;
        }
        if scratch.pcm.is_empty() {
            return;
        }
        let timestamp = self.timestamp(pts);
        let chunk = CapturedAudio {
            timestamp,
            sample_rate: format.sample_rate,
            channels: format.channels,
            samples: std::mem::take(&mut scratch.pcm),
        };
        drop(scratch);
        (sink)(chunk);
    }

    fn timestamp(&self, pts: f64) -> f64 {
        self.ivars()
            .timing
            .lock()
            .map(|mut timing| timing.timestamp(pts))
            .unwrap_or(pts)
    }
}

/// The presentation timestamp in seconds, when CoreMedia provided a usable one.
fn sample_time(sample: &CMSampleBuffer) -> Option<f64> {
    // SAFETY: reading the timestamp of a live sample buffer.
    let pts = unsafe { sample.presentation_time_stamp() };
    if !pts.flags.contains(CMTimeFlags::Valid) {
        return None;
    }
    // SAFETY: same sample buffer; `seconds` only divides the numeric fields.
    let seconds = unsafe { pts.seconds() };
    seconds.is_finite().then_some(seconds)
}

/// Reads the PCM layout from the sample's format description.
fn audio_format(sample: &CMSampleBuffer) -> Option<PcmFormat> {
    // SAFETY: the description is owned by the sample and read synchronously.
    let description = unsafe { sample.format_description() }?;
    // SAFETY: an audio sample buffer always carries an audio format description.
    let asbd: &AudioStreamBasicDescription =
        unsafe { CMAudioFormatDescriptionGetStreamBasicDescription(&description).as_ref() }?;
    Some(PcmFormat {
        sample_rate: round_u32(asbd.mSampleRate),
        channels: u16::try_from(asbd.mChannelsPerFrame).unwrap_or(0),
        bits_per_channel: u16::try_from(asbd.mBitsPerChannel).unwrap_or(0),
        float: asbd.mFormatFlags & FLAG_IS_FLOAT != 0,
        interleaved: asbd.mFormatFlags & FLAG_IS_NON_INTERLEAVED == 0,
        big_endian: asbd.mFormatFlags & FLAG_IS_BIG_ENDIAN != 0,
    })
}

fn round_u32(value: f64) -> u32 {
    if value.is_finite() && value > 0.0 {
        u32::try_from(value.round() as u64).unwrap_or(0)
    } else {
        0
    }
}

/// Planar or interleaved PCM planes borrowed from an `AudioBufferList`.
struct AudioPlanes<'a> {
    slices: [&'a [u8]; MAX_CHANNELS],
    count: usize,
}

/// Copies the sample's audio buffers into borrowed slices.
///
/// `words` is reused between callbacks and only grows, so a steady stream allocates nothing here.
fn read_planes<'a>(sample: &'a CMSampleBuffer, words: &mut Vec<u64>) -> Option<AudioPlanes<'a>> {
    let mut needed = 0_usize;
    // SAFETY: a size query is the documented way to learn the variable-length list size.
    let status = unsafe {
        sample.audio_buffer_list_with_retained_block_buffer(
            &mut needed,
            std::ptr::null_mut(),
            0,
            None,
            None,
            0,
            std::ptr::null_mut(),
        )
    };
    if status != 0 || needed < std::mem::size_of::<AudioBufferList>() {
        return None;
    }

    let word_bytes = std::mem::size_of::<u64>();
    let required_words = needed.div_ceil(word_bytes);
    if words.len() < required_words {
        words.resize(required_words.max(INITIAL_AUDIO_WORDS), 0);
    }
    let list_ptr = words.as_mut_ptr().cast::<AudioBufferList>();
    // SAFETY: `list_ptr` points at `words.len() * 8` zeroed, 8-byte-aligned bytes, which is at least
    // `needed` bytes; CoreMedia fills in the buffer list.
    let status = unsafe {
        sample.audio_buffer_list_with_retained_block_buffer(
            &mut needed,
            list_ptr,
            words.len() * word_bytes,
            None,
            None,
            0,
            std::ptr::null_mut(),
        )
    };
    if status != 0 {
        return None;
    }

    // SAFETY: on success CoreMedia filled in a valid `AudioBufferList` with `mNumberBuffers` entries.
    let count = unsafe { (*list_ptr).mNumberBuffers as usize }.min(MAX_CHANNELS);
    let mut planes = AudioPlanes {
        slices: [&[]; MAX_CHANNELS],
        count,
    };
    if count == 0 {
        return Some(planes);
    }
    // SAFETY: the variable-length array is declared with one element and `count` more follow it;
    // the storage above was sized from the size CoreMedia reported.
    let buffers: &[AudioBuffer] =
        unsafe { std::slice::from_raw_parts((*list_ptr).mBuffers.as_ptr(), count) };
    for (index, buffer) in buffers.iter().enumerate() {
        if buffer.mData.is_null() {
            continue;
        }
        let bytes = buffer.mDataByteSize as usize;
        // SAFETY: CoreMedia owns the samples for as long as the sample buffer is alive.
        planes.slices[index] =
            unsafe { std::slice::from_raw_parts(buffer.mData.cast::<u8>(), bytes) };
    }
    Some(planes)
}

/// Builds the shared frame sink so the webcam thread and the screen stream publish to one place.
pub(crate) fn shared_sink(sink: FrameSink) -> SharedFrameSink {
    Arc::new(Mutex::new(sink))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timing_maps_the_first_sample_to_the_origin() {
        let mut timing = Timing {
            origin: 42.5,
            base_pts: None,
        };
        assert_eq!(timing.timestamp(1_000.0), 42.5);
        assert_eq!(timing.timestamp(1_001.5), 44.0);
        // A clock that jumps backwards never produces a negative take time.
        assert_eq!(timing.timestamp(999.0), 42.5);
    }

    #[test]
    fn timing_is_shared_between_video_and_audio() {
        let mut timing = Timing {
            origin: 0.0,
            base_pts: None,
        };
        let video = timing.timestamp(10.0);
        let audio = timing.timestamp(10.02);
        assert!((audio - video - 0.02).abs() < 1e-9);
    }

    #[test]
    fn rounding_guards_against_bad_sample_rates() {
        assert_eq!(round_u32(48_000.0), 48_000);
        assert_eq!(round_u32(44_099.6), 44_100);
        assert_eq!(round_u32(0.0), 0);
        assert_eq!(round_u32(-1.0), 0);
        assert_eq!(round_u32(f64::NAN), 0);
    }
}
