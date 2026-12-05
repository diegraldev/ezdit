//! Device discovery and microphone capture.
//!
//! Cameras are enumerated through `nokhwa` and microphones through `cpal`. Loopback inputs (the
//! "monitor of ..." / "Stereo Mix" style devices) are split into their own bucket so the recorder
//! settings can offer them as a system-audio fallback when the platform capture backend cannot
//! attach desktop audio itself.

use crate::{AudioSink, CaptureError, CapturedAudio};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample};
use serde::{Deserialize, Serialize};
use std::sync::mpsc;
use std::time::Duration;

/// One pickable camera or audio input.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceOption {
    pub id: String,
    pub label: String,
}

/// Everything the recorder settings dialog lists.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCatalog {
    pub cameras: Vec<DeviceOption>,
    pub microphones: Vec<DeviceOption>,
    /// Monitor / loopback inputs that mirror desktop output.
    pub system_audio: Vec<DeviceOption>,
}

/// The kind of device a platform reported.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DeviceKind {
    /// A camera.
    VideoInput,
    /// A microphone or loopback input.
    AudioInput,
}

/// One device as reported by a platform API.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeviceInfo {
    pub kind: DeviceKind,
    pub id: String,
    pub label: String,
}

/// Exact names `cpal` reports on Linux for raw ALSA plumbing, not real hardware.
const ALSA_PLUMBING_NAMES: [&str; 9] = [
    "null",
    "default",
    "lavrate",
    "samplerate",
    "speexrate",
    "upmix",
    "vdownmix",
    "oss",
    "jack",
];

/// Prefixes of ALSA's `name:CARD=...` / `name:0,0` pseudo-devices.
const ALSA_PLUMBING_PREFIXES: [&str; 8] = [
    "sysdefault",
    "front",
    "surround",
    "dmix",
    "dsnoop",
    "iec958",
    "hdmi",
    "usbstream",
];

/// Whether an input label names raw ALSA plumbing rather than a pickable device.
///
/// The ALSA host exposes `null`, `default`, `sysdefault:*`, `dmix:*`, `dsnoop:*` and a dozen more
/// virtual PCM nodes. None of them can be recorded from correctly; showing them just buries the
/// real microphone under a wall of identical plumbing rows. PipeWire/Pulse hosts already hand us
/// friendly names, so these patterns only hide genuinely unusable inputs.
#[must_use]
pub(crate) fn is_alsa_plumbing(label: &str) -> bool {
    let value = label.trim().to_ascii_lowercase();
    if value.is_empty() {
        return false;
    }
    let head = value.split(':').next().unwrap_or(&value);
    ALSA_PLUMBING_NAMES.contains(&value.as_str())
        || ALSA_PLUMBING_NAMES.contains(&head)
        || ALSA_PLUMBING_PREFIXES
            .iter()
            .any(|prefix| head.starts_with(prefix))
}

/// Normalises a platform label for de-duplication without changing what the user sees.
///
/// ALSA often reports the same microphone twice, once as `USB Mic` and once as
/// `USB Mic (hw:1,0)`. Folding the hardware suffix and case away keeps one friendly row.
#[must_use]
pub(crate) fn device_label_key(label: &str) -> String {
    let mut value = label.trim().to_ascii_lowercase();
    for marker in [" (hw:", " [hw:", " (device", " (card"] {
        if let Some(index) = value.find(marker) {
            value.truncate(index);
        }
    }
    value.trim_end().to_owned()
}

