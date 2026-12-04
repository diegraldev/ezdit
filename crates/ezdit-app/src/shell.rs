//! The editor shell: header, media panel, stage, inspector, timeline and status bar.
//!
//! Layout follows the PWA (48 pt header, 40 pt collapsed rails, 24 pt status bar) but panels
//! collapse on Rune springs rather than CSS transitions. Content beyond the shell scaffold —
//! the real timeline and preview canvas — arrives in T3.2/T3.3; the seams (`stage` surface,
//! timeline rows) are already wired to the project and transport.

use rune::tok::TextStyle;
use rune::{El, Side, SurfaceFit, col, el, icon, row, text};

use crate::app::App;
use crate::icons;
use crate::theme::{metrics, motion, palette};
use crate::ui::{self, Size, Variant};

const PANEL_HEADER_H: f32 = 34.0;

/// The 48 pt header: project breadcrumb, save state, history, record and Export.
pub fn header(app: &App) -> El {
    let p = palette();
    let project = app.store.project();
    let can_undo = app.store.can_undo();
    let can_redo = app.store.can_redo();

    let mut bar = row()
        .key("header")
        .h(metrics::HEADER_H)
        .px(10.0)
        .gap(8.0)
        .items_center()
        .fill(p.panel)
        .border_sides([0.0, 0.0, 1.0, 0.0], p.line)
        .child(icon(&icons::LOGO, 24.0).color(p.ink))
        .child(
            text("ezdit")
                .font(TextStyle::new(13.0, 580.0).tracking(-0.2))
                .color(p.ink),
        )
        .child(icon(&icons::ChevronRight, 12.0).color(p.ghost))
        .child(
            row()
                .key("project-menu")
                .role("button")
                .label("Project menu")
                .has_popup(rune::HasPopup::Menu)
                .focusable(true)
                .h(26.0)
                .px(6.0)
                .gap(5.0)
                .radius(5.0)
                .items_center()
                .hover_fill(p.raised)
                .motion(motion::CONTROL)
                .on_press(|s: &mut App| s.toggle_project_menu())
                .child(
                    text(project.name.clone())
                        .font(TextStyle::new(12.5, 480.0))
                        .color(p.muted)
                        .truncate(),
                )
                .child(icon(&icons::ChevronDown, 12.0).color(p.faint)),
        )
        .child(ui::badge("Sample", p.steel))
        .child(el().grow(1.0));

    bar = bar
        .child(
            row()
                .gap(5.0)
                .items_center()
                .px(4.0)
                .child(icon(&icons::Check, 11.0).color(p.success))
                .child(
                    text("Saved locally")
                        .font(TextStyle::new(10.5, 460.0))
                        .color(p.faint),
                ),
        )
        .child(divider())
        .child(
            ui::icon_button(&icons::PanelLeft, "Media panel", Size::Sm, |s: &mut App| {
                s.toggle_media()
            })
            .opacity(if s_is_collapsed(app, Panel::Media) {
                1.0
            } else {
                0.6
            }),
        )
        .child(
            ui::icon_button(&icons::PanelRight, "Inspector", Size::Sm, |s: &mut App| {
                s.toggle_inspector()
            })
            .opacity(if s_is_collapsed(app, Panel::Inspector) {
                1.0
            } else {
                0.6
            }),
        )
        .child(divider())
        .child(
            ui::icon_button(&icons::Undo, "Undo", Size::Sm, |s: &mut App| s.undo())
                .disabled(!can_undo)
                .opacity(if can_undo { 1.0 } else { 0.35 }),
        )
        .child(
            ui::icon_button(&icons::Redo, "Redo", Size::Sm, |s: &mut App| s.redo())
                .disabled(!can_redo)
                .opacity(if can_redo { 1.0 } else { 0.35 }),
        )
        .child(divider())
        .child(ui::icon_button(
            &icons::Help,
            "Keyboard shortcuts",
            Size::Sm,
            |s: &mut App| s.open_cheatsheet(),
        ))
        .child(divider())
        .child(record_button(app))
        .child(ui::button_with_icon(
            &icons::Download,
            "Export",
            Variant::Primary,
            Size::Sm,
            |s: &mut App| s.open_export(),
        ));
    bar
}

