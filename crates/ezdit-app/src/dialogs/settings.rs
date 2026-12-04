//! The settings card: general, editing and export preferences.
//!
//! Values are plain data so the app can persist them and the headless tests can assert them
//! without touching the real preference store. Theme switching is expressed as an intent; the
//! shell applies it and re-renders.

use rune::tok::TextStyle;
use rune::{El, col, el, row, text};

use crate::theme::palette;
use crate::ui::{self, Size, Variant};

use super::common;
use super::common::keyed;

/// A boolean preference.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Setting {
    /// Write the project to disk after every edit.
    Autosave,
    /// Ask before deleting a project.
    ConfirmDelete,
    /// Show title/action-safe guides over the preview.
    SafeMargins,
    /// Apply motion blur on export.
    MotionBlur,
    /// Burn caption text into the export.
    BurnCaptions,
}

/// The saved preferences shown by the card.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Preferences {
    /// Autosave after each edit.
    pub autosave: bool,
    /// Confirm destructive project actions.
    pub confirm_delete: bool,
    /// Safe-margin guides.
    pub safe_margins: bool,
    /// Export motion blur.
    pub motion_blur: bool,
    /// Burn captions into the export.
    pub burn_captions: bool,
    /// Theme index: 0 dark, 1 dim, 2 follow system.
    pub theme: usize,
    /// Default export frame rate: 30 or 60.
    pub default_fps: usize,
    /// Default export quality, 0–100.
    pub quality: f32,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            autosave: true,
            confirm_delete: true,
            safe_margins: false,
            motion_blur: false,
            burn_captions: true,
            theme: 0,
            default_fps: 1,
            quality: 80.0,
        }
    }
}

/// The three tabs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Tab {
    /// Appearance and project behaviour.
    #[default]
    General,
    /// Timeline and preview helpers.
    Editing,
    /// Export defaults.
    Export,
}

impl Tab {
    /// Tab label.
    pub fn label(self) -> &'static str {
        match self {
            Self::General => "General",
            Self::Editing => "Editing",
            Self::Export => "Export",
        }
    }
}

/// Everything the settings card reads.
pub struct SettingsState {
    /// Whether the card is mounted.
    pub open: bool,
    /// Selected tab.
    pub tab: Tab,
    /// Current preferences.
    pub preferences: Preferences,
}

impl SettingsState {
    /// A card with the given preferences.
    pub fn new(preferences: Preferences) -> Self {
        Self {
            open: false,
            tab: Tab::General,
            preferences,
        }
    }

    /// Opens the card, remembering the section it was left on.
    pub fn open(&mut self) {
        self.open = true;
    }

    /// Applies a settings message.
    pub fn apply(&mut self, msg: Msg) {
        match msg {
            Msg::SelectTab(index) => {
                self.tab = match index {
                    1 => Tab::Editing,
                    2 => Tab::Export,
                    _ => Tab::General,
                };
            }
            Msg::Toggle(setting) => {
                let preferences = &mut self.preferences;
                match setting {
                    Setting::Autosave => preferences.autosave = !preferences.autosave,
                    Setting::ConfirmDelete => {
                        preferences.confirm_delete = !preferences.confirm_delete
                    }
                    Setting::SafeMargins => preferences.safe_margins = !preferences.safe_margins,
                    Setting::MotionBlur => preferences.motion_blur = !preferences.motion_blur,
                    Setting::BurnCaptions => preferences.burn_captions = !preferences.burn_captions,
                }
            }
            Msg::SelectTheme(index) => self.preferences.theme = index.min(2),
            Msg::SelectFps(index) => self.preferences.default_fps = index.min(1),
            Msg::Quality(value) => self.preferences.quality = value.clamp(0.0, 100.0),
        }
    }
}

impl Default for SettingsState {
    fn default() -> Self {
        Self::new(Preferences::default())
    }
}

/// User intent from the settings card.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Msg {
    /// Pick a tab.
    SelectTab(usize),
    /// Flip a boolean preference.
    Toggle(Setting),
    /// Pick a theme.
    SelectTheme(usize),
    /// Pick the default export frame rate.
    SelectFps(usize),
    /// Set the default export quality.
    Quality(f32),
}

