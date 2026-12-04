//! Optional FFmpeg encoder and fragmented-MP4 muxer for the spike.
//!
//! Only built with `--features ffmpeg`. The pipeline is deliberately small:
//! BGRA frames from WGC are converted to the encoder's pixel format with
//! `swscale`, encoded by the first working hardware H.264 encoder (NVENC, QSV,
//! AMF, Media Foundation) and muxed with `frag_keyframe+empty_moov`, so the
//! file stays decodable up to the last complete fragment if the process dies.
//! Audio is a single stereo AAC track fed from the mixdown buffer.

use std::path::Path;

use ffmpeg::format::Pixel;
use ffmpeg::format::sample::{Sample, Type as SampleType};
use ffmpeg::software::scaling::{Context as Scaler, Flags as ScaleFlags};
use ffmpeg::{ChannelLayout, Dictionary, Rational, codec, encoder, format, frame, picture};
use ffmpeg_next as ffmpeg;

use crate::Result;
use crate::SpikeError;
use crate::frame::Frame;

/// Audio sample rate of the muxed track.
pub const AUDIO_RATE: u32 = 48_000;
/// Audio bitrate of the muxed track.
const AUDIO_BITRATE: usize = 192_000;
/// Video timestamps are microseconds relative to the start of the recording.
const VIDEO_TIME_BASE: Rational = Rational(1, 1_000_000);
/// Fragment every two seconds so a kill loses at most two seconds.
const FRAGMENT_SECONDS: u32 = 2;

/// A finished recording's headline numbers.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct EncodeStats {
    /// Encoded video frames.
    pub video_frames: u64,
    /// Frames WGC delivered but the pacer skipped.
    pub skipped_frames: u64,
    /// Encoded packets written.
    pub packets: u64,
    /// Name of the encoder that opened.
    pub encoder: &'static str,
    /// Wall time spent encoding, in seconds.
    pub encode_secs: f64,
}

/// Encoder plus muxer for one recording.
pub struct Recorder {
    output: format::context::Output,
    video: VideoStream,
    audio: Option<AudioStream>,
    stream_time_bases: Vec<Rational>,
    stats: EncodeStats,
    started: std::time::Instant,
}

struct VideoStream {
    encoder: encoder::Video,
    scaler: Scaler,
    source: frame::Video,
    converted: frame::Video,
    stream: usize,
    time_base: Rational,
}

struct AudioStream {
    encoder: encoder::Audio,
    stream: usize,
    time_base: Rational,
    rate: u32,
    frame_size: usize,
}

impl Recorder {
    /// Create the output file and open the best available encoders.
    pub fn create(
        path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        preferred_encoder: Option<&str>,
    ) -> Result<Self> {
        ffmpeg::init().map_err(|error| SpikeError::Ffmpeg {
            context: "initialising FFmpeg",
            source: error,
        })?;
        let mut options = Dictionary::new();
        options.set("movflags", "frag_keyframe+empty_moov+default_base_moof");
        options.set("flush_packets", "1");
        let mut output =
            format::output_with(path, options).map_err(|error| SpikeError::Ffmpeg {
                context: "opening the MP4 output",
                source: error,
            })?;

        let (video, encoder_name) = open_video(&mut output, width, height, fps, preferred_encoder)?;
        let audio = match open_audio(&mut output) {
            Ok(audio) => Some(audio),
            Err(error) => {
                tracing::warn!("Audio track disabled: {error}");
                None
            }
        };

        output.write_header().map_err(|error| SpikeError::Ffmpeg {
            context: "writing the MP4 header",
            source: error,
        })?;
        let mut stream_time_bases = Vec::new();
        for stream in output.streams() {
            stream_time_bases.push(stream.time_base());
        }

        Ok(Self {
            output,
            video,
            audio,
            stream_time_bases,
            stats: EncodeStats {
                encoder: encoder_name,
                ..Default::default()
            },
            started: std::time::Instant::now(),
        })
    }

    /// Encode one captured frame; `pts_secs` is relative to the recording start.
    pub fn push_video(&mut self, captured: &Frame, pts_secs: f64) -> Result<()> {
        if captured.bgra.len()
            < (self.video.source.width() * self.video.source.height() * 4) as usize
        {
            return Err(SpikeError::Unavailable(
                "The captured frame is smaller than the stream size.".to_owned(),
            ));
        }
        let width = self.video.source.width() as usize;
        let height = self.video.source.height() as usize;
        let tight = width * 4;
        let stride = self.video.source.stride(0);
        {
            let destination = self.video.source.data_mut(0);
            for row in 0..height {
                let from = row * tight;
                let to = row * stride;
                destination[to..to + tight].copy_from_slice(&captured.bgra[from..from + tight]);
            }
        }
        let pts = (pts_secs.max(0.0) * 1_000_000.0).round() as i64;
        self.video.source.set_pts(Some(pts));
        self.video
            .scaler
            .run(&self.video.source, &mut self.video.converted)
            .map_err(|error| SpikeError::Ffmpeg {
                context: "converting a frame to YUV",
                source: error,
            })?;
        self.video.converted.set_pts(Some(pts));
        self.video.converted.set_kind(picture::Type::None);
        self.video
            .encoder
            .send_frame(&self.video.converted)
            .map_err(|error| SpikeError::Ffmpeg {
                context: "sending a frame to the encoder",
                source: error,
            })?;
        self.stats.video_frames += 1;
        self.drain_video()
    }