fn divider() -> El {
    el().w(1.0).h(16.0).mx(3.0).fill(palette().line)
}

fn record_button(app: &App) -> El {
    let p = palette();
    let active = app.recording;
    ui::button_with_icon(
        &icons::Dashed,
        if active { "00:12" } else { "REC" },
        if active {
            Variant::Danger
        } else {
            Variant::Secondary
        },
        Size::Sm,
        |s: &mut App| s.toggle_recording(),
    )
    .help("Record screen")
    .child(el().size(6.0, 6.0).radius(3.0).fill(if active {
        p.danger
    } else {
        p.danger.alpha(0.45)
    }))
}

/// Which panel a toggle refers to.
#[derive(Clone, Copy)]
pub enum Panel {
    /// Left media panel.
    Media,
    /// Right inspector.
    Inspector,
    /// Bottom timeline.
    Timeline,
}

fn s_is_collapsed(app: &App, panel: Panel) -> bool {
    match panel {
        Panel::Media => app.collapse.media,
        Panel::Inspector => app.collapse.inspector,
        Panel::Timeline => app.collapse.timeline,
    }
}

/// The middle band: media panel, stage and inspector.
pub fn body(app: &App) -> El {
    let p = palette();
    let mut band = row()
        .key("body")
        .grow(1.0)
        .min_h(0.0)
        .w_full()
        .fill(p.canvas)
        .child(media_panel(app));
    if !app.collapse.media {
        band = band.child(ui::splitter(
            "media-splitter",
            true,
            |s: &mut App, phase, dx| s.resize_panel(Panel::Media, phase, dx),
        ));
    }
    band = band.child(stage(app));
    if !app.collapse.inspector {
        band = band.child(ui::splitter(
            "inspector-splitter",
            true,
            |s: &mut App, phase, dx| s.resize_panel(Panel::Inspector, phase, dx),
        ));
    }
    band.child(inspector_panel(app))
}

fn media_panel(app: &App) -> El {
    let p = palette();
    if app.collapse.media {
        return rail(
            "media",
            Panel::Media,
            "Media",
            &icons::FolderOpen,
            Side::Left,
        );
    }
    let width = app.media_w;
    let assets = app.store.project().assets.as_deref().unwrap_or(&[]);
    let mut list = col().w_full().gap(8.0).padding(10.0);
    for asset in assets {
        list = list.child(asset_card(asset));
    }
    if assets.is_empty() {
        list = list.child(empty_media_card());
    }
    col()
        .key("media-panel")
        .w(width)
        .h_full()
        .min_w(0.0)
        .fill(p.panel)
        .border_sides([0.0, 1.0, 0.0, 0.0], p.line)
        .clip_rounded(0.0)
        .motion(motion::PANEL)
        .child(
            row()
                .h(PANEL_HEADER_H)
                .px(10.0)
                .items_center()
                .gap(6.0)
                .border_sides([0.0, 0.0, 1.0, 0.0], p.line)
                .child(ui::section_label("MEDIA"))
                .child(
                    text(format!("{}", assets.len()))
                        .font(TextStyle::new(10.0, 520.0).mono())
                        .color(p.ghost),
                )
                .child(el().grow(1.0))
                .child(ui::icon_button(
                    &icons::Mic,
                    "Record voiceover",
                    Size::Sm,
                    |s: &mut App| {
                        s.toast_info("Voiceover", "Microphone capture arrives with the recorder.")
                    },
                ))
                .child(ui::icon_button(
                    &icons::Upload,
                    "Import media",
                    Size::Sm,
                    |s: &mut App| s.import_media(),
                ))
                .child(ui::icon_button(
                    &icons::Search,
                    "Search media",
                    Size::Sm,
                    |s: &mut App| {
                        s.toast_info("Search", "Filtering lands with the media library task.")
                    },
                )),
        )
        .child(
            col()
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .scroll(rune::ScrollSpec::default())
                .child(list),
        )
}

