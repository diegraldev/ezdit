//! The Objective-C object ScreenCaptureKit calls back on its sample-handler
//! queue. The writer lives inside it, so no `Retained<AVAssetWriter>` crosses a
//! thread boundary and no lock is taken on the caller's thread.

use std::sync::Mutex;

use objc2::rc::Retained;
use objc2::runtime::{NSObject, NSObjectProtocol};
use objc2::{AllocAnyThread, DefinedClass, define_class, msg_send};
use objc2_core_media::CMSampleBuffer;
use objc2_screen_capture_kit::{SCStream, SCStreamOutput, SCStreamOutputType};

use crate::macos::SpikeError;
use crate::macos::writer::{FragmentedWriter, WriterStats};
use crate::metrics::SyncSummary;

/// Ivars of [`CaptureOutput`].
pub struct OutputIvars {
    writer: Mutex<FragmentedWriter>,
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements, and the class only
    // stores Rust data.
    #[unsafe(super(NSObject))]
    #[name = "EzditS2CaptureOutput"]
    #[ivars = OutputIvars]
    pub struct CaptureOutput;

    unsafe impl NSObjectProtocol for CaptureOutput {}

    // SAFETY: the method signature matches SCStreamOutput's optional method.
    unsafe impl SCStreamOutput for CaptureOutput {
        #[unsafe(method(stream:didOutputSampleBuffer:ofType:))]
        fn did_output_sample_buffer(
            &self,
            _stream: &SCStream,
            sample_buffer: &CMSampleBuffer,
            output_type: SCStreamOutputType,
        ) {
            // A panic must never unwind through an Objective-C callback.
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                if let Ok(mut writer) = self.ivars().writer.lock() {
                    writer.push(sample_buffer, output_type);
                }
            }));
            if result.is_err() {
                eprintln!("capture callback panicked; sample dropped");
            }
        }
    }
);

impl CaptureOutput {
    /// Wrap a writer in a fresh output object.
    pub fn new(writer: FragmentedWriter) -> Retained<Self> {
        let this = Self::alloc().set_ivars(OutputIvars {
            writer: Mutex::new(writer),
        });
        // SAFETY: `init` is NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }

    /// Current A/V sync statistics.
    pub fn metrics(&self) -> SyncSummary {
        self.ivars()
            .writer
            .lock()
            .map(|writer| writer.metrics())
            .unwrap_or_default()
    }

    /// Writer statistics and the first deferred error, if any.
    pub fn stats(&self) -> (WriterStats, Option<String>) {
        self.ivars()
            .writer
            .lock()
            .map(|writer| {
                let (stats, error) = writer.stats();
                (stats, error.map(str::to_owned))
            })
            .unwrap_or_default()
    }

    /// Finalise the file.
    pub fn finish(&self) -> Result<(), SpikeError> {
        self.ivars()
            .writer
            .lock()
            .map_err(|_| SpikeError::Capture("capture state was poisoned by a panic".to_owned()))?
            .finish()
    }
}
