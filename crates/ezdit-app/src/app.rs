//! The application: state, view, transport wiring and shell overlays.
//!
//! State is plain data. [`view`] is a pure function of it; handlers mutate state and Rune
//! recommits, retargeting springs. The transport lives in `ezdit-core` and the document in
//! `ezdit-model`'s [`Store`], exactly as the rest of the workspace expects.

use ezdit_core::Transport;
use ezdit_model::{
    AssetId, AssetMetadata, Clip, ClipId, ClipKind, MediaKind, Project, ProjectAsset, ProjectId,
    Store, Track, TrackId, TrackKind, Transform,
};
use rune::edit::TextEdit;
use rune::native_surface::{ByteFrame, ColorInfo, Format};
use rune::tok::TextStyle;
use rune::{AppSpec, Cx, El, KeyEvent, NativeSurface, Phase, Tx, Waker, col, row, text};
#[cfg(test)]
use std::time::Instant;

use crate::command_palette::{self, Command, Palette};
use crate::icons;
use crate::shortcuts::{self, Action};
use crate::theme::{metrics, palette};
use crate::toasts::Toasts;
use crate::ui::{self, Size, Variant};
use crate::{fonts, shell};

/// Which panels are collapsed to rails.
#[derive(Clone, Copy, Debug, Default)]
pub struct Collapse {
    /// Left media panel.
    pub media: bool,
    /// Right inspector.
    pub inspector: bool,
    /// Bottom timeline.
    pub timeline: bool,
}

/// Inspector and export settings owned by the shell until real editors land.
#[derive(Clone, Debug)]
pub struct Settings {
    /// The inspector's Advanced group is open.
    pub advanced: bool,
    /// Safe-margin guides over the preview.
    pub safe_margins: bool,
    /// Motion blur on export.
    pub motion_blur: bool,
    /// Selected export container, indexing [`EXPORT_FORMATS`].
    pub export_format: usize,
    /// Export quality, 0–100.
    pub quality: f32,
    /// Burn captions into the export.
    pub burn_captions: bool,
    /// Preview fit: 0 = fit, 1 = fill.
    pub fit: usize,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            advanced: false,
            safe_margins: false,
            motion_blur: false,
            export_format: 0,
            quality: 80.0,
            burn_captions: true,
            fit: 0,
        }
    }
}

/// Export containers offered in the dialog.
pub const EXPORT_FORMATS: &[&str] = &["MP4 · H.264", "MP4 · HEVC", "WebM · VP9"];

/// Frame timing for the F12 overlay.
#[derive(Clone, Copy, Debug, Default)]
pub struct Perf {
    /// Smoothed frames per second.
    pub fps: f32,
    /// Last frame duration in milliseconds.
    pub frame_ms: f32,
    /// Whether the overlay is mounted.
    pub open: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Resize {
    None,
    Media,
    Inspector,
    Timeline,
}

/// The application state.
pub struct App {
    /// The document store.
    pub store: Store,
    /// Shared playback transport.
    pub transport: Transport,
    /// The preview texture Rune presents. T3.3 feeds it compositor frames.
    pub surface: NativeSurface,
    /// Preview viewport, selection overlay and compositor feed.
    pub preview: crate::preview::Preview,
    /// Collapsed panels.
    pub collapse: Collapse,
    /// Media panel width in points.
    pub media_w: f32,
    /// Inspector width in points.
    pub inspector_w: f32,
    /// Timeline height in points.
    pub timeline_h: f32,
    /// Inspector and export settings.
    pub settings: Settings,
    /// Frame timing.
    pub perf: Perf,
    /// Timeline viewport and gesture state.
    pub timeline: crate::timeline::TimelineState,
    /// The project dropdown is open.
    pub project_menu_open: bool,
    /// The export dialog is open.
    pub export_open: bool,
    /// The shortcut cheatsheet is open.
    pub cheatsheet_open: bool,
    /// The open select popup, if any.
    pub open_select: Option<&'static str>,
    /// Command palette state.
    pub palette: Palette,
    /// Toast stack.
    pub toasts: Toasts,
    /// Palette commands.
    pub commands: Vec<Command<App>>,
    /// The header REC control reads this.
    pub recording: bool,