/// Renders the card. `None` while closed.
pub fn view<S: 'static>(
    state: &SettingsState,
    close: fn(&mut S),
    on: impl Fn(&mut S, Msg) + Clone + 'static,
) -> Option<El> {
    if !state.open {
        return None;
    }
    let tab_handler = on.clone();
    let tabs = ui::segmented(
        &["General", "Editing", "Export"],
        match state.tab {
            Tab::General => 0,
            Tab::Editing => 1,
            Tab::Export => 2,
        },
        move |s, index| tab_handler(s, Msg::SelectTab(index)),
    );

    let content = match state.tab {
        Tab::General => general_body(state, &on),
        Tab::Editing => editing_body(state, &on),
        Tab::Export => export_body(state, &on),
    };

    let body = col().w_full().gap(14.0).child(tabs).child(content);
    ui::dialog(true, "Settings", 560.0, body, Some(footer(close)), close)
}

fn toggle<S: 'static>(
    label: &'static str,
    checked: bool,
    on: &(impl Fn(&mut S, Msg) + Clone + 'static),
    setting: Setting,
) -> El {
    let handler = on.clone();
    col()
        .w_full()
        .gap(3.0)
        .child(ui::toggle(label, checked, move |s, _| {
            handler(s, Msg::Toggle(setting))
        }))
}

fn choice_row<S: 'static>(
    id: &'static str,
    labels: &[(&'static str, &'static str)],
    selected: usize,
    on: &(impl Fn(&mut S, Msg) + Clone + 'static),
    message: fn(usize) -> Msg,
) -> El {
    let mut row_el = row().w_full().gap(6.0);
    for (index, (title, hint)) in labels.iter().enumerate() {
        let handler = on.clone();
        row_el = row_el.child(common::option_tile(
            format!("{id}/{index}"),
            *title,
            *hint,
            index == selected,
            true,
            move |s| handler(s, message(index)),
        ));
    }
    row_el
}

fn general_body<S: 'static>(
    state: &SettingsState,
    on: &(impl Fn(&mut S, Msg) + Clone + 'static),
) -> El {
    let p = palette();
    col()
        .w_full()
        .gap(14.0)
        .child(common::section("Appearance"))
        .child(choice_row(
            "settings/theme",
            &[
                ("Dark", "The default bone-on-black theme"),
                ("Dim", "Lower contrast for dark rooms"),
                ("System", "Follow the OS appearance"),
            ],
            state.preferences.theme,
            on,
            Msg::SelectTheme,
        ))
        .child(ui::hairline())
        .child(common::section("Project"))
        .child(toggle(
            "Autosave",
            state.preferences.autosave,
            on,
            Setting::Autosave,
        ))
        .child(
            text("Save the project after every edit. Undo history is kept per session.")
                .font(TextStyle::new(10.0, 430.0))
                .color(p.faint),
        )
        .child(toggle(
            "Confirm before deleting",
            state.preferences.confirm_delete,
            on,
            Setting::ConfirmDelete,
        ))
}

fn editing_body<S: 'static>(
    state: &SettingsState,
    on: &(impl Fn(&mut S, Msg) + Clone + 'static),
) -> El {
    let p = palette();
    col()
        .w_full()
        .gap(14.0)
        .child(common::section("Preview"))
        .child(toggle(
            "Safe margins",
            state.preferences.safe_margins,
            on,
            Setting::SafeMargins,
        ))
        .child(
            text("Show title and action-safe guides over the preview, as broadcast tools do.")
                .font(TextStyle::new(10.0, 430.0))
                .color(p.faint),
        )
        .child(common::note(
            "Timeline edits use one undo entry per action. Drag gestures coalesce into a single \
             entry until you release.",
        ))
}

