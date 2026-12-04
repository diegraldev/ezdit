//! WASAPI shared-mode loopback and microphone capture.
//!
//! Two endpoints are opened on one worker thread:
//!
//! - the default **render** endpoint with `AUDCLNT_STREAMFLAGS_LOOPBACK`, which
//!   is how Windows exposes system audio;
//! - the default **capture** endpoint for the microphone.
//!
//! Both hand back the endpoint's mix format and a QPC timestamp per packet, so
//! blocks can be placed on one timeline later (see [`crate::mixdown`]). The
//! thread only copies and sends; mixing and encoding happen off the audio path.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::thread::JoinHandle;

use windows::Win32::Media::Audio::{
    AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, EDataFlow,
    ERole, IAudioCaptureClient, IAudioClient, IMMDevice, IMMDeviceEnumerator, WAVEFORMATEX,
    WAVEFORMATEXTENSIBLE,
};
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree,
};
use windows::core::{GUID, IUnknown};

use crate::Result;
use crate::SpikeError;
use crate::mixdown::AudioBlock;
use crate::pcm::{PcmFormat, SampleFormat};

/// CLSID_MMDeviceEnumerator, the entry point for audio endpoints.
const CLSID_MM_DEVICE_ENUMERATOR: GUID = GUID::from_u128(0xbcde_0395_e52f_467c_8e3d_c457_9291_692e);

// Values from mmreg.h / audioclient.h; the `windows` crate keeps only the
// enum helpers for these, not the member constants.
const E_RENDER: EDataFlow = EDataFlow(0);
const E_CAPTURE: EDataFlow = EDataFlow(1);
const E_CONSOLE: ERole = ERole(0);
const WAVE_FORMAT_IEEE_FLOAT: u16 = 0x0003;
const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;
const KSDATAFORMAT_SUBTYPE_PCM: GUID = GUID::from_u128(0x0000_0001_0000_0010_8000_00aa_0038_9b71);
const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT: GUID =
    GUID::from_u128(0x0000_0003_0000_0010_8000_00aa_0038_9b71);

/// A running capture session. Dropping it stops both endpoints.
pub struct AudioCapture {
    blocks: Receiver<AudioBlock>,
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl AudioCapture {
    /// Start capturing system audio and the microphone.
    ///
    /// Device failures are logged and skipped, so a machine without a
    /// microphone still records loopback. Only a thread-spawn failure is fatal.
    pub fn start(with_loopback: bool, with_microphone: bool) -> Result<Self> {
        let (sender, blocks) = channel();
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop);
        let thread = std::thread::Builder::new()
            .name("s2w-wasapi".into())
            .spawn(move || capture_thread(sender, thread_stop, with_loopback, with_microphone))
            .map_err(|error| SpikeError::io("start", "WASAPI thread", error))?;
        Ok(Self {
            blocks,
            stop,
            thread: Some(thread),
        })
    }

    /// Take everything captured since the last call (non-blocking).
    pub fn drain(&self) -> Vec<AudioBlock> {
        self.blocks.try_iter().collect()
    }

    /// Stop both endpoints, wait for the worker and return the remaining blocks.
    pub fn stop(mut self) -> Vec<AudioBlock> {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        self.drain()
    }
}

struct Endpoint {
    name: &'static str,
    client: IAudioClient,
    capture: IAudioCaptureClient,
    format: PcmFormat,
    silent_blocks: u64,
}