    resize: Resize,
    resize_origin: f32,
    last_clock: f64,
}

impl App {
    /// Builds the shell with the demo project and a first preview frame.
    #[must_use]
    pub fn new() -> Self {
        let project = demo_project();
        let transport = Transport::new(project.duration());
        let surface = NativeSurface::new();
        let preview = crate::preview::Preview::new(
            f64::from(project.canvas.width),
            f64::from(project.canvas.height),
        );
        let mut app = Self {
            store: Store::new(project),
            transport,
            surface,
            preview,
            collapse: Collapse::default(),
            media_w: metrics::MEDIA_W,
            inspector_w: metrics::INSPECTOR_W,
            timeline_h: metrics::TIMELINE_H,
            settings: Settings::default(),
            perf: Perf::default(),
            timeline: crate::timeline::TimelineState::new(),
            project_menu_open: false,
            export_open: false,
            cheatsheet_open: false,
            open_select: None,
            palette: Palette::new(),
            toasts: Toasts::default(),
            commands: commands(),
            recording: false,
            resize: Resize::None,
            resize_origin: 0.0,
            last_clock: 0.0,
        };
        if let Err(error) = push_demo_frame(&app.surface) {
            tracing::error!(%error, "could not upload the preview placeholder");
            app.toasts.error("Preview unavailable", Some(error), 0.0);
        }
        app
    }

    fn project_duration(&self) -> f64 {
        self.store.project().duration()
    }

    /// Toggles the media panel.
    pub fn toggle_media(&mut self) {
        self.collapse.media = !self.collapse.media;
    }

    /// Toggles the inspector.
    pub fn toggle_inspector(&mut self) {
        self.collapse.inspector = !self.collapse.inspector;
    }

    /// Toggles the timeline.
    pub fn toggle_timeline(&mut self) {
        self.collapse.timeline = !self.collapse.timeline;
    }

    /// Opens the export dialog.
    pub fn open_export(&mut self) {
        self.export_open = true;
    }

    /// Opens the shortcut cheatsheet.
    pub fn open_cheatsheet(&mut self) {
        self.cheatsheet_open = true;
    }

    /// Toggles the project dropdown.
    pub fn toggle_project_menu(&mut self) {
        self.project_menu_open = !self.project_menu_open;
    }

    /// Toggles the demo recording state (capture lands in T2).
    pub fn toggle_recording(&mut self) {
        self.recording = !self.recording;
        let now = self.last_clock;
        if self.recording {
            self.toasts.warning(
                "Recording",
                Some("Screen and audio capture arrive with T2.".to_string()),
                now,
            );
        } else {
            self.toasts.info(
                "Recording stopped",
                Some("Capture is not wired yet.".to_string()),
                now,
            );
        }
    }

    /// Undoes the last edit, with feedback when there is nothing to undo.
    pub fn undo(&mut self) {
        if !self.store.undo() {
            self.toast_info("Nothing to undo", "");
        }
    }

    /// Redoes the next edit, with feedback when there is nothing to redo.
    pub fn redo(&mut self) {
        if !self.store.redo() {
            self.toast_info("Nothing to redo", "");
        }
    }

    /// Media import lands with the media library task; say so instead of failing silently.
    pub fn import_media(&mut self) {
        self.dev_toast(
            "Import media",
            "The media library and file picker land in T3.5; the shell is ready for them.",
        );
    }

    /// Shows an informational toast at the current clock. An empty body shows the title only.
    pub fn toast_info(&mut self, title: impl Into<String>, body: impl Into<String>) {
        let now = self.last_clock;
        let body = body.into();
        self.toasts
            .info(title, (!body.is_empty()).then_some(body), now);
    }

    fn dev_toast(&mut self, title: impl Into<String>, body: impl Into<String>) {
        let title = title.into();
        tracing::info!(title = %title, "shell action not wired yet");
        self.toast_info(title, body);
    }

    /// Starts or continues a panel resize gesture.
    pub fn resize_panel(&mut self, panel: shell::Panel, phase: Phase, travel: f32) {
        let target = match panel {
            shell::Panel::Media => Resize::Media,
            shell::Panel::Inspector => Resize::Inspector,
            shell::Panel::Timeline => Resize::Timeline,
        };
        match phase {
            Phase::Down => {
                self.resize = target;
                self.resize_origin = match target {
                    Resize::Media => self.media_w,
                    Resize::Inspector => self.inspector_w,
                    Resize::Timeline => self.timeline_h,
                    Resize::None => 0.0,
                };
            }
            Phase::Move => {
                if self.resize != target {
                    return;
                }
                match target {
                    Resize::Media => {
                        self.media_w = (self.resize_origin + travel)
                            .clamp(metrics::MEDIA_MIN, metrics::MEDIA_MAX);
                    }
                    Resize::Inspector => {
                        self.inspector_w = (self.resize_origin - travel)
                            .clamp(metrics::INSPECTOR_MIN, metrics::INSPECTOR_MAX);
                    }
                    Resize::Timeline => {
                        self.timeline_h = (self.resize_origin - travel)
                            .clamp(metrics::TIMELINE_MIN, metrics::TIMELINE_MAX);
                    }
                    Resize::None => {}
                }
            }
            Phase::Up => self.resize = Resize::None,
        }
    }

    fn palette_edit(&mut self) -> &mut TextEdit {
        &mut self.palette.query
    }