fn export_body<S: 'static>(
    state: &SettingsState,
    on: &(impl Fn(&mut S, Msg) + Clone + 'static),
) -> El {
    let p = palette();
    let quality_handler = on.clone();
    col()
        .w_full()
        .gap(14.0)
        .child(common::section("Encoding"))
        .child(toggle(
            "Burn captions into the export",
            state.preferences.burn_captions,
            on,
            Setting::BurnCaptions,
        ))
        .child(toggle(
            "Motion blur",
            state.preferences.motion_blur,
            on,
            Setting::MotionBlur,
        ))
        .child(common::section("Frame rate"))
        .child(choice_row(
            "settings/fps",
            &[("30 fps", "Smaller files"), ("60 fps", "Smoother motion")],
            state.preferences.default_fps,
            on,
            Msg::SelectFps,
        ))
        .child(
            row()
                .w_full()
                .justify_between()
                .child(common::section("Default quality"))
                .child(
                    text(format!("{:.0}", state.preferences.quality))
                        .font(TextStyle::new(11.0, 480.0).mono())
                        .color(p.ink),
                ),
        )
        .child(ui::slider(
            "settings/quality",
            state.preferences.quality,
            40.0,
            100.0,
            move |s, value| quality_handler(s, Msg::Quality(value)),
        ))
}

fn footer<S: 'static>(close: fn(&mut S)) -> El {
    let p = palette();
    row()
        .w_full()
        .items_center()
        .gap(8.0)
        .child(
            text("Preferences are stored on this device.")
                .font(TextStyle::new(10.0, 430.0))
                .color(p.faint),
        )
        .child(el().grow(1.0))
        .child(keyed(
            "settings/done",
            ui::button("Done", Variant::Primary, Size::Sm, close),
        ))
}

#[cfg(test)]
mod tests {
    use rune::{Cx, Env, Runtime, el};

    use super::*;

    struct Harness {
        settings: SettingsState,
    }

    fn close(state: &mut Harness) {
        state.settings.open = false;
    }

    fn view(state: &Harness, _cx: &mut Cx<Harness>) -> El {
        let mut root = el().w_full().h_full().fill(palette().canvas);
        if let Some(dialog) = super::view(&state.settings, close, |s, msg| {
            s.settings.apply(msg);
        }) {
            root = root.child(dialog);
        }
        root
    }

    fn runtime() -> Runtime<Harness> {
        let mut settings = SettingsState::default();
        settings.open();
        let mut rt = Runtime::new(
            Harness { settings },
            view,
            (900.0, 700.0),
            Env::new(true, 1.0),
        );
        rt.frame(0.0);
        rt
    }

    fn tap(rt: &mut Runtime<Harness>, key: &str) {
        let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is laid out"));
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
        rt.frame(0.2);
    }

    #[test]
    fn general_tab_opens_with_theme_and_toggles() {
        let mut rt = runtime();
        assert!(rt.find("dialog/Settings").is_some());
        assert!(rt.find("settings/theme/0").is_some());
        assert!(rt.find("toggle/Autosave").is_some());

        tap(&mut rt, "toggle/Autosave");
        assert!(!rt.state.settings.preferences.autosave);

        tap(&mut rt, "settings/theme/1");
        assert_eq!(rt.state.settings.preferences.theme, 1);
    }

    #[test]
    fn editing_tab_toggles_safe_margins() {
        let mut rt = runtime();
        tap(&mut rt, "segment/1");
        assert_eq!(rt.state.settings.tab, Tab::Editing);
        assert!(rt.find("toggle/Safe margins").is_some());
        tap(&mut rt, "toggle/Safe margins");
        assert!(rt.state.settings.preferences.safe_margins);
    }

    #[test]
    fn export_tab_sets_fps_and_quality() {
        let mut rt = runtime();
        tap(&mut rt, "segment/2");
        assert_eq!(rt.state.settings.tab, Tab::Export);
        assert!(rt.find("settings/fps/0").is_some());
        tap(&mut rt, "settings/fps/0");
        assert_eq!(rt.state.settings.preferences.default_fps, 0);
        assert!(rt.find("settings/quality").is_some());
    }

    #[test]
    fn done_closes_the_card() {
        let mut rt = runtime();
        tap(&mut rt, "settings/done");
        assert!(!rt.state.settings.open);
    }
}
