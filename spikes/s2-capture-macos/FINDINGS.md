S2-M findings (ScreenCaptureKit, macOS)

- SCK is the right core: one stream carries Screen + Audio (+ Microphone), all time-stamped on the host clock, so drift is measured, not guessed.
- Own-window exclusion is `SCContentFilter.initWithDisplay:excludingWindows:` filtered by owning-application pid; no entitlement/com.apple.security.screen-capture exists, TCC + NSScreenCaptureUsageDescription is the only path.
- Fragmented MP4 is `AVAssetWriter.movieFragmentInterval` (1 s) + AVFileTypeMPEG4; SIGKILL leaves the complete moof/mdat prefix playable, verified by our box scanner.
- System audio needs macOS 13+; SCK microphone capture needs macOS 15 (older: AVCaptureAudioDataOutput). Hardware H.264/AAC is the AVAssetWriter default; no extra encoder selection needed.
- Use `420v` SCK pixel format and feed sample buffers straight to the writer; production should switch to a pixel-buffer adaptor + reused pool and real back-pressure.
- `scap` 0.0.8 (last release 2024-12) wraps an old SCK, exposes no audio/system-audio track, no mic, no timestamped A/V output and no muxer: rejected. It would also drag its own pipewire/windows-capture deps into our tree.
- `nokhwa` 0.10.11 is webcam-only (AVFoundation on macOS), no screen/audio; keep as a T2.5M webcam candidate, not for S2.
- Verdict: build `ezdit-capture` on objc2-screen-capture-kit + objc2-av-foundation directly; borrow this spike's writer/measurement split. Runtime numbers still need one 30 s run on a Mac.