fn empty_media_card() -> El {
    let p = palette();
    col()
        .w_full()
        .padding(16.0)
        .gap(6.0)
        .radius(8.0)
        .border(1.0, p.line_strong)
        .border_dash(4.0, 4.0)
        .items_center()
        .child(
            el().size(34.0, 34.0)
                .radius(8.0)
                .items_center()
                .justify_center()
                .fill(p.raised)
                .child(icon(&icons::Upload, 16.0).color(p.muted)),
        )
        .child(
            text("Drop a recording")
                .font(TextStyle::new(12.0, 560.0))
                .color(p.ink),
        )
        .child(
            text("Video, image or audio.")
                .font(TextStyle::new(11.0, 420.0))
                .color(p.faint),
        )
        .child(
            ui::button_with_icon(
                &icons::Upload,
                "Import media",
                Variant::Secondary,
                Size::Sm,
                |s: &mut App| s.import_media(),
            )
            .mt(4.0),
        )
}

fn asset_card(asset: &ezdit_model::ProjectAsset) -> El {
    let p = palette();
    let glyph = match asset.metadata.kind {
        ezdit_model::MediaKind::Audio => &icons::Music,
        ezdit_model::MediaKind::Image => &icons::Image,
        ezdit_model::MediaKind::Video => &icons::Film,
    };
    row()
        .key(format!("asset/{}", asset.id.as_str()))
        .role("listitem")
        .label(asset.name.clone())
        .w_full()
        .h(44.0)
        .gap(8.0)
        .padding(6.0)
        .radius(7.0)
        .items_center()
        .hover_fill(p.raised)
        .motion(motion::CONTROL)
        .child(
            el().size(32.0, 32.0)
                .radius(5.0)
                .items_center()
                .justify_center()
                .fill(p.lane_screen)
                .child(icon(glyph, 15.0).color(p.steel)),
        )
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(1.0)
                .child(
                    text(asset.name.clone())
                        .font(TextStyle::new(11.5, 480.0))
                        .color(p.ink)
                        .truncate(),
                )
                .child(
                    text(asset_detail(asset))
                        .font(TextStyle::new(10.0, 420.0).mono())
                        .color(p.faint),
                ),
        )
        .child(icon(&icons::More, 14.0).color(p.ghost))
}

fn asset_detail(asset: &ezdit_model::ProjectAsset) -> String {
    let meta = &asset.metadata;
    if meta.kind == ezdit_model::MediaKind::Audio {
        format!("{} · audio", duration_label(meta.duration))
    } else if meta.width > 0 {
        format!("{}×{}", meta.width, meta.height)
    } else {
        "media".to_string()
    }
}

fn stage(app: &App) -> El {
    let p = palette();
    let project = app.store.project();
    let has_clips = project.clips().next().is_some();
    let time = timecode(app.transport.time(), project.canvas.fps);

    let mut preview = el()
        .key("stage/preview")
        .aspect_fit(16.0 / 9.0)
        .radius(6.0)
        .clip_rounded(6.0)
        .border(1.0, p.line_strong)
        .shadow(18.0, 46.0, p.scrim)
        .child(
            el().w_full()
                .h_full()
                .native_surface(&app.surface, SurfaceFit::Fit),
        );
    if !has_clips {
        preview = preview.child(welcome_state());
    }

    col()
        .key("stage")
        .grow(1.0)
        .min_w(0.0)
        .min_h(0.0)
        .fill(p.canvas)
        .child(
            row()
                .h(PANEL_HEADER_H)
                .px(12.0)
                .items_center()
                .gap(8.0)
                .border_sides([0.0, 0.0, 1.0, 0.0], p.line)
                .child(
                    text("Preview")
                        .font(TextStyle::new(11.0, 560.0))
                        .color(p.muted),
                )
                .child(el().grow(1.0))
                .child(
                    text(time)
                        .font(TextStyle::new(10.5, 480.0).mono())
                        .color(p.faint),
                )
                .child(ui::icon_button(
                    if app.transport.is_playing() {
                        &icons::Pause
                    } else {
                        &icons::Play
                    },
                    if app.transport.is_playing() {
                        "Pause"
                    } else {
                        "Play"
                    },
                    Size::Sm,
                    |s: &mut App| s.transport.toggle(),
                ))
                .child(ui::icon_button(
                    &icons::Maximize,
                    "Fill window",
                    Size::Sm,
                    |s: &mut App| {
                        s.toast_info(
                            "Preview size",
                            "Fit and zoom controls arrive with the preview task.",
                        )
                    },
                ))
                .child(ui::segmented(
                    &["Fit", "Fill"],
                    app.settings.fit,
                    |s: &mut App, index| {
                        s.settings.fit = index;
                    },
                )),
        )
        .child(
            el().grow(1.0)
                .min_h(0.0)
                .w_full()
                .padding(18.0)
                .items_center()
                .justify_center()
                .child(preview),
        )
        .child(transport_bar(app))
}