/// Stable, de-duplicated picker entries with readable fallbacks when labels are hidden.
///
/// Raw ALSA plumbing inputs are dropped, and entries that share a normalised label collapse into
/// one row so the device dropdowns stay short and predictable.
#[must_use]
pub fn to_device_catalog(devices: &[DeviceInfo]) -> DeviceCatalog {
    let mut catalog = DeviceCatalog::default();
    let mut seen_ids = std::collections::HashSet::new();
    let mut seen_cameras = std::collections::HashSet::new();
    let mut seen_mics = std::collections::HashSet::new();
    let mut seen_loopbacks = std::collections::HashSet::new();

    for device in devices {
        if device.id.is_empty() || !seen_ids.insert(device.id.clone()) {
            continue;
        }
        let label = device.label.trim();
        match device.kind {
            DeviceKind::VideoInput => {
                let label = if label.is_empty() {
                    format!("Camera {}", catalog.cameras.len() + 1)
                } else {
                    label.to_owned()
                };
                if !seen_cameras.insert(device_label_key(&label)) {
                    continue;
                }
                catalog.cameras.push(DeviceOption {
                    id: device.id.clone(),
                    label,
                });
            }
            DeviceKind::AudioInput if is_loopback_label(label) => {
                if label.is_empty() || !seen_loopbacks.insert(device_label_key(label)) {
                    continue;
                }
                catalog.system_audio.push(DeviceOption {
                    id: device.id.clone(),
                    label: label.to_owned(),
                });
            }
            DeviceKind::AudioInput => {
                if is_alsa_plumbing(label) {
                    continue;
                }
                let label = if label.is_empty() {
                    format!("Microphone {}", catalog.microphones.len() + 1)
                } else {
                    label.to_owned()
                };
                if !seen_mics.insert(device_label_key(&label)) {
                    continue;
                }
                catalog.microphones.push(DeviceOption {
                    id: device.id.clone(),
                    label,
                });
            }
        }
    }

    catalog
}

/// Does this input label name a monitor/loopback device rather than a real microphone?
///
/// Ported from `src/recorder/systemAudio.ts`; keep the patterns in sync with that list.
#[must_use]
pub fn is_loopback_label(label: &str) -> bool {
    let value = label.trim().to_ascii_lowercase();
    if value.is_empty() {
        return false;
    }
    const NEEDLES: [&str; 10] = [
        "monitor of",
        ".monitor",
        "monitor source",
        "loopback",
        "stereo mix",
        "what u hear",
        "blackhole",
        "soundflower",
        "cable output",
        "vb-audio",
    ];
    NEEDLES.iter().any(|needle| value.contains(needle))
        || value.starts_with("vb-cable")
        || value.starts_with("vb audio")
        || (value.contains("virtual")
            && (value.contains("source") || value.contains("sink") || value.contains("cable")))
}

/// Picks the loopback input that carries desktop audio.
///
/// The order is what makes system audio work without hunting through dropdowns:
///
/// 1. An explicit request (by id, then by label) when the user picked one.
/// 2. The monitor of `default_sink` when the platform knows the current output device, so
///    PipeWire/PulseAudio systems record the speakers the user is actually listening to.
/// 3. Any monitor/loopback input, preferring one whose label names a monitor.
/// 4. The first loopback the platform listed.
#[must_use]
pub fn preferred_system_audio(
    catalog: &DeviceCatalog,
    requested: Option<&str>,
    default_sink: Option<&str>,
) -> Option<DeviceOption> {
    let wanted = requested.map(str::trim).filter(|value| !value.is_empty());
    if let Some(wanted) = wanted
        && let Some(found) = catalog
            .system_audio
            .iter()
            .find(|device| device.id == wanted || device.label.eq_ignore_ascii_case(wanted))
    {
        return Some(found.clone());
    }

    if let Some(sink) = default_sink
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let sink = sink.to_ascii_lowercase();
        if let Some(found) = catalog.system_audio.iter().find(|device| {
            device.label.to_ascii_lowercase().contains(&sink)
                || device.id.to_ascii_lowercase().contains(&sink)
        }) {
            return Some(found.clone());
        }
    }

    catalog
        .system_audio
        .iter()
        .find(|device| {
            let label = device.label.to_ascii_lowercase();
            label.contains("monitor of") || label.contains(".monitor")
        })
        .or_else(|| catalog.system_audio.first())
        .cloned()
}

/// Preferred camera shape.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VideoDeviceRequest {
    pub device_id: Option<String>,
    pub width: u32,
    pub height: u32,
    pub frame_rate: u32,
    pub max_frame_rate: u32,
}