    /// Record that the pacer skipped a frame.
    pub fn note_skipped_frame(&mut self) {
        self.stats.skipped_frames += 1;
    }

    /// Encode the mixed stereo track (interleaved samples starting at t=0).
    pub fn push_audio(&mut self, samples: &[f32]) -> Result<()> {
        let Some(audio) = self.audio.as_mut() else {
            return Ok(());
        };
        let frames = samples.len() / 2;
        let mut cursor = 0;
        while cursor < frames {
            let wanted = audio.frame_size.max(1);
            let count = wanted.min(frames - cursor);
            let mut audio_frame = frame::Audio::new(
                Sample::F32(SampleType::Planar),
                wanted,
                ChannelLayout::STEREO,
            );
            audio_frame.set_rate(audio.rate);
            audio_frame.set_pts(Some(cursor as i64));
            for index in 0..wanted {
                let source = cursor + index;
                let (l, r) = if index < count {
                    (samples[source * 2], samples[source * 2 + 1])
                } else {
                    (0.0, 0.0)
                };
                audio_frame.plane_mut::<f32>(0)[index] = l;
                audio_frame.plane_mut::<f32>(1)[index] = r;
            }
            audio
                .encoder
                .send_frame(&audio_frame)
                .map_err(|error| SpikeError::Ffmpeg {
                    context: "sending audio to the encoder",
                    source: error,
                })?;
            cursor += count;
        }
        self.drain_audio()
    }

    /// Flush both encoders, write the trailer and return the run's numbers.
    pub fn finish(mut self) -> Result<EncodeStats> {
        if let Some(audio) = self.audio.as_mut() {
            audio
                .encoder
                .send_eof()
                .map_err(|error| SpikeError::Ffmpeg {
                    context: "flushing the audio encoder",
                    source: error,
                })?;
            self.drain_audio()?;
        }
        self.video
            .encoder
            .send_eof()
            .map_err(|error| SpikeError::Ffmpeg {
                context: "flushing the video encoder",
                source: error,
            })?;
        self.drain_video()?;
        self.output
            .write_trailer()
            .map_err(|error| SpikeError::Ffmpeg {
                context: "writing the MP4 trailer",
                source: error,
            })?;
        self.stats.encode_secs = self.started.elapsed().as_secs_f64();
        Ok(self.stats)
    }

    fn drain_video(&mut self) -> Result<()> {
        let mut packet = ffmpeg::Packet::empty();
        loop {
            match self.video.encoder.receive_packet(&mut packet) {
                Ok(()) => {
                    packet.set_stream(self.video.stream);
                    packet.rescale_ts(
                        self.video.time_base,
                        self.stream_time_bases[self.video.stream],
                    );
                    packet
                        .write_interleaved(&mut self.output)
                        .map_err(|error| SpikeError::Ffmpeg {
                            context: "writing a video packet",
                            source: error,
                        })?;
                    self.stats.packets += 1;
                }
                Err(ffmpeg::Error::Eof) => return Ok(()),
                Err(ffmpeg::Error::Other { errno }) if errno == ffmpeg::error::EAGAIN => {
                    return Ok(());
                }
                Err(error) => {
                    return Err(SpikeError::Ffmpeg {
                        context: "receiving an encoded video packet",
                        source: error,
                    });
                }
            }
        }
    }

    fn drain_audio(&mut self) -> Result<()> {
        let Some(audio) = self.audio.as_mut() else {
            return Ok(());
        };
        let mut packet = ffmpeg::Packet::empty();
        loop {
            match audio.encoder.receive_packet(&mut packet) {
                Ok(()) => {
                    packet.set_stream(audio.stream);
                    packet.rescale_ts(audio.time_base, self.stream_time_bases[audio.stream]);
                    packet
                        .write_interleaved(&mut self.output)
                        .map_err(|error| SpikeError::Ffmpeg {
                            context: "writing an audio packet",
                            source: error,
                        })?;
                    self.stats.packets += 1;
                }
                Err(ffmpeg::Error::Eof) => return Ok(()),
                Err(ffmpeg::Error::Other { errno }) if errno == ffmpeg::error::EAGAIN => {
                    return Ok(());
                }
                Err(error) => {
                    return Err(SpikeError::Ffmpeg {
                        context: "receiving an encoded audio packet",
                        source: error,
                    });
                }
            }
        }
    }
}