fn welcome_state() -> El {
    let p = palette();
    el().key("welcome")
        .pin(Some(0.0), Some(0.0), Some(0.0), Some(0.0))
        .fill(p.canvas.alpha(0.94))
        .items_center()
        .justify_center()
        .child(
            col()
                .w(380.0)
                .gap(10.0)
                .child(
                    text("Drop a recording.")
                        .font(TextStyle::new(26.0, 560.0).tracking(-0.8))
                        .color(p.ink),
                )
                .child(
                    text("Get a demo.")
                        .font(TextStyle::new(26.0, 560.0).tracking(-0.8))
                        .color(p.steel),
                )
                .child(
                    text("Import a screen capture, then zoom, frame and caption it.")
                        .font(TextStyle::new(12.5, 420.0))
                        .color(p.muted),
                )
                .child(
                    row()
                        .gap(8.0)
                        .mt(6.0)
                        .child(ui::button_with_icon(
                            &icons::Upload,
                            "Import media",
                            Variant::Primary,
                            Size::Lg,
                            |s: &mut App| s.import_media(),
                        ))
                        .child(ui::button(
                            "Shortcuts",
                            Variant::Ghost,
                            Size::Lg,
                            |s: &mut App| s.open_cheatsheet(),
                        )),
                ),
        )
}

fn transport_bar(app: &App) -> El {
    let p = palette();
    let project = app.store.project();
    let duration = project.duration();
    let time = app.transport.time();
    let progress = if duration > 0.0 {
        (time / duration).clamp(0.0, 1.0) as f32
    } else {
        0.0
    };
    row()
        .key("transport")
        .h(32.0)
        .px(12.0)
        .gap(10.0)
        .items_center()
        .border_sides([1.0, 0.0, 0.0, 0.0], p.line)
        .child(
            text(timecode(time, project.canvas.fps))
                .font(TextStyle::new(10.5, 500.0).mono())
                .color(p.muted),
        )
        .child(
            row()
                .grow(1.0)
                .h(4.0)
                .radius(2.0)
                .items_center()
                .fill(p.raised)
                .child(el().w_frac(progress).h(4.0).radius(2.0).fill(p.steel))
                .child(el().grow(1.0)),
        )
        .child(
            text(timecode(duration, project.canvas.fps))
                .font(TextStyle::new(10.5, 460.0).mono())
                .color(p.faint),
        )
}