/// Preferred microphone shape.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AudioDeviceRequest {
    pub device_id: Option<String>,
    pub echo_cancellation: bool,
    pub noise_suppression: bool,
    pub auto_gain: bool,
    pub channels: u16,
}

/// Returns the preferred 1080p camera request.
#[must_use]
pub fn camera_request(device_id: Option<&str>) -> VideoDeviceRequest {
    VideoDeviceRequest {
        device_id: device_id.map(str::to_owned),
        width: 1920,
        height: 1080,
        frame_rate: 30,
        max_frame_rate: 60,
    }
}

/// Returns the preferred mono microphone request.
#[must_use]
pub fn microphone_request(device_id: Option<&str>) -> AudioDeviceRequest {
    AudioDeviceRequest {
        device_id: device_id.map(str::to_owned),
        echo_cancellation: true,
        noise_suppression: true,
        auto_gain: true,
        channels: 1,
    }
}

/// Lists cameras, microphones and loopback inputs on this machine.
///
/// Enumeration failures are not fatal: a machine without a camera simply returns no cameras, and
/// the recorder continues with the screen only.
#[must_use]
pub fn list_devices() -> DeviceCatalog {
    let mut infos = Vec::new();

    match nokhwa::query(nokhwa::utils::ApiBackend::Auto) {
        Ok(cameras) => {
            for camera in cameras {
                infos.push(DeviceInfo {
                    kind: DeviceKind::VideoInput,
                    id: camera.index().to_string(),
                    label: camera.human_name(),
                });
            }
        }
        Err(error) => {
            tracing::debug!(%error, "camera enumeration is unavailable");
        }
    }

    let host = cpal::default_host();
    match host.input_devices() {
        Ok(devices) => {
            for (index, device) in devices.enumerate() {
                let id = device
                    .id()
                    .map(|id| id.to_string())
                    .unwrap_or_else(|_| format!("input-{index}"));
                infos.push(DeviceInfo {
                    kind: DeviceKind::AudioInput,
                    id,
                    label: device.to_string(),
                });
            }
        }
        Err(error) => {
            tracing::debug!(%error, "microphone enumeration is unavailable");
        }
    }

    to_device_catalog(&infos)
}

/// Finds the cpal input device matching a stored id or label.
fn resolve_input_device(
    device_id: Option<&str>,
) -> Result<(cpal::Device, cpal::SupportedStreamConfig), CaptureError> {
    let host = cpal::default_host();
    let wants = device_id.map(str::trim).filter(|id| !id.is_empty());
    let mut fallback = None::<cpal::Device>;

    if let (Some(wanted), Ok(devices)) = (wants, host.input_devices()) {
        for (index, device) in devices.enumerate() {
            let id = device
                .id()
                .map(|id| id.to_string())
                .unwrap_or_else(|_| format!("input-{index}"));
            let matches_id = id == wanted;
            let matches_label = device.to_string() == wanted;
            if matches_id || matches_label {
                fallback = Some(device);
                break;
            }
        }
    }

    let device = match fallback {
        Some(device) => device,
        None => host.default_input_device().ok_or_else(|| CaptureError::Start {
            message: "no microphone is connected. Plug one in, or turn the microphone off and record the screen only.".to_owned(),
        })?,
    };
    let supported = device
        .default_input_config()
        .map_err(|error| CaptureError::Start {
            message: format!("the microphone format could not be queried: {error}"),
        })?;
    Ok((device, supported))
}

/// A microphone opened through cpal.
pub trait AudioCapture: Send {
    /// Starts delivering interleaved f32 frames to `sink`.
    fn start(&mut self, sink: AudioSink) -> Result<(), CaptureError>;

    /// Stops delivery and releases the device.
    fn stop(&mut self) -> Result<(), CaptureError>;
}

/// A cpal input stream running on its own thread.
///
/// The stream is built on the worker thread because some hosts (WASAPI) do not allow moving a
/// stream between threads; the session only keeps the control channel.
pub struct CpalMicCapture {
    device_id: Option<String>,
    control: Option<(mpsc::Sender<()>, std::thread::JoinHandle<()>)>,
}

