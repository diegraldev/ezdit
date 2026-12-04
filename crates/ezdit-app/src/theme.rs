//! ezdit's dark "bone + steel" design tokens.
//!
//! Values mirror the `@theme` block in the TypeScript stylesheet so the native shell looks the
//! same as the PWA it replaces. Rune colours are linear-light; the CSS values are sRGB hex, so
//! [`rune::color::hex`] decodes them once at startup into [`Palette`].

use std::sync::LazyLock;

use rune::Color;
use rune::color::hex;

/// Every colour the shell uses, resolved once.
///
/// The set mirrors the PWA's `@theme` tokens in full; later cards (timeline lanes, ML badges)
/// read the entries the shell does not paint yet.
#[allow(dead_code)]
#[derive(Clone, Copy, Debug)]
pub struct Palette {
    /// App background.
    pub canvas: Color,
    /// A panel below the header.
    pub surface: Color,
    /// Header, rail and status bar.
    pub panel: Color,
    /// A raised panel section.
    pub panel_raised: Color,
    /// Hovered rows and pressed toggles.
    pub raised: Color,
    /// Hover wash.
    pub hover: Color,
    /// Floating surfaces.
    pub overlay: Color,
    /// Input fields.
    pub field: Color,
    /// Sunken wells.
    pub sunken: Color,
    /// Loading skeleton.
    pub skeleton: Color,
    /// Scrim behind dialogs.
    pub scrim: Color,

    /// Default hairline.
    pub line: Color,
    /// Emphasised divider.
    pub line_strong: Color,
    /// Control outline.
    pub line_control: Color,
    /// Accent-tinted divider.
    pub line_accent: Color,

    /// Primary text.
    pub ink: Color,
    /// Secondary text.
    pub muted: Color,
    /// Tertiary text.
    pub faint: Color,
    /// Disabled text and icons.
    pub ghost: Color,

    /// Primary action fill.
    pub bone: Color,
    /// Primary action hover.
    pub bone_hover: Color,
    /// Text on bone.
    pub bone_ink: Color,

    /// Steel signal (selection, focus, links).
    pub steel: Color,
    /// Steel highlight.
    pub steel_bright: Color,
    /// Steel dim.
    pub steel_dim: Color,
    /// Text on steel.
    pub steel_ink: Color,
    /// Soft steel wash.
    pub steel_soft: Color,

    /// Destructive signal.
    pub danger: Color,
    /// Destructive text on dark.
    pub danger_ink: Color,
    /// Soft destructive wash.
    pub danger_soft: Color,
    /// Recording / warning signal.
    pub warning: Color,
    /// Soft warning wash.
    pub warning_soft: Color,
    /// Success signal.
    pub success: Color,
    /// Soft success wash.
    pub success_soft: Color,
    /// Informational signal.
    pub info: Color,

    /// Screen track lane fill.
    pub lane_screen: Color,
    /// Webcam track lane fill.
    pub lane_webcam: Color,
    /// Audio track lane fill.
    pub lane_audio: Color,
}

fn css(value: &str) -> Color {
    // Every value below is compile-time CSS; a malformed one falls back to transparent.
    hex(value).unwrap_or_default()
}

/// The one palette instance.
pub static PALETTE: LazyLock<Palette> = LazyLock::new(|| Palette {
    canvas: css("#080807"),
    surface: css("#0c0c0b"),
    panel: css("#10100f"),
    panel_raised: css("#151513"),
    raised: css("#1b1b18"),
    hover: css("#22221f"),
    overlay: css("#262521"),
    field: css("#0a0a09"),
    sunken: css("#090908"),
    skeleton: css("#171715"),
    scrim: css("#050504cc"),

    line: css("#ffffff0f"),
    line_strong: css("#ffffff1c"),
    line_control: css("#6b6459"),
    line_accent: css("#a9bcc93d"),

    ink: css("#f2efe9"),
    muted: css("#ada79d"),
    faint: css("#827c72"),
    ghost: css("#5a544b"),

    bone: css("#e9e4d8"),
    bone_hover: css("#f4f0e6"),
    bone_ink: css("#141310"),

    steel: css("#a9bcc9"),
    steel_bright: css("#c4d4de"),
    steel_dim: css("#8598a6"),
    steel_ink: css("#0b1014"),
    steel_soft: css("#a9bcc91f"),

    danger: css("#c97a6b"),
    danger_ink: css("#e0a396"),
    danger_soft: css("#c97a6b1f"),
    warning: css("#c9a25f"),
    warning_soft: css("#c9a25f1f"),
    success: css("#8fae96"),
    success_soft: css("#8fae961f"),
    info: css("#93a9b8"),

    lane_screen: css("#1a2327"),
    lane_webcam: css("#26221b"),
    lane_audio: css("#1a2123"),
});

/// Returns the palette.
pub fn palette() -> &'static Palette {
    &PALETTE
}

/// Fixed shell geometry in points, matching the PWA.
pub mod metrics {
    /// Header height.
    pub const HEADER_H: f32 = 48.0;
    /// Status bar height.
    pub const STATUS_H: f32 = 24.0;
    /// Collapsed panel rail width.
    pub const RAIL_W: f32 = 40.0;
    /// Media panel default width.
    pub const MEDIA_W: f32 = 248.0;
    /// Media panel minimum width.
    pub const MEDIA_MIN: f32 = 224.0;
    /// Media panel maximum width.
    pub const MEDIA_MAX: f32 = 320.0;
    /// Inspector default width.
    pub const INSPECTOR_W: f32 = 288.0;
    /// Inspector minimum width.
    pub const INSPECTOR_MIN: f32 = 264.0;
    /// Inspector maximum width.
    pub const INSPECTOR_MAX: f32 = 360.0;
    /// Timeline default height.
    pub const TIMELINE_H: f32 = 224.0;
    /// Timeline minimum height.
    pub const TIMELINE_MIN: f32 = 168.0;
    /// Timeline maximum height.
    pub const TIMELINE_MAX: f32 = 520.0;
    /// Splitter hit thickness.
    pub const SPLITTER: f32 = 5.0;
}

/// Shared motion presets: quick with a touch of settle.
pub mod motion {
    use rune::Spring;

    /// Panel collapse and hover.
    pub const PANEL: Spring = Spring::new(0.28, 0.06);
    /// Buttons and toggles.
    pub const CONTROL: Spring = Spring::new(0.2, 0.0);
    /// Entering overlays.
    pub const OVERLAY: Spring = Spring::new(0.26, 0.12);
}