fn inspector_panel(app: &App) -> El {
    let p = palette();
    if app.collapse.inspector {
        return rail(
            "inspector",
            Panel::Inspector,
            "Inspector",
            &icons::PanelRight,
            Side::Right,
        );
    }
    let project = app.store.project();
    let width = app.inspector_w;
    let tracks = project.tracks.len();
    let video_tracks = project
        .tracks
        .iter()
        .filter(|track| track.kind == ezdit_model::TrackKind::Video)
        .count();
    let audio_tracks = tracks - video_tracks;

    let tiles = col()
        .gap(6.0)
        .child(
            row()
                .gap(6.0)
                .child(tile(
                    "RESOLUTION",
                    format!("{}×{}", project.canvas.width, project.canvas.height),
                ))
                .child(tile("FRAME RATE", format!("{:.0} fps", project.canvas.fps))),
        )
        .child(
            row()
                .gap(6.0)
                .child(tile(
                    "DURATION",
                    timecode(project.duration(), project.canvas.fps),
                ))
                .child(tile(
                    "TRACKS",
                    format!("{video_tracks} video · {audio_tracks} audio"),
                )),
        );

    let mut advanced = col().gap(8.0);
    if app.settings.advanced {
        advanced = advanced
            .child(ui::toggle(
                "Safe margins",
                app.settings.safe_margins,
                |s: &mut App, on| {
                    s.settings.safe_margins = on;
                    s.toast_info(
                        "Safe margins",
                        if on {
                            "Guidelines on."
                        } else {
                            "Guidelines off."
                        },
                    )
                },
            ))
            .child(ui::toggle(
                "Motion blur",
                app.settings.motion_blur,
                |s: &mut App, on| {
                    s.settings.motion_blur = on;
                },
            ))
            .child(ui::value_row("Background", "Gradient"));
    }

    col()
        .key("inspector")
        .w(width)
        .h_full()
        .min_w(0.0)
        .fill(p.panel)
        .border_sides([1.0, 0.0, 0.0, 0.0], p.line)
        .clip_rounded(0.0)
        .motion(motion::PANEL)
        .child(
            row()
                .h(PANEL_HEADER_H)
                .px(10.0)
                .items_center()
                .gap(6.0)
                .border_sides([0.0, 0.0, 1.0, 0.0], p.line)
                .child(ui::section_label("INSPECTOR"))
                .child(el().grow(1.0))
                .child(ui::icon_button(
                    &icons::PanelRight,
                    "Collapse inspector",
                    Size::Sm,
                    |s: &mut App| s.toggle_inspector(),
                )),
        )
        .child(
            col()
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .scroll(rune::ScrollSpec::default())
                .padding(10.0)
                .gap(8.0)
                .child(
                    col()
                        .gap(8.0)
                        .padding(8.0)
                        .radius(8.0)
                        .fill(p.panel_raised)
                        .border(1.0, p.line)
                        .child(ui::section_label("CANVAS"))
                        .child(tiles)
                        .child(ui::hairline())
                        .child(ui::value_row("Background", "Gradient · 135°"))
                        .child(ui::value_row("Selection", "None")),
                )
                .child(
                    col()
                        .gap(6.0)
                        .padding(8.0)
                        .radius(8.0)
                        .fill(p.panel_raised)
                        .border(1.0, p.line)
                        .child(ui::section_header(
                            "advanced",
                            "ADVANCED",
                            app.settings.advanced,
                            |s: &mut App| {
                                s.settings.advanced = !s.settings.advanced;
                            },
                        ))
                        .child(advanced),
                ),
        )
}

fn tile(label: &str, value: String) -> El {
    let p = palette();
    col()
        .grow(1.0)
        .min_w(0.0)
        .gap(2.0)
        .padding(6.0)
        .radius(5.0)
        .fill(p.sunken)
        .child(
            text(label.to_string())
                .font(TextStyle::new(8.5, 560.0).tracking(0.5))
                .color(p.ghost),
        )
        .child(
            text(value)
                .font(TextStyle::new(10.5, 480.0).mono())
                .color(p.muted)
                .truncate(),
        )
}

fn rail(
    key: &'static str,
    panel: Panel,
    label: &'static str,
    glyph: &'static rune::Icon,
    side: Side,
) -> El {
    let p = palette();
    let chevron = match side {
        Side::Left => &icons::ChevronRight,
        Side::Right => &icons::ChevronLeft,
        _ => &icons::ChevronUp,
    };
    col()
        .key(format!("{key}-rail"))
        .role("button")
        .label(format!("Expand {label} panel"))
        .expanded(false)
        .focusable(true)
        .w(metrics::RAIL_W)
        .h_full()
        .py(10.0)
        .gap(10.0)
        .items_center()
        .fill(p.panel)
        .border_sides(
            [
                0.0,
                if matches!(side, Side::Left) { 1.0 } else { 0.0 },
                0.0,
                if matches!(side, Side::Right) {
                    1.0
                } else {
                    0.0
                },
            ],
            p.line,
        )
        .hover_fill(p.panel_raised)
        .motion(motion::PANEL)
        .on_press(move |s: &mut App| match panel {
            Panel::Media => s.toggle_media(),
            Panel::Inspector => s.toggle_inspector(),
            Panel::Timeline => s.toggle_timeline(),
        })
        .child(icon(glyph, 15.0).color(p.faint))
        .child(el().grow(1.0))
        .child(icon(chevron, 11.0).color(p.ghost))
}