impl CpalMicCapture {
    /// Creates an unopened microphone.
    #[must_use]
    pub fn new(device_id: Option<String>) -> Self {
        Self {
            device_id,
            control: None,
        }
    }
}

impl AudioCapture for CpalMicCapture {
    fn start(&mut self, sink: AudioSink) -> Result<(), CaptureError> {
        if self.control.is_some() {
            return Ok(());
        }
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        let (ready_tx, ready_rx) = mpsc::channel::<Result<(), CaptureError>>();
        let device_id = self.device_id.clone();
        let handle = std::thread::Builder::new()
            .name("ezdit-mic".to_owned())
            .spawn(move || {
                let (device, supported) = match resolve_input_device(device_id.as_deref()) {
                    Ok(device) => device,
                    Err(error) => {
                        let _ = ready_tx.send(Err(error));
                        return;
                    }
                };
                let sample_rate = supported.sample_rate();
                let channels = supported.channels().max(1);
                let format = supported.sample_format();
                let mut config: cpal::StreamConfig = supported.config();
                config.buffer_size = cpal::BufferSize::Default;

                let mut sink = sink;
                let on_error = |error: cpal::Error| {
                    tracing::error!(%error, "microphone input stream error");
                };
                let build = match format {
                    SampleFormat::F32 => stream::<f32>(
                        &device,
                        &config,
                        move |samples| emit(&mut sink, samples, sample_rate, channels),
                        on_error,
                    ),
                    SampleFormat::I16 => stream::<i16>(
                        &device,
                        &config,
                        move |samples| emit(&mut sink, samples, sample_rate, channels),
                        on_error,
                    ),
                    SampleFormat::U16 => stream::<u16>(
                        &device,
                        &config,
                        move |samples| emit(&mut sink, samples, sample_rate, channels),
                        on_error,
                    ),
                    other => Err(CaptureError::Start {
                        message: format!(
                            "the microphone uses an unsupported sample format ({other:?}); choose another input."
                        ),
                    }),
                };
                let stream = match build {
                    Ok(stream) => stream,
                    Err(error) => {
                        let _ = ready_tx.send(Err(error));
                        return;
                    }
                };
                if let Err(error) = stream.play() {
                    let _ = ready_tx.send(Err(CaptureError::Start {
                        message: format!("the microphone stream could not start: {error}"),
                    }));
                    return;
                }
                let _ = ready_tx.send(Ok(()));
                while stop_rx.recv_timeout(Duration::from_millis(100)).is_err() {}
                drop(stream);
            })
            .map_err(|error| CaptureError::Start {
                message: format!("the microphone worker could not start: {error}"),
            })?;

        match ready_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) => {
                self.control = Some((stop_tx, handle));
                Ok(())
            }
            Ok(Err(error)) => {
                let _ = handle.join();
                Err(error)
            }
            Err(_) => Err(CaptureError::Start {
                message: "the microphone did not start in time. Try another input.".to_owned(),
            }),
        }
    }

    fn stop(&mut self) -> Result<(), CaptureError> {
        if let Some((stop, handle)) = self.control.take() {
            let _ = stop.send(());
            let _ = handle.join();
        }
        Ok(())
    }
}

fn emit(sink: &mut AudioSink, interleaved: &[f32], sample_rate: u32, channels: u16) {
    sink(CapturedAudio {
        timestamp: 0.0,
        sample_rate,
        channels,
        samples: interleaved.to_vec(),
    });
}

fn stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mut on_samples: impl FnMut(&[f32]) + Send + 'static,
    on_error: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<cpal::Stream, CaptureError>