    fn move_palette_selection(&mut self, delta: i32) {
        let len = self.palette.filtered(&self.commands).len();
        self.palette.move_selection(delta, len);
        self.palette.clamp(len);
    }

    fn activate_palette(&mut self, position: usize) {
        let filtered = self.palette.filtered(&self.commands);
        if let Some(index) = filtered.get(position) {
            let run = self.commands[*index].run;
            run(self);
        }
    }
}

impl Default for App {
    fn default() -> Self {
        Self::new()
    }
}

fn commands() -> Vec<Command<App>> {
    vec![
        Command {
            id: "play",
            title: "Play / pause",
            hint: "Transport",
            keys: "Space".to_string(),
            glyph: &icons::Play,
            run: |s| s.transport.toggle(),
        },
        Command {
            id: "export",
            title: "Export MP4",
            hint: "File",
            keys: shortcuts::label(&["Mod", "E"]),
            glyph: &icons::Download,
            run: |s| s.open_export(),
        },
        Command {
            id: "import",
            title: "Import media",
            hint: "File",
            keys: shortcuts::label(&["Mod", "O"]),
            glyph: &icons::Upload,
            run: |s| s.import_media(),
        },
        Command {
            id: "media",
            title: "Toggle media panel",
            hint: "View",
            keys: shortcuts::label(&["Mod", "B"]),
            glyph: &icons::PanelLeft,
            run: |s| s.toggle_media(),
        },
        Command {
            id: "inspector",
            title: "Toggle inspector",
            hint: "View",
            keys: shortcuts::label(&["Mod", "I"]),
            glyph: &icons::PanelRight,
            run: |s| s.toggle_inspector(),
        },
        Command {
            id: "timeline",
            title: "Toggle timeline",
            hint: "View",
            keys: shortcuts::label(&["Mod", "J"]),
            glyph: &icons::Rows,
            run: |s| s.toggle_timeline(),
        },
        Command {
            id: "shortcuts",
            title: "Keyboard shortcuts",
            hint: "Help",
            keys: shortcuts::label(&["Mod", "/"]),
            glyph: &icons::Keyboard,
            run: |s| s.open_cheatsheet(),
        },
        Command {
            id: "perf",
            title: "Toggle performance overlay",
            hint: "Developer",
            keys: "F12".to_string(),
            glyph: &icons::Gauge,
            run: |s| s.perf.open = !s.perf.open,
        },
        Command {
            id: "undo",
            title: "Undo",
            hint: "Edit",
            keys: shortcuts::label(&["Mod", "Z"]),
            glyph: &icons::Undo,
            run: |s| s.undo(),
        },
        Command {
            id: "redo",
            title: "Redo",
            hint: "Edit",
            keys: shortcuts::label(&["Mod", "Shift", "Z"]),
            glyph: &icons::Redo,
            run: |s| s.redo(),
        },
    ]
}

fn dismiss_toast(app: &mut App, id: u64) {
    app.toasts.dismiss(id);
}

fn close_export(app: &mut App) {
    app.export_open = false;
}

fn close_cheatsheet(app: &mut App) {
    app.cheatsheet_open = false;
}

fn close_select(app: &mut App) {
    app.open_select = None;
}

fn close_palette(app: &mut App) {
    app.palette.close();
}

/// A quiet build of the demo project: three tracks and three assets.
fn demo_project() -> Project {
    let mut project = Project::blank(ProjectId::from("demo-ship-faster"), "Demo — Ship faster");
    project.tracks = vec![
        Track {
            id: TrackId::from("track-webcam"),
            kind: TrackKind::Video,
            name: "Webcam".to_string(),
            muted: false,
            locked: false,
            clips: vec![demo_clip("clip-webcam", "Webcam", ClipKind::Webcam, 27.0)],
            extra: Default::default(),
        },
        Track {
            id: TrackId::from("track-screen"),
            kind: TrackKind::Video,
            name: "Screen".to_string(),
            muted: false,
            locked: false,
            clips: vec![demo_clip(
                "clip-screen",
                "Screen recording",
                ClipKind::Screen,
                27.0,
            )],
            extra: Default::default(),
        },
        Track {
            id: TrackId::from("track-narration"),
            kind: TrackKind::Audio,
            name: "Microphone".to_string(),
            muted: false,
            locked: false,
            clips: vec![demo_clip(
                "clip-narration",
                "Narration",
                ClipKind::Audio,
                27.0,
            )],
            extra: Default::default(),
        },
    ];
    project.assets = Some(vec![
        ProjectAsset {
            id: AssetId::from("asset-webcam"),
            name: "Webcam.mov".to_string(),
            rel_path: Some("media/webcam.mov".to_string()),
            abs_path: None,
            fingerprint: "demo-webcam".to_string(),
            metadata: video_meta(1280, 720, 27.0),
            extra: Default::default(),
        },
        ProjectAsset {
            id: AssetId::from("asset-screen"),
            name: "Screen 2026-12-04.mov".to_string(),
            rel_path: Some("media/screen.mov".to_string()),
            abs_path: None,
            fingerprint: "demo-screen".to_string(),
            metadata: video_meta(1920, 1080, 27.0),
            extra: Default::default(),
        },
        ProjectAsset {
            id: AssetId::from("asset-voice"),
            name: "Narration.wav".to_string(),
            rel_path: Some("media/narration.wav".to_string()),
            abs_path: None,
            fingerprint: "demo-voice".to_string(),
            metadata: audio_meta(27.0),
            extra: Default::default(),
        },
    ]);
    project
}

fn demo_clip(id: &str, name: &str, kind: ClipKind, duration: f64) -> Clip {
    let transform = match kind {
        ClipKind::Webcam => Transform {
            x: 1360.0,
            y: 660.0,
            width: 480.0,
            height: 360.0,
            ..Transform::default()
        },
        ClipKind::Audio => Transform::default(),
        _ => Transform {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1080.0,
            ..Transform::default()
        },
    };
    Clip {
        id: ClipId::from(id),
        name: name.to_string(),
        kind,
        start: 0.0,
        duration,
        source_in: 0.0,
        media_id: None,
        transform,
        keyframes: Default::default(),
        volume: 1.0,
        fade_in: 0.0,
        fade_out: 0.0,
        video_fade_in: 0.0,
        video_fade_out: 0.0,
        crossfade: None,
        muted: false,
        effects: Default::default(),
        shadow: None,
        crop: None,
        mask: None,
        frame: None,
        extra: Default::default(),
    }
}

fn video_meta(width: u32, height: u32, duration: f64) -> AssetMetadata {
    AssetMetadata {
        kind: MediaKind::Video,
        duration,
        width,
        height,
        fps: Some(60.0),
        video_codec: Some("h264".to_string()),
        audio_codec: None,
        has_video: true,
        has_audio: false,
        rotation: 0,
        sample_rate: None,
        channels: None,
        bitrate: None,
        file_size: 0,
        mime_type: "video/quicktime".to_string(),
    }
}

fn audio_meta(duration: f64) -> AssetMetadata {
    AssetMetadata {
        kind: MediaKind::Audio,
        duration,
        width: 0,
        height: 0,
        fps: None,
        video_codec: None,
        audio_codec: Some("pcm_s16le".to_string()),
        has_video: false,
        has_audio: true,
        rotation: 0,
        sample_rate: Some(48_000),
        channels: Some(2),
        bitrate: None,
        file_size: 0,
        mime_type: "audio/wav".to_string(),
    }
}

/// A deterministic BGRA stand-in for the composited preview.
///
/// T3.3 replaces the source with `ezdit-render`'s output; the surface push contract is identical.
fn push_demo_frame(surface: &NativeSurface) -> Result<(), String> {
    const W: usize = 960;
    const H: usize = 540;
    let mut px = vec![0u8; W * H * 4];
    for y in 0..H {
        let t = y as f32 / H as f32;
        let shade = 13.0 - 4.0 * t;
        fill_rect(
            &mut px,
            W,
            0,
            y,
            W,
            1,
            [shade as u8, shade as u8, (shade - 1.0) as u8, 255],
        );
    }
    // Editor window.
    fill_rect(&mut px, W, 96, 64, 768, 404, [26, 26, 24, 255]);
    fill_rect(&mut px, W, 96, 64, 768, 26, [23, 23, 21, 255]);
    for (index, color) in [[201, 122, 107], [201, 162, 95], [143, 174, 150]]
        .into_iter()
        .enumerate()
    {
        fill_circle(
            &mut px,
            W,
            112 + index as i32 * 16,
            77,
            4,
            [color[0], color[1], color[2], 255],
        );
    }
    // Sidebar.
    fill_rect(&mut px, W, 96, 90, 140, 378, [16, 16, 15, 255]);
    for row in 0..7 {
        let alpha = if row == 1 {
            [36, 36, 32, 255]
        } else {
            [30, 30, 27, 255]
        };
        fill_rect(&mut px, W, 108, 104 + row * 22, 96, 12, alpha);
    }
    // Code lines.
    let lines = [
        (236, 150, 300, [169, 188, 201, 255]),
        (552, 150, 210, [173, 167, 157, 255]),
        (236, 168, 420, [143, 174, 150, 255]),
        (300, 186, 360, [201, 162, 95, 255]),
        (236, 204, 480, [130, 124, 114, 255]),
        (260, 222, 300, [169, 188, 201, 255]),
        (236, 240, 520, [173, 167, 157, 255]),
        (236, 258, 260, [143, 174, 150, 255]),
        (300, 276, 380, [130, 124, 114, 255]),
        (236, 294, 440, [169, 188, 201, 255]),
        (236, 312, 340, [130, 124, 114, 255]),
        (260, 330, 300, [201, 162, 95, 255]),
    ];
    for (x, y, w, color) in lines {
        fill_rect(&mut px, W, x, y, w, 7, color);
    }
    // Synthetic cursor ring.
    for radius in 26..42 {
        ring(&mut px, W, 700, 336, radius, [233, 228, 216, 255]);
    }
    fill_rect(&mut px, W, 660, 296, 16, 16, [233, 228, 216, 255]);

    present_bgra(surface, W as u32, H as u32, px, 1)
}

/// Presents a composited BGRA frame on Rune's preview surface.
///
/// This is the seam `ezdit-render` fills in T3.3: the compositor renders the scene into a
/// texture, reads it back once, and hands the bytes here. Rune owns the window swapchain.
pub fn present_bgra(
    surface: &NativeSurface,
    width: u32,
    height: u32,
    bgra: Vec<u8>,
    frame_id: u64,
) -> Result<(), String> {
    if width == 0 || height == 0 {
        let error = ezdit_render::RenderError::InvalidTarget { width, height };
        return Err(error.to_string());
    }
    let expected = width as usize * height as usize * 4;
    if bgra.len() != expected {
        return Err(format!(
            "The preview frame is {} bytes; a {width}×{height} BGRA frame needs {expected}.",
            bgra.len()
        ));
    }
    surface.push_bytes(
        ByteFrame {
            width,
            height,
            format: Format::Bgra,
            color: ColorInfo::default(),
            planes: [bgra, Vec::new()],
        },
        frame_id,
    )
}

fn fill_rect(px: &mut [u8], width: usize, x: usize, y: usize, w: usize, h: usize, color: [u8; 4]) {
    for row in y..(y + h).min(px.len() / (width * 4)) {
        let start = (row * width + x) * 4;
        let end = start + w * 4;
        if end > px.len() {
            break;
        }
        for pixel in px[start..end].as_chunks_mut::<4>().0 {
            *pixel = [color[2], color[1], color[0], color[3]];
        }
    }
}

fn fill_circle(px: &mut [u8], width: usize, cx: i32, cy: i32, r: i32, color: [u8; 4]) {
    for y in (cy - r)..=(cy + r) {
        for x in (cx - r)..=(cx + r) {
            if (x - cx).pow(2) + (y - cy).pow(2) <= r * r
                && x >= 0
                && y >= 0
                && (x as usize) < width
                && (y as usize) < px.len() / (width * 4)
            {
                let i = (y as usize * width + x as usize) * 4;
                px[i..i + 4].copy_from_slice(&[color[2], color[1], color[0], color[3]]);
            }
        }
    }
}

fn ring(px: &mut [u8], width: usize, cx: i32, cy: i32, r: i32, color: [u8; 4]) {
    for y in (cy - r)..=(cy + r) {
        for x in (cx - r)..=(cx + r) {
            let d = (x - cx).pow(2) + (y - cy).pow(2);
            if d <= r * r
                && d >= (r - 1) * (r - 1)
                && x >= 0
                && y >= 0
                && (x as usize) < width
                && (y as usize) < px.len() / (width * 4)
            {
                let i = (y as usize * width + x as usize) * 4;
                px[i..i + 4].copy_from_slice(&[color[2], color[1], color[0], color[3]]);
            }
        }
    }
}

fn export_dialog(app: &App) -> Option<El> {
    if !app.export_open {
        return None;
    }
    let p = palette();
    let project = app.store.project();
    let duration = project.duration();
    let format_open = app.open_select == Some("export-format");

    let body = col()
        .gap(12.0)
        .child(
            row()
                .gap(8.0)
                .child(ui::value_row(
                    "Resolution",
                    format!("{}×{}", project.canvas.width, project.canvas.height),
                ))
                .child(ui::value_row(
                    "Frame rate",
                    format!("{:.0} fps", project.canvas.fps),
                ))
                .child(ui::value_row(
                    "Duration",
                    shell::timecode(duration, project.canvas.fps),
                )),
        )
        .child(
            col()
                .gap(4.0)
                .child(ui::section_label("CONTAINER"))
                .child(ui::select(
                    "export-format",
                    EXPORT_FORMATS[app.settings.export_format],
                    EXPORT_FORMATS,
                    format_open,
                    |s: &mut App| {
                        s.open_select = if s.open_select.is_some() {
                            None
                        } else {
                            Some("export-format")
                        };
                    },
                    |s: &mut App, index| s.settings.export_format = index,
                    close_select,
                )),
        )
        .child(
            col()
                .gap(4.0)
                .child(
                    row()
                        .justify_between()
                        .child(ui::section_label("QUALITY"))
                        .child(
                            text(format!("{:.0}", app.settings.quality))
                                .font(TextStyle::new(10.5, 480.0).mono())
                                .color(p.muted),
                        ),
                )
                .child(
                    row()
                        .gap(10.0)
                        .items_center()
                        .child(
                            ui::slider(
                                "export-quality",
                                app.settings.quality,
                                10.0,
                                100.0,
                                |s: &mut App, value| s.settings.quality = value,
                            )
                            .grow(1.0),
                        )
                        .child(ui::scrub_number(
                            "export-quality-number",
                            app.settings.quality as f64,
                            10.0,
                            100.0,
                            1.0,
                            "%",
                            |s: &mut App, value| {
                                s.settings.quality = value as f32;
                            },
                        )),
                ),
        )
        .child(ui::toggle(
            "Burn captions",
            app.settings.burn_captions,
            |s: &mut App, on| {
                s.settings.burn_captions = on;
            },
        ))
        .child(
            text("Rendering runs on the GPU and writes a local MP4. Nothing leaves this machine.")
                .font(TextStyle::new(10.5, 420.0))
                .color(p.faint),
        );

    let footer = row()
        .gap(8.0)
        .child(ui::button("Cancel", Variant::Ghost, Size::Sm, close_export))
        .child(ui::button_with_icon(
            &icons::Download,
            "Export",
            Variant::Primary,
            Size::Sm,
            |s: &mut App| {
                s.export_open = false;
                let now = s.last_clock;
                s.toasts.success(
                    "Export queued",
                    Some("The MP4 pipeline lands with T4; the shell is wired to it.".to_string()),
                    now,
                );
            },
        ));

    ui::dialog(true, "Export MP4", 460.0, body, Some(footer), close_export)
}

fn cheatsheet_dialog(app: &App) -> Option<El> {
    if !app.cheatsheet_open {
        return None;
    }
    let p = palette();
    let mut list = col().gap(2.0);
    for shortcut in shortcuts::cheatsheet() {
        list = list.child(
            row()
                .h(26.0)
                .w_full()
                .items_center()
                .justify_between()
                .child(
                    text(shortcut.action)
                        .font(TextStyle::new(11.5, 440.0))
                        .color(p.muted),
                )
                .child(ui::kbd(shortcut.keys)),
        );
    }
    let body = col()
        .gap(6.0)
        .child(
            text("Everything the shell can do without the pointer.")
                .font(TextStyle::new(11.5, 420.0))
                .color(p.faint),
        )
        .child(list);
    let footer = row().child(ui::button(
        "Done",
        Variant::Secondary,
        Size::Sm,
        close_cheatsheet,
    ));
    ui::dialog(
        true,
        "Keyboard shortcuts",
        420.0,
        body,
        Some(footer),
        close_cheatsheet,
    )
}

/// Rune's view function: a pure tree from [`App`].
pub fn view(app: &App, _cx: &mut Cx<App>) -> El {
    let p = palette();
    let mut root = col()
        .key("root")
        .w_full()
        .h_full()
        .fill(p.canvas)
        .clip_rounded(0.0)
        .child(shell::header(app))
        .child(shell::body(app))
        .child(shell::timeline(app))
        .child(shell::status(app));

    if let Some(menu) = shell::project_menu(app) {
        root = root.child(menu);
    }
    root = root
        .children(app.toasts.view(dismiss_toast))
        .children(command_palette::view(
            &app.palette,
            &app.commands,
            App::palette_edit,
            close_palette,
            App::activate_palette,
            App::move_palette_selection,
        ))
        .children(export_dialog(app))
        .children(cheatsheet_dialog(app));
    if app.perf.open {
        root = root.child(shell::perf_overlay(app));
    }
    root
}

/// Rune's per-frame poll: advance the transport, expire toasts and update frame timing.
pub fn poll(app: &mut App, clock: f64, tx: &mut Tx) -> bool {
    let dt = (clock - app.last_clock).max(0.0);
    app.last_clock = clock;
    if dt > 0.0 {
        app.perf.frame_ms = (dt * 1000.0) as f32;
        let instant = (1.0 / dt) as f32;
        app.perf.fps = if app.perf.fps > 0.0 {
            app.perf.fps * 0.9 + instant * 0.1
        } else {
            instant
        };
    }
    let mut changed = false;
    let playing = app.transport.is_playing();
    if playing {
        let duration = app.project_duration();
        app.transport.set_duration(duration);
        app.transport.advance(dt);
        app.timeline.follow_playhead(app.transport.time());
        // The playhead is a Live binding, so playback needs frame polls but no view rebuild.
        tx.request_poll();
    }
    let duration = app.project_duration();
    if app.timeline.poll(app.transport.time(), dt, duration) {
        changed = true;
    }
    if app.toasts.tick(clock) {
        changed = true;
    }
    if app.perf.open {
        changed = true;
    }
    let dpr = f64::from(tx.scale());
    let time = app.transport.time();
    if app.preview.tick(time, &app.store, &app.surface, dpr) {
        changed = true;
    }
    changed
}

/// Rune's setup hook: hand the preview surface the frame waker.
pub fn setup(app: &mut App, wake: Waker) {
    app.surface.set_waker(wake);
    app.preview.request_render();
}

/// Rune's global key router. Overlays that consume a key never reach this.
pub fn on_key(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    // Overlays own the keyboard: typing a space in the palette must not start playback, and
    // Escape must still close the topmost one.
    let overlay = app.palette.open
        || app.export_open
        || app.cheatsheet_open
        || app.project_menu_open
        || app.open_select.is_some();
    if !overlay && app.preview.handle_key(event, &mut app.store) {
        tx.request_poll();
        return true;
    }
    let Some(action) = shortcuts::action_for(event) else {
        return false;
    };
    if overlay && !matches!(action, Action::Dismiss | Action::Palette) {
        return false;
    }
    if action == Action::Palette && overlay && !app.palette.open {
        return false;
    }
    match action {
        Action::Palette => {
            if app.palette.open {
                app.palette.close();
            } else {
                app.palette.open();
            }
            tx.request_poll();
        }
        Action::TogglePlay => app.transport.toggle(),
        Action::Export => app.open_export(),
        Action::Cheatsheet => app.open_cheatsheet(),
        Action::ToggleMedia => app.toggle_media(),
        Action::ToggleInspector => app.toggle_inspector(),
        Action::ToggleTimeline => app.toggle_timeline(),
        Action::TogglePerf => app.perf.open = !app.perf.open,
        Action::Undo => app.undo(),
        Action::Redo => app.redo(),
        Action::Import => app.import_media(),
        Action::Dismiss => {
            app.palette.close();
            app.export_open = false;
            app.cheatsheet_open = false;
            app.project_menu_open = false;
            app.open_select = None;
        }
    }
    true
}

/// Applies a scene by name (headless `--scene`).
fn scene(app: &mut App) {
    app.collapse.inspector = true;
}

/// The Rune application spec.
#[must_use]
pub fn spec() -> AppSpec<App> {
    AppSpec {
        fonts: fonts::FONTS,
        families: fonts::FAMILIES,
        scenes: &[("inspector-collapsed", scene)],
        setup: Some(setup),
        poll: Some(poll),
        on_key: Some(on_key),
        ..AppSpec::new("ScreenFast", (1440.0, 900.0), App::new, view)
    }
}

/// Runs the desktop app.
pub fn run() {
    rune::run(spec());
}

/// Cold-start timestamp, so the smoke test can assert the budget.
#[cfg(test)]
#[must_use]
pub fn cold_start() -> (App, f64) {
    let started = Instant::now();
    let app = App::new();
    (app, started.elapsed().as_secs_f64() * 1000.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rune::render::{Gpu, OFFSCREEN_FORMAT, Offscreen, Renderer, write_png};
    use rune::{Env, Runtime};

    fn runtime(width: f32, height: f32) -> Runtime<App> {
        let mut rt = Runtime::new(App::new(), view, (width, height), Env::new(true, 1.0));
        rt.frame(0.0);
        rt
    }

    #[test]
    fn present_bgra_rejects_a_wrong_sized_frame() {
        let surface = NativeSurface::new();
        let error = present_bgra(&surface, 4, 4, vec![0; 10], 1)
            .expect_err("a short buffer must be rejected");
        assert!(error.contains("needs 64"), "error names the size: {error}");

        let error =
            present_bgra(&surface, 0, 4, Vec::new(), 1).expect_err("a zero width must be rejected");
        assert!(error.contains("positive"), "error is readable: {error}");
    }

    #[test]
    fn cold_start_is_under_the_budget() {
        let (_, millis) = cold_start();
        assert!(
            millis < 500.0,
            "cold start took {millis:.1} ms, budget is 500 ms"
        );
    }

    #[test]
    fn shell_regions_exist_at_1440x900() {
        let rt = runtime(1440.0, 900.0);
        for key in [
            "header",
            "media-panel",
            "stage",
            "stage/preview",
            "inspector",
            "timeline",
            "timeline/ruler",
            "statusbar",
        ] {
            assert!(rt.find(key).is_some(), "{key} is laid out");
        }
        let (media, _) = rt.presented("media-panel").expect("media panel");
        let media_w = media[2];
        assert!(
            (240.0..=260.0).contains(&media_w),
            "media panel is at its 248 pt default, got {media_w}"
        );
        let (timeline, _) = rt.presented("timeline").expect("timeline");
        assert!(timeline[3] >= metrics::TIMELINE_MIN, "timeline has height");
    }

    #[test]
    fn shell_regions_exist_at_1280x800() {
        let rt = runtime(1280.0, 800.0);
        for key in [
            "header",
            "media-panel",
            "stage",
            "inspector",
            "timeline",
            "statusbar",
        ] {
            assert!(rt.find(key).is_some(), "{key} is laid out at 1280x800");
        }
        let (preview, _) = rt.presented("stage/preview").expect("preview");
        let width = preview[2];
        assert!(width > 400.0, "preview keeps a usable width ({width})");
    }

    #[test]
    fn command_palette_filters_and_export_dialog_mounts() {
        let mut rt = runtime(1440.0, 900.0);
        rt.update(|s, _| s.palette.open());
        rt.frame(0.05);
        assert!(
            rt.find("palette/input").is_some(),
            "palette input is mounted"
        );

        rt.update(|s, _| s.palette.query = rune::edit::TextEdit::new("export"));
        rt.frame(0.1);
        assert!(
            rt.find("palette/row/export").is_some(),
            "filter finds Export"
        );
        assert!(
            rt.find("palette/row/play").is_none(),
            "non-matching commands are filtered out"
        );

        rt.update(|s, _| {
            s.palette.close();
            s.export_open = true;
        });
        rt.frame(0.15);
        assert!(rt.state.export_open, "the dialog is open");
        assert!(
            rt.find("dialog/Export MP4").is_some(),
            "export dialog mounts"
        );
    }

    #[test]
    fn media_panel_collapses_to_a_rail() {
        let mut rt = runtime(1440.0, 900.0);
        rt.update(|s, _| s.toggle_media());
        rt.frame(0.2);
        assert!(rt.find("media-panel").is_none(), "panel unmounts");
        assert!(rt.find("media-rail").is_some(), "rail replaces it");
    }

    #[test]
    fn overlays_own_the_keyboard() {
        let mut rt = runtime(1440.0, 900.0);
        rt.update(|s, _| s.palette.open());
        rt.frame(0.05);
        rt.key(KeyEvent {
            key: rune::Key::Text(" ".into()),
            mods: rune::Mods::default(),
        });
        rt.frame(0.06);
        assert!(
            !rt.state.transport.is_playing(),
            "space stays in the search field"
        );

        rt.update(|s, _| {
            s.palette.close();
            s.export_open = true;
        });
        rt.frame(0.1);
        rt.key(KeyEvent {
            key: rune::Key::Escape,
            mods: rune::Mods::default(),
        });
        rt.frame(0.12);
        assert!(!rt.state.export_open, "Escape closes the dialog");
    }

    #[test]
    fn quality_slider_drag_anchors_to_the_press() {
        let mut rt = runtime(1440.0, 900.0);
        rt.update(|s, _| s.export_open = true);
        rt.frame(0.05);
        let (rect, _) = rt.presented("export-quality").expect("quality slider");
        let (x, y, w, h) = (rect[0], rect[1], rect[2], rect[3]);
        let (start_x, start_y) = (x + 2.0, y + h * 0.5);
        rt.pointer_down(start_x, start_y);
        rt.frame(0.1);
        // Three cumulative moves must apply the travel once, not once per frame.
        for step in 1..=3 {
            rt.pointer_move(start_x - w * 0.1 * step as f32, start_y);
            rt.frame(0.1 + f64::from(step) * 0.016);
        }
        rt.pointer_up(start_x - w * 0.3, start_y);
        rt.frame(0.2);
        let quality = rt.state.settings.quality;
        assert!(
            (45.0..=60.0).contains(&quality),
            "30% left travel lands near 53, got {quality}"
        );
    }

    #[test]
    fn preview_png_is_not_blank() {
        let gpu = Gpu::headless();
        let (w, h) = (1440u32, 900u32);
        let mut rt = runtime(w as f32, h as f32);
        let mut renderer = Renderer::new(&gpu.device, OFFSCREEN_FORMAT);
        let target = Offscreen::new(&gpu.device, w, h);
        renderer.render_runtime_to_offscreen(&gpu.device, &gpu.queue, &target, &mut rt);
        let rgba = target.read(&gpu.device);
        assert_eq!(rgba.len(), (w * h * 4) as usize);
        let distinct: std::collections::HashSet<[u8; 3]> = rgba
            .as_chunks::<4>()
            .0
            .iter()
            .map(|p| [p[0], p[1], p[2]])
            .collect();
        assert!(
            distinct.len() > 24,
            "the shell draws surfaces, not one fill"
        );
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("snapshot.png");
        write_png(&path, w, h, &rgba).expect("png");
        let size = std::fs::metadata(&path).expect("png exists").len();
        assert!(size > 8192, "snapshot is a real image ({size} bytes)");
        std::fs::remove_file(&path).ok();
    }
}