/// The bottom timeline band.
pub fn timeline(app: &App) -> El {
    let p = palette();
    let project = app.store.project();
    let collapsed = app.collapse.timeline;
    let height = if collapsed {
        metrics::RAIL_W
    } else {
        app.timeline_h
    };

    let mut panel = col()
        .key("timeline")
        .w_full()
        .h(height)
        .min_h(0.0)
        .fill(p.panel)
        .border_sides([1.0, 0.0, 0.0, 0.0], p.line)
        .clip_rounded(0.0)
        .motion(motion::PANEL);

    if collapsed {
        return panel
            .h(metrics::RAIL_W)
            .w_full()
            .role("button")
            .label("Expand timeline panel")
            .expanded(false)
            .focusable(true)
            .items_center()
            .px(10.0)
            .gap(8.0)
            .on_press(|s: &mut App| s.toggle_timeline())
            .child(icon(&icons::Rows, 14.0).color(p.faint))
            .child(
                text("TIMELINE")
                    .font(TextStyle::new(10.0, 560.0).tracking(0.9))
                    .color(p.faint),
            )
            .child(el().grow(1.0))
            .child(icon(&icons::ChevronUp, 11.0).color(p.ghost));
    }

    panel = panel
        .child(
            row()
                .h(30.0)
                .px(10.0)
                .items_center()
                .gap(8.0)
                .border_sides([0.0, 0.0, 1.0, 0.0], p.line)
                .child(ui::section_label("TIMELINE"))
                .child(ui::icon_button(
                    &icons::PanelBottom,
                    "Collapse timeline",
                    Size::Sm,
                    |s: &mut App| s.toggle_timeline(),
                ))
                .child(el().grow(1.0))
                .child(ui::chip(&icons::ZoomIn, "Zoom", |s: &mut App| {
                    s.toast_info(
                        "Timeline zoom",
                        "Zoom controls arrive with the timeline task.",
                    )
                }))
                .child(ui::chip(&icons::Captions, "Captions", |s: &mut App| {
                    s.toast_info(
                        "Captions",
                        "Caption editing arrives with the timeline lanes.",
                    )
                }))
                .child(ui::chip(&icons::Keyboard, "Keys", |s: &mut App| {
                    s.toast_info(
                        "Keystrokes",
                        "Keystroke overlays arrive with the timeline lanes.",
                    )
                }))
                .child(divider())
                .child(ui::icon_button(
                    &icons::ZoomOut,
                    "Zoom out",
                    Size::Sm,
                    |s: &mut App| {
                        s.toast_info(
                            "Timeline zoom",
                            "Zoom controls arrive with the timeline task.",
                        )
                    },
                ))
                .child(ui::icon_button(
                    &icons::ZoomIn,
                    "Zoom in",
                    Size::Sm,
                    |s: &mut App| {
                        s.toast_info(
                            "Timeline zoom",
                            "Zoom controls arrive with the timeline task.",
                        )
                    },
                )),
        )
        .child(ruler(app))
        .child(
            col()
                .w_full()
                .grow(1.0)
                .min_h(0.0)
                .scroll(rune::ScrollSpec::default())
                .children(project.tracks.iter().map(|track| track_row(track, project)))
                .child(
                    row()
                        .role("button")
                        .label("Add track")
                        .focusable(true)
                        .h(30.0)
                        .px(10.0)
                        .gap(6.0)
                        .items_center()
                        .hover_fill(p.hover)
                        .on_press(|s: &mut App| {
                            s.toast_info(
                                "Add track",
                                "Track creation arrives with the timeline task.",
                            )
                        })
                        .child(icon(&icons::Plus, 12.0).color(p.ghost))
                        .child(
                            text("Add track")
                                .font(TextStyle::new(10.5, 460.0))
                                .color(p.ghost),
                        ),
                ),
        )
        .child(ui::splitter(
            "timeline-splitter",
            false,
            |s: &mut App, phase, dy| s.resize_panel(Panel::Timeline, phase, dy),
        ));
    panel
}