where
    T: SizedSample + FromSample<f32>,
    f32: FromSample<T>,
{
    let mut scratch = Vec::with_capacity(4096);
    let callback = move |data: &[T], _info: &cpal::InputCallbackInfo| {
        scratch.clear();
        scratch.extend(data.iter().map(|sample| sample.to_sample::<f32>()));
        on_samples(&scratch);
    };
    device
        .build_input_stream(*config, callback, on_error, None)
        .map_err(|error| CaptureError::Start {
            message: format!("the microphone could not be opened: {error}"),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(kind: DeviceKind, id: &str, label: &str) -> DeviceInfo {
        DeviceInfo {
            kind,
            id: id.to_owned(),
            label: label.to_owned(),
        }
    }

    #[test]
    fn catalog_deduplicates_and_falls_back_to_readable_labels() {
        let catalog = to_device_catalog(&[
            info(DeviceKind::VideoInput, "0", "FaceTime HD Camera"),
            info(DeviceKind::VideoInput, "0", "Duplicate"),
            info(DeviceKind::VideoInput, "1", "   "),
            info(DeviceKind::AudioInput, "in-0", ""),
            info(DeviceKind::AudioInput, "in-1", "Monitor of Built-in Audio"),
        ]);
        assert_eq!(catalog.cameras.len(), 2);
        assert_eq!(catalog.cameras[0].label, "FaceTime HD Camera");
        assert_eq!(catalog.cameras[1].label, "Camera 2");
        assert_eq!(catalog.microphones.len(), 1);
        assert_eq!(catalog.microphones[0].label, "Microphone 1");
        assert_eq!(catalog.system_audio.len(), 1);
    }

    #[test]
    fn loopback_labels_cover_every_reference_pattern() {
        for label in [
            "Monitor of Built-in Audio",
            "alsa_output.pci.monitor",
            "Monitor source of card",
            "Loopback capture",
            "Stereo Mix (Realtek)",
            "What U Hear",
            "BlackHole 2ch",
            "Soundflower (2ch)",
            "VB-Cable Output",
            "Virtual Sink",
            "CABLE Output (VB-Audio Virtual Cable)",
        ] {
            assert!(is_loopback_label(label), "{label} should be a loopback");
        }
        for label in ["Built-in Microphone", "USB Audio", "AirPods Pro", ""] {
            assert!(!is_loopback_label(label), "{label} should be a microphone");
        }
    }

    fn audio(id: &str, label: &str) -> DeviceInfo {
        info(DeviceKind::AudioInput, id, label)
    }

    #[test]
    fn system_audio_auto_selects_the_default_sink_monitor() {
        let catalog = to_device_catalog(&[
            audio("mic-0", "Built-in Microphone"),
            audio("mon-hdmi", "Monitor of HDMI Output"),
            audio("mon-speakers", "Monitor of Built-in Speakers"),
        ]);
        assert_eq!(
            preferred_system_audio(&catalog, None, Some("Built-in Speakers"))
                .as_ref()
                .map(|device| device.id.as_str()),
            Some("mon-speakers"),
            "the default sink's monitor wins"
        );
        assert_eq!(
            preferred_system_audio(&catalog, None, None)
                .as_ref()
                .map(|device| device.id.as_str()),
            Some("mon-hdmi"),
            "without a sink hint any monitor is better than none"
        );
    }

    #[test]
    fn system_audio_honours_an_explicit_choice() {
        let catalog = to_device_catalog(&[
            audio("mon-speakers", "Monitor of Built-in Speakers"),
            audio("mon-hdmi", "Monitor of HDMI Output"),
        ]);
        assert_eq!(
            preferred_system_audio(&catalog, Some("mon-hdmi"), Some("Built-in Speakers"))
                .as_ref()
                .map(|device| device.id.as_str()),
            Some("mon-hdmi"),
            "an explicit id beats the default sink"
        );
        assert_eq!(
            preferred_system_audio(&catalog, Some("Monitor of HDMI Output"), None)
                .as_ref()
                .map(|device| device.id.as_str()),
            Some("mon-hdmi"),
            "labels survive a catalog where ids changed"
        );
        assert!(
            preferred_system_audio(&catalog, Some("missing"), None).is_some(),
            "a stale request falls back to a usable monitor"
        );
    }

    #[test]
    fn system_audio_is_none_when_the_machine_has_no_loopback() {
        let catalog = to_device_catalog(&[audio("mic-0", "Built-in Microphone")]);
        assert!(preferred_system_audio(&catalog, None, Some("Speakers")).is_none());
    }

    #[test]
    fn device_requests_use_sane_defaults() {
        let camera = camera_request(None);
        assert_eq!((camera.width, camera.height), (1920, 1080));
        assert_eq!(camera.frame_rate, 30);
        assert_eq!(camera.max_frame_rate, 60);
        let mic = microphone_request(Some("input-2"));
        assert_eq!(mic.device_id.as_deref(), Some("input-2"));
        assert_eq!(mic.channels, 1);
        assert!(mic.echo_cancellation && mic.noise_suppression && mic.auto_gain);
    }

    #[test]
    fn alsa_plumbing_is_hidden_but_real_inputs_survive() {
        for label in [
            "null",
            "default",
            "sysdefault:CARD=PCH",
            "front:CARD=PCH,DEV=0",
            "surround21:CARD=PCH",
            "dmix:CARD=PCH,DEV=0",
            "dsnoop:CARD=PCH,DEV=0",
            "iec958:CARD=PCH,DEV=0",
            "hdmi:CARD=NVidia,DEV=0",
            "lavrate",
            "samplerate",
            "speexrate:CARD=PCH",
            "upmix",
            "vdownmix",
            "usbstream:CARD=Webcam",
            "oss",
            "jack",
            "  DEFAULT  ",
        ] {
            assert!(is_alsa_plumbing(label), "{label} should be hidden");
        }
        for label in [
            "Built-in Microphone",
            "USB Audio",
            "AirPods Pro",
            "Default Microphone",
            "USB Mic (hw:1,0)",
            "",
        ] {
            assert!(!is_alsa_plumbing(label), "{label} should stay pickable");
        }
    }

    #[test]
    fn labels_are_normalised_for_deduplication() {
        assert_eq!(device_label_key("  USB Mic  "), "usb mic");
        assert_eq!(device_label_key("USB Mic (hw:1,0)"), "usb mic");
        assert_eq!(device_label_key("USB MIC [hw:1,0]"), "usb mic");
        assert_ne!(device_label_key("USB Mic"), device_label_key("Studio Mic"));
    }

    #[test]
    fn catalog_hides_plumbing_and_deduplicates_identical_labels() {
        let catalog = to_device_catalog(&[
            info(DeviceKind::AudioInput, "pcm-0", "null"),
            info(DeviceKind::AudioInput, "pcm-1", "default"),
            info(DeviceKind::AudioInput, "pcm-2", "sysdefault:CARD=PCH"),
            info(DeviceKind::AudioInput, "pcm-3", "dmix:CARD=PCH,DEV=0"),
            info(DeviceKind::AudioInput, "mic-0", "Studio Mic"),
            info(DeviceKind::AudioInput, "mic-1", "STUDIO MIC (hw:1,0)"),
            info(DeviceKind::AudioInput, "mic-2", "Built-in Microphone"),
            info(
                DeviceKind::AudioInput,
                "loop-0",
                "Monitor of Built-in Audio",
            ),
            info(DeviceKind::VideoInput, "cam-0", "FaceTime HD Camera"),
            info(
                DeviceKind::VideoInput,
                "cam-1",
                "Facetime HD Camera (hw:0,0)",
            ),
            info(DeviceKind::VideoInput, "cam-2", "Logitech C920"),
        ]);
        assert_eq!(catalog.microphones.len(), 2);
        assert_eq!(catalog.microphones[0].id, "mic-0");
        assert_eq!(catalog.microphones[0].label, "Studio Mic");
        assert_eq!(catalog.microphones[1].label, "Built-in Microphone");
        assert_eq!(catalog.system_audio.len(), 1);
        assert_eq!(catalog.cameras.len(), 2);
        assert_eq!(catalog.cameras[0].label, "FaceTime HD Camera");
        assert_eq!(catalog.cameras[1].label, "Logitech C920");
    }
}