fn open_video(
    output: &mut format::context::Output,
    width: u32,
    height: u32,
    fps: u32,
    preferred: Option<&str>,
) -> Result<(VideoStream, &'static str)> {
    let mut candidates: Vec<(String, Pixel)> = Vec::new();
    if let Some(name) = preferred {
        candidates.push((name.to_owned(), Pixel::YUV420P));
    }
    for (name, pixel) in [
        ("h264_nvenc", Pixel::YUV420P),
        ("h264_qsv", Pixel::NV12),
        ("h264_amf", Pixel::YUV420P),
        ("h264_mf", Pixel::NV12),
        (("libx264"), Pixel::YUV420P),
    ] {
        if !candidates.iter().any(|(existing, _)| existing == name) {
            candidates.push((name.to_owned(), pixel));
        }
    }

    let mut failures = Vec::new();
    for (name, pixel) in candidates {
        match try_open_video(output, width, height, fps, &name, pixel) {
            Ok(stream) => {
                tracing::info!("Video encoder: {name} ({pixel:?})");
                return Ok((stream, encoder_name_static(&name)));
            }
            Err(error) => failures.push(format!("{name}: {error}")),
        }
    }
    Err(SpikeError::Unavailable(format!(
        "No H.264 encoder could be opened ({}).",
        failures.join("; ")
    )))
}

/// Map the encoder name to a `'static` label for the stats struct.
fn encoder_name_static(name: &str) -> &'static str {
    match name {
        "h264_nvenc" => "h264_nvenc",
        "h264_qsv" => "h264_qsv",
        "h264_amf" => "h264_amf",
        "h264_mf" => "h264_mf",
        "libx264" => "libx264",
        _ => "custom",
    }
}

fn try_open_video(
    output: &mut format::context::Output,
    width: u32,
    height: u32,
    fps: u32,
    name: &str,
    pixel: Pixel,
) -> Result<VideoStream> {
    let codec = encoder::find_by_name(name).ok_or_else(|| {
        SpikeError::Unavailable(format!("FFmpeg build has no encoder named {name}."))
    })?;
    let mut context = codec::context::Context::new_with_codec(codec)
        .encoder()
        .video()
        .map_err(|error| SpikeError::Ffmpeg {
            context: "creating the video encoder context",
            source: error,
        })?;
    context.set_width(width);
    context.set_height(height);
    context.set_format(pixel);
    context.set_frame_rate(Some(Rational::new(fps.max(1) as i32, 1)));
    context.set_time_base(VIDEO_TIME_BASE);
    context.set_gop(fps.max(1) * FRAGMENT_SECONDS);
    context.set_max_b_frames(0);

    let mut options = Dictionary::new();
    options.set("preset", "veryfast");
    options.set("tune", "zerolatency");
    options.set("bitrate", "12000k");
    context.set_bit_rate(12_000_000);
    let opened = context
        .open_with(options)
        .map_err(|error| SpikeError::Ffmpeg {
            context: "opening the video encoder",
            source: error,
        })?;
    let time_base = opened.time_base();
    {
        let mut stream = output
            .add_stream(codec)
            .map_err(|error| SpikeError::Ffmpeg {
                context: "adding the video stream",
                source: error,
            })?;
        stream.set_parameters(&opened);
    }
    let scaler = Scaler::get(
        Pixel::BGRA,
        width,
        height,
        pixel,
        width,
        height,
        ScaleFlags::BILINEAR,
    )
    .map_err(|error| SpikeError::Ffmpeg {
        context: "creating the BGRA-to-YUV scaler",
        source: error,
    })?;
    let index = output.nb_streams() as usize - 1;
    Ok(VideoStream {
        encoder: opened,
        scaler,
        source: frame::Video::new(Pixel::BGRA, width, height),
        converted: frame::Video::new(pixel, width, height),
        stream: index,
        time_base,
    })
}

fn open_audio(output: &mut format::context::Output) -> Result<AudioStream> {
    let codec = encoder::find(codec::Id::AAC)
        .ok_or_else(|| SpikeError::Unavailable("FFmpeg build has no AAC encoder.".to_owned()))?;
    let mut context = codec::context::Context::new_with_codec(codec)
        .encoder()
        .audio()
        .map_err(|error| SpikeError::Ffmpeg {
            context: "creating the audio encoder context",
            source: error,
        })?;
    context.set_rate(AUDIO_RATE as i32);
    context.set_channel_layout(ChannelLayout::STEREO);
    context.set_format(Sample::F32(SampleType::Planar));
    context.set_bit_rate(AUDIO_BITRATE);
    context.set_time_base(Rational(1, AUDIO_RATE as i32));
    let opened = context.open_as(codec).map_err(|error| SpikeError::Ffmpeg {
        context: "opening the AAC encoder",
        source: error,
    })?;
    let time_base = opened.time_base();
    let frame_size = opened.frame_size().max(1024);
    let stream_index = {
        let mut stream = output
            .add_stream(codec)
            .map_err(|error| SpikeError::Ffmpeg {
                context: "adding the audio stream",
                source: error,
            })?;
        stream.set_parameters(&opened);
        output.nb_streams() as usize - 1
    };
    Ok(AudioStream {
        encoder: opened,
        stream: stream_index,
        time_base,
        rate: AUDIO_RATE,
        frame_size: frame_size as usize,
    })
}