fn ruler(app: &App) -> El {
    let p = palette();
    let project = app.store.project();
    let duration = project.duration().max(1.0);
    let playhead = (app.transport.time() / duration).clamp(0.0, 1.0) as f32;
    let mut ticks = row().w_full().h_full().items_end().child(el().w(96.0));
    for step in 0..=10 {
        let value = duration * step as f64 / 10.0;
        ticks = ticks.child(
            col()
                .grow(1.0)
                .h_full()
                .justify_between()
                .child(el().w(1.0).h(4.0).fill(p.line_strong))
                .child(
                    text(duration_label(value))
                        .font(TextStyle::new(8.5, 460.0).mono())
                        .color(p.ghost),
                ),
        );
    }
    el().key("timeline-ruler")
        .w_full()
        .h(22.0)
        .border_sides([0.0, 0.0, 1.0, 0.0], p.line)
        .child(ticks)
        .child(
            row()
                .pin(Some(96.0), Some(0.0), Some(0.0), Some(0.0))
                .items_center()
                .child(el().w_frac(playhead).h(1.0))
                .child(el().w(1.0).h_full().fill(p.steel))
                .child(el().grow(1.0)),
        )
}

fn track_row(track: &ezdit_model::Track, project: &ezdit_model::Project) -> El {
    let p = palette();
    let (glyph, lane, edge) = match track.kind {
        ezdit_model::TrackKind::Audio => (&icons::Mic, p.lane_audio, p.steel_dim),
        _ => (&icons::Monitor, p.lane_screen, p.steel),
    };
    let duration = project.duration().max(1.0);
    let mut clips = row().w_full().h_full();
    for clip in &track.clips {
        let start = (clip.start / duration).clamp(0.0, 1.0) as f32;
        let width = (clip.duration / duration).clamp(0.0, 1.0) as f32;
        clips = clips
            .child(el().w_frac(start).h_full())
            .child(
                row()
                    .w_frac(width)
                    .h_full()
                    .my(3.0)
                    .mx(1.0)
                    .radius(4.0)
                    .items_center()
                    .px(6.0)
                    .gap(5.0)
                    .fill(lane)
                    .border(1.0, edge.alpha(0.35))
                    .child(icon(glyph, 11.0).color(edge))
                    .child(
                        text(clip.name.clone())
                            .font(TextStyle::new(10.0, 480.0))
                            .color(p.muted)
                            .truncate(),
                    ),
            )
            .child(el().grow(1.0));
    }
    row()
        .key(format!("track/{}", track.id.as_str()))
        .role("listitem")
        .label(track.name.clone())
        .w_full()
        .h(38.0)
        .border_sides([0.0, 0.0, 1.0, 0.0], p.line)
        .child(
            row()
                .w(96.0)
                .h_full()
                .px(8.0)
                .gap(6.0)
                .items_center()
                .child(icon(glyph, 12.0).color(p.faint))
                .child(
                    text(track.name.clone())
                        .font(TextStyle::new(10.5, 480.0))
                        .color(p.muted)
                        .truncate(),
                ),
        )
        .child(col().w(1.0).h_full().fill(p.line))
        .child(row().grow(1.0).h_full().min_w(0.0).child(clips))
}

/// Formats a time as `HH:MM:SS:FF` at a frame rate.
pub fn timecode(time: f64, fps: f64) -> String {
    let fps = if fps.is_finite() && fps > 0.0 {
        fps
    } else {
        60.0
    };
    let total = time.max(0.0);
    let whole = total.floor() as u64;
    let frames = ((total - total.floor()) * fps).round() as u64;
    let frames = frames.min(fps.ceil() as u64 - 1);
    format!(
        "{:02}:{:02}:{:02}:{:02}",
        whole / 3600,
        (whole % 3600) / 60,
        whole % 60,
        frames
    )
}

/// Formats a duration compactly: `0:27`, `1:05`, `1:02:03`.
pub fn duration_label(seconds: f64) -> String {
    let total = seconds.max(0.0).round() as u64;
    let (h, m, s) = (total / 3600, (total % 3600) / 60, total % 60);
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    }
}