fn capture_thread(
    sender: Sender<AudioBlock>,
    stop: Arc<AtomicBool>,
    with_loopback: bool,
    with_microphone: bool,
) {
    if let Err(error) = ensure_com() {
        tracing::error!("WASAPI COM initialisation failed: {error}");
        return;
    }
    let enumerator: IMMDeviceEnumerator = match unsafe {
        CoCreateInstance(&CLSID_MM_DEVICE_ENUMERATOR, None::<&IUnknown>, CLSCTX_ALL)
    } {
        Ok(enumerator) => enumerator,
        Err(error) => {
            tracing::error!("Cannot open the audio device enumerator: {error}");
            return;
        }
    };

    let mut endpoints = Vec::new();
    if with_loopback {
        match open_endpoint(
            &enumerator,
            E_RENDER,
            AUDCLNT_STREAMFLAGS_LOOPBACK,
            "loopback",
        ) {
            Ok(endpoint) => endpoints.push(endpoint),
            Err(error) => tracing::warn!("System audio unavailable: {error}"),
        }
    }
    if with_microphone {
        match open_endpoint(&enumerator, E_CAPTURE, 0, "microphone") {
            Ok(endpoint) => endpoints.push(endpoint),
            Err(error) => tracing::warn!("Microphone unavailable: {error}"),
        }
    }
    if endpoints.is_empty() {
        tracing::error!("No audio endpoint could be opened; the recording will be silent.");
        return;
    }

    for endpoint in &endpoints {
        if let Err(error) = unsafe { endpoint.client.Start() } {
            tracing::warn!("{} capture did not start: {error}", endpoint.name);
        }
    }

    while !stop.load(Ordering::Relaxed) {
        for endpoint in &mut endpoints {
            if let Err(error) = pump(endpoint, &sender) {
                tracing::debug!("{} packet skipped: {error}", endpoint.name);
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(4));
    }

    for endpoint in &endpoints {
        // SAFETY: the client is still alive; stopping twice is harmless.
        let _ = unsafe { endpoint.client.Stop() };
        tracing::info!(
            "{}: {} Hz, {} ch, {}, {} silent packets",
            endpoint.name,
            endpoint.format.rate,
            endpoint.format.channels,
            endpoint.format.format.name(),
            endpoint.silent_blocks
        );
    }
}

fn ensure_com() -> Result<()> {
    // SAFETY: no pointers are passed; S_FALSE and RPC_E_CHANGED_MODE are both
    // acceptable here because another part of the process may own the apartment.
    let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    if hr.is_ok() || hr == windows::Win32::Foundation::RPC_E_CHANGED_MODE {
        Ok(())
    } else {
        Err(SpikeError::Unavailable(format!(
            "COM could not be initialised on the audio thread ({hr:?})."
        )))
    }
}

fn open_endpoint(
    enumerator: &IMMDeviceEnumerator,
    flow: EDataFlow,
    extra_flags: u32,
    name: &'static str,
) -> Result<Endpoint> {
    // SAFETY: the enumerator is live and the flow/role values are valid.
    let device: IMMDevice = unsafe { enumerator.GetDefaultAudioEndpoint(flow, E_CONSOLE) }
        .map_err(|error| SpikeError::win("IMMDeviceEnumerator::GetDefaultAudioEndpoint", error))?;
    // SAFETY: `device` is live and `IAudioClient` is a supported activation.
    let client: IAudioClient = unsafe { device.Activate(CLSCTX_ALL, None) }
        .map_err(|error| SpikeError::win("IMMDevice::Activate(IAudioClient)", error))?;
    // SAFETY: returns a CoTaskMem allocation owned by us.
    let raw = unsafe { client.GetMixFormat() }
        .map_err(|error| SpikeError::win("IAudioClient::GetMixFormat", error))?;
    // SAFETY: `raw` is a readable WAVEFORMATEX (or WAVEFORMATEXTENSIBLE) for as
    // long as we hold it; read_unaligned is required for the packed struct.
    let format = unsafe { describe_format(raw) };
    let format = match format {
        Some(format) => format,
        None => {
            // SAFETY: `raw` came from GetMixFormat and is freed exactly once.
            unsafe { CoTaskMemFree(Some(raw.cast())) };
            return Err(SpikeError::Unavailable(format!(
                "The {name} device uses a sample format this spike cannot decode."
            )));
        }
    };
    // 200 ms shared-mode buffer; loopback needs a buffer to accumulate into.
    let buffer_duration = 2_000_000_i64;
    // SAFETY: `raw` is the mix format for this client and stays alive until
    // after the call; 0 periodicity means "device default".
    let init = unsafe {
        client.Initialize(
            AUDCLNT_SHAREMODE_SHARED,
            extra_flags,
            buffer_duration,
            0,
            raw,
            None,
        )
    };
    // SAFETY: `raw` came from GetMixFormat and is freed exactly once, after
    // Initialize has copied what it needs.
    unsafe { CoTaskMemFree(Some(raw.cast())) };
    init.map_err(|error| SpikeError::win("IAudioClient::Initialize", error))?;
    // SAFETY: the client was just initialised for capture semantics.
    let capture: IAudioCaptureClient = unsafe { client.GetService() }
        .map_err(|error| SpikeError::win("IAudioClient::GetService(IAudioCaptureClient)", error))?;
    Ok(Endpoint {
        name,
        client,
        capture,
        format,
        silent_blocks: 0,
    })
}

unsafe fn describe_format(raw: *mut WAVEFORMATEX) -> Option<PcmFormat> {
    // SAFETY: the caller guarantees `raw` points at a live mix format.
    let base = unsafe { raw.read_unaligned() };
    let channels = base.nChannels;
    let rate = base.nSamplesPerSec;
    if channels == 0 || rate == 0 {
        return None;
    }
    let bits = base.wBitsPerSample;
    let sample_format = if base.wFormatTag == WAVE_FORMAT_EXTENSIBLE && base.cbSize >= 22 {
        // SAFETY: an extensible mix format always carries the full struct.
        let extensible = unsafe { (raw.cast::<WAVEFORMATEXTENSIBLE>()).read_unaligned() };
        // SAFETY: the packed struct may be misaligned, so the GUID is copied out.
        let sub_format: GUID = unsafe { std::ptr::addr_of!(extensible.SubFormat).read_unaligned() };
        if sub_format == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT {
            SampleFormat::F32
        } else if sub_format == KSDATAFORMAT_SUBTYPE_PCM {
            pcm_format_for_bits(bits)?
        } else {
            return None;
        }
    } else {
        match base.wFormatTag {
            WAVE_FORMAT_IEEE_FLOAT => SampleFormat::F32,
            _ => pcm_format_for_bits(bits)?,
        }
    };
    Some(PcmFormat {
        rate,
        channels,
        format: sample_format,
    })
}

fn pcm_format_for_bits(bits: u16) -> Option<SampleFormat> {
    match bits {
        8 => Some(SampleFormat::U8),
        16 => Some(SampleFormat::I16),
        24 => Some(SampleFormat::I24),
        32 => Some(SampleFormat::I32),
        _ => None,
    }
}

fn pump(endpoint: &mut Endpoint, sender: &Sender<AudioBlock>) -> Result<()> {
    loop {
        // SAFETY: the capture client is live for the whole session.
        let available = unsafe { endpoint.capture.GetNextPacketSize() }
            .map_err(|error| SpikeError::win("IAudioCaptureClient::GetNextPacketSize", error))?;
        if available == 0 {
            return Ok(());
        }
        let mut data: *mut u8 = std::ptr::null_mut();
        let mut frames = 0_u32;
        let mut flags = 0_u32;
        let mut qpc = 0_u64;
        // SAFETY: all out-parameters are valid stack slots.
        unsafe {
            endpoint
                .capture
                .GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut qpc))
        }
        .map_err(|error| SpikeError::win("IAudioCaptureClient::GetBuffer", error))?;

        let frame_count = frames as usize;
        let mut samples = Vec::with_capacity(frame_count * 2);
        if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 || data.is_null() {
            endpoint.silent_blocks += 1;
            samples.resize(frame_count * 2, 0.0);
        } else {
            let byte_len = frame_count * endpoint.format.block_align();
            // SAFETY: GetBuffer guarantees `data` is readable for
            // `frames * block_align` bytes until ReleaseBuffer.
            let bytes = unsafe { std::slice::from_raw_parts(data, byte_len) };
            endpoint.format.to_stereo(bytes, &mut samples);
        }
        // SAFETY: the buffer is released exactly once after copying.
        unsafe { endpoint.capture.ReleaseBuffer(frames) }
            .map_err(|error| SpikeError::win("IAudioCaptureClient::ReleaseBuffer", error))?;

        let block = AudioBlock {
            pts_secs: qpc as f64 / 10_000_000.0,
            rate: endpoint.format.rate,
            samples,
        };
        if sender.send(block).is_err() {
            return Ok(());
        }
    }
}

impl std::fmt::Debug for AudioCapture {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AudioCapture").finish_non_exhaustive()
    }
}