/// The 24 pt status bar.
pub fn status(app: &App) -> El {
    let p = palette();
    let project = app.store.project();
    let clips = project.clips().count();
    let duration = project.duration();
    row()
        .key("statusbar")
        .h(metrics::STATUS_H)
        .px(12.0)
        .gap(12.0)
        .items_center()
        .fill(p.panel)
        .border_sides([1.0, 0.0, 0.0, 0.0], p.line)
        .child(
            text(format!(
                "Local · {clips} clip{}",
                if clips == 1 { "" } else { "s" }
            ))
            .font(TextStyle::new(10.0, 440.0))
            .color(p.faint),
        )
        .child(el().grow(1.0))
        .child(
            text(timecode(duration, project.canvas.fps))
                .font(TextStyle::new(10.0, 460.0).mono())
                .color(p.muted),
        )
        .child(
            row()
                .key("shortcuts-hint")
                .role("button")
                .label("Keyboard shortcuts")
                .focusable(true)
                .h(18.0)
                .px(4.0)
                .gap(4.0)
                .radius(4.0)
                .items_center()
                .hover_fill(p.raised)
                .on_press(|s: &mut App| s.open_cheatsheet())
                .child(ui::kbd("?"))
                .child(
                    text("Shortcuts")
                        .font(TextStyle::new(10.0, 440.0))
                        .color(p.faint),
                ),
        )
}

/// The dev performance overlay (F12).
pub fn perf_overlay(app: &App) -> El {
    let p = palette();
    let rows: [(&str, String); 4] = [
        ("fps", format!("{:.0}", app.perf.fps)),
        ("frame", format!("{:.2} ms", app.perf.frame_ms)),
        (
            "mode",
            if app.transport.is_playing() {
                "playing".into()
            } else {
                "idle".into()
            },
        ),
        ("toasts", format!("{}", app.toasts.len())),
    ];
    let mut card = col()
        .key("perf-overlay")
        .pin(None, Some(metrics::HEADER_H + 10.0), Some(10.0), None)
        .w(184.0)
        .padding(9.0)
        .gap(4.0)
        .radius(8.0)
        .fill(p.overlay.alpha(0.94))
        .border(1.0, p.line_strong)
        .shadow(8.0, 22.0, p.scrim)
        .child(
            row()
                .items_center()
                .gap(5.0)
                .child(icon(&icons::Gauge, 12.0).color(p.steel))
                .child(
                    text("PERFORMANCE")
                        .font(TextStyle::new(9.0, 620.0).tracking(0.8))
                        .color(p.steel),
                ),
        );
    for (label, value) in rows {
        card = card.child(
            row()
                .justify_between()
                .items_center()
                .child(
                    text(label.to_string())
                        .font(TextStyle::new(10.0, 440.0))
                        .color(p.faint),
                )
                .child(
                    text(value)
                        .font(TextStyle::new(10.0, 500.0).mono())
                        .color(p.ink),
                ),
        );
    }
    card
}

/// The project dropdown under the breadcrumb.
pub fn project_menu(app: &App) -> Option<El> {
    if !app.project_menu_open {
        return None;
    }
    let p = palette();
    let entries: [(&str, &'static rune::Icon); 4] = [
        ("New project", &icons::Plus),
        ("Open project…", &icons::FolderOpen),
        ("Duplicate", &icons::Layers),
        ("Settings", &icons::Settings),
    ];
    let mut menu = col();
    for (label, glyph) in entries {
        menu = menu.child(
            row()
                .key(format!("project-menu/{label}"))
                .role("menuitem")
                .label(label)
                .focusable(true)
                .h(30.0)
                .px(8.0)
                .gap(8.0)
                .radius(5.0)
                .items_center()
                .hover_fill(p.hover)
                .on_press(move |s: &mut App| {
                    s.project_menu_open = false;
                    s.toast_info(label, "Project management arrives after the shell.")
                })
                .child(icon(glyph, 14.0).color(p.muted))
                .child(
                    text(label.to_string())
                        .font(TextStyle::new(11.5, 460.0))
                        .color(p.ink),
                ),
        );
    }
    ui::popover(
        "project-menu",
        true,
        |s: &mut App| s.project_menu_open = false,
        menu,
    )
}
