//! Permission onboarding cards.
//!
//! A first recording needs screen capture, a microphone and — for cursor and keystroke capture —
//! accessibility input. Each card states the one platform path that grants it, so nobody has to
//! guess between a browser permission prompt and an OS settings pane. Cards are plain data; the
//! shell opens the settings pane and reports back with [`Onboarding::granted`].

use rune::tok::TextStyle;
use rune::{Color, El, col, el, icon, row, text};

use crate::icons;
use crate::recorder::state::Platform;
use crate::theme::palette;
use crate::ui::{self, Size, Variant};

/// A permission the recorder can need.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Permission {
    /// Capture the screen or a window.
    Screen,
    /// Record the microphone.
    Microphone,
    /// Record the webcam.
    Camera,
    /// Observe global pointer and keyboard input.
    InputMonitoring,
    /// Record desktop audio through a loopback device.
    SystemAudio,
}

impl Permission {
    /// Every permission, in onboarding order.
    pub const ALL: [Self; 5] = [
        Self::Screen,
        Self::Microphone,
        Self::Camera,
        Self::InputMonitoring,
        Self::SystemAudio,
    ];

    /// Card title.
    #[must_use]
    pub fn title(self) -> &'static str {
        match self {
            Self::Screen => "Screen recording",
            Self::Microphone => "Microphone",
            Self::Camera => "Camera",
            Self::InputMonitoring => "Cursor & keystrokes",
            Self::SystemAudio => "System audio",
        }
    }

    /// One sentence on why the recorder needs it.
    #[must_use]
    pub fn purpose(self) -> &'static str {
        match self {
            Self::Screen => "Records the screen or a single window for the edit.",
            Self::Microphone => "Adds narration and room audio to the take.",
            Self::Camera => "Records a webcam layer for the picture-in-picture bubble.",
            Self::InputMonitoring => "Places zooms and clicks from the real pointer path.",
            Self::SystemAudio => "Captures the sound playing on this device.",
        }
    }

    /// The settings path that grants it.
    #[must_use]
    pub fn fix(self, platform: Platform) -> &'static str {
        match (self, platform) {
            (Self::Screen, Platform::MacOs) => {
                "System Settings → Privacy & Security → Screen Recording, then enable ezdit."
            }
            (Self::Screen, Platform::Windows) => {
                "Windows asks once per take; choose the screen and allow capture."
            }
            (Self::Screen, Platform::LinuxX11) => {
                "X11 captures without a prompt; pick a display or window in the picker."
            }
            (Self::Screen, Platform::LinuxWayland) => {
                "Approve the PipeWire share dialog and pick the monitor or window."
            }
            (Self::Microphone, Platform::MacOs) => {
                "System Settings → Privacy & Security → Microphone, then enable ezdit."
            }
            (Self::Microphone, Platform::Windows) => {
                "Settings → Privacy & security → Microphone, then allow desktop apps."
            }
            (Self::Microphone, Platform::LinuxX11 | Platform::LinuxWayland) => {
                "Pick the input in the Audio section of your sound settings."
            }
            (Self::Camera, Platform::MacOs) => {
                "System Settings → Privacy & Security → Camera, then enable ezdit."
            }
            (Self::Camera, Platform::Windows) => {
                "Settings → Privacy & security → Camera, then allow desktop apps."
            }
            (Self::Camera, Platform::LinuxX11 | Platform::LinuxWayland) => {
                "Connect the camera and pick it in the Camera dropdown."
            }
            (Self::InputMonitoring, Platform::MacOs) => {
                "System Settings → Privacy & Security → Accessibility, then enable ezdit."
            }
            (Self::InputMonitoring, Platform::Windows) => {
                "Windows records input without a prompt; ezdit hooks it only while recording."
            }
            (Self::InputMonitoring, Platform::LinuxX11) => {
                "X11 exposes input to the app while a take is running."
            }
            (Self::InputMonitoring, Platform::LinuxWayland) => {
                "Add your user to the input group and keep the cursor visible for pointer vision."
            }
            (Self::SystemAudio, Platform::MacOs) => {
                "Install a loopback driver such as BlackHole, then pick it as the audio input."
            }
            (Self::SystemAudio, Platform::Windows) => {
                "WASAPI loopback works out of the box; pick the output device in the dropdown."
            }
            (Self::SystemAudio, Platform::LinuxX11 | Platform::LinuxWayland) => {
                "Pick a monitor source in the System audio dropdown, or share it with the screen."
            }
        }
    }
}

/// Where a permission stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PermissionState {
    /// Granted and ready.
    Granted,
    /// The OS will prompt on first use.
    Prompt,
    /// The user must change an OS setting.
    Missing,
    /// The platform cannot provide it.
    Unsupported,
}

impl PermissionState {
    /// Badge text.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Granted => "Ready",
            Self::Prompt => "Asked on start",
            Self::Missing => "Action needed",
            Self::Unsupported => "Unavailable",
        }
    }

    /// Badge tone.
    #[must_use]
    pub fn tone(self) -> Color {
        match self {
            Self::Granted => palette().success,
            Self::Prompt => palette().steel,
            Self::Missing => palette().warning,
            Self::Unsupported => palette().faint,
        }
    }

    /// Whether the card offers a setup button.
    #[must_use]
    pub fn needs_action(self) -> bool {
        matches!(self, Self::Missing)
    }
}

/// One permission row.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PermissionCard {
    /// Which permission.
    pub permission: Permission,
    /// Where it stands.
    pub state: PermissionState,
}

/// Onboarding progress for the recorder.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Onboarding {
    /// Cards in display order.
    pub cards: Vec<PermissionCard>,
    /// The user hid the cards for this session.
    pub dismissed: bool,
}

impl Onboarding {
    /// Builds the platform checklist with everything still ungranted.
    #[must_use]
    pub fn for_platform(platform: Platform) -> Self {
        let state = |permission: Permission| match permission {
            Permission::Screen => match platform {
                Platform::Windows | Platform::LinuxX11 => PermissionState::Granted,
                Platform::MacOs | Platform::LinuxWayland => PermissionState::Missing,
            },
            Permission::Microphone | Permission::Camera => PermissionState::Prompt,
            Permission::InputMonitoring => match platform {
                Platform::MacOs | Platform::LinuxWayland => PermissionState::Missing,
                Platform::Windows | Platform::LinuxX11 => PermissionState::Granted,
            },
            Permission::SystemAudio => match platform {
                Platform::Windows => PermissionState::Granted,
                Platform::MacOs => PermissionState::Missing,
                Platform::LinuxX11 | Platform::LinuxWayland => PermissionState::Prompt,
            },
        };
        Self {
            cards: Permission::ALL
                .into_iter()
                .map(|permission| PermissionCard {
                    permission,
                    state: state(permission),
                })
                .collect(),
            dismissed: false,
        }
    }

    /// Whether the onboarding should show.
    #[must_use]
    pub fn is_visible(&self) -> bool {
        !self.dismissed && self.cards.iter().any(|card| card.state.needs_action())
    }

    /// Permission kinds still needing attention.
    #[must_use]
    pub fn outstanding(&self) -> Vec<Permission> {
        self.cards
            .iter()
            .filter(|card| card.state.needs_action())
            .map(|card| card.permission)
            .collect()
    }

    /// Marks a permission granted, as reported by the shell after it returns from settings.
    pub fn granted(&mut self, permission: Permission) {
        if let Some(card) = self
            .cards
            .iter_mut()
            .find(|card| card.permission == permission)
        {
            card.state = PermissionState::Granted;
        }
    }

    /// Marks a permission missing, e.g. after capture reported a denial.
    pub fn denied(&mut self, permission: Permission) {
        if let Some(card) = self
            .cards
            .iter_mut()
            .find(|card| card.permission == permission)
        {
            card.state = PermissionState::Missing;
        }
        self.dismissed = false;
    }

    /// Hides the cards for this session.
    pub fn dismiss(&mut self) {
        self.dismissed = true;
    }
}

fn permission_icon(permission: Permission) -> &'static rune::text::Icon {
    match permission {
        Permission::Screen => &icons::Monitor,
        Permission::Microphone => &icons::Mic,
        Permission::Camera => &icons::Video,
        Permission::InputMonitoring => &icons::Keyboard,
        Permission::SystemAudio => &icons::Volume,
    }
}

/// One onboarding card. The button asks the shell to open the platform settings pane.
pub fn card<S: 'static>(
    card: PermissionCard,
    platform: Platform,
    on_open: impl Fn(&mut S, Permission) + 'static,
) -> El {
    let p = palette();
    let body = col()
        .w_full()
        .gap(3.0)
        .child(
            row()
                .w_full()
                .items_center()
                .gap(7.0)
                .child(
                    text(card.permission.title())
                        .font(TextStyle::new(12.0, 560.0))
                        .color(p.ink),
                )
                .child(ui::badge(card.state.label(), card.state.tone())),
        )
        .child(
            text(card.permission.purpose())
                .font(TextStyle::new(10.5, 430.0))
                .color(p.muted)
                .wrap(),
        )
        .child(
            text(card.permission.fix(platform))
                .font(TextStyle::new(10.0, 430.0))
                .color(p.faint)
                .wrap(),
        );
    let actions = row().items_center().gap(6.0);
    let actions = if card.state.needs_action() {
        actions.child(ui::button_with_icon(
            &icons::Settings,
            "Open settings",
            Variant::Secondary,
            Size::Sm,
            move |s| on_open(s, card.permission),
        ))
    } else {
        actions
    };
    row()
        .key(format!("permission/{}", slug(card.permission)))
        .w_full()
        .padding(10.0)
        .gap(10.0)
        .radius(8.0)
        .fill(p.surface)
        .border(1.0, p.line)
        .child(
            el().size(26.0, 26.0)
                .radius(7.0)
                .items_center()
                .justify_center()
                .fill(card.state.tone().alpha(0.12))
                .child(icon(permission_icon(card.permission), 15.0).color(card.state.tone())),
        )
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(6.0)
                .child(body)
                .child(actions),
        )
}

fn slug(permission: Permission) -> &'static str {
    match permission {
        Permission::Screen => "screen",
        Permission::Microphone => "microphone",
        Permission::Camera => "camera",
        Permission::InputMonitoring => "input",
        Permission::SystemAudio => "system-audio",
    }
}

/// The onboarding column, or `None` when nothing is outstanding or it was dismissed.
pub fn view<S: 'static>(
    onboarding: &Onboarding,
    platform: Platform,
    on_open: impl Fn(&mut S, Permission) + 'static,
    on_dismiss: fn(&mut S),
) -> Option<El> {
    if !onboarding.is_visible() {
        return None;
    }
    let p = palette();
    let on_open = std::rc::Rc::new(on_open);
    let outstanding = onboarding.outstanding().len();
    let mut column = col()
        .key("recorder/onboarding")
        .w_full()
        .gap(8.0)
        .padding(12.0)
        .radius(10.0)
        .fill(p.panel_raised)
        .border(1.0, p.line_strong)
        .child(
            row()
                .w_full()
                .items_center()
                .justify_between()
                .child(
                    col().gap(2.0).child(
                        text("Before you record")
                            .font(TextStyle::new(12.5, 580.0))
                            .color(p.ink),
                    ),
                )
                .child(ui::badge(
                    format!("{outstanding} left"),
                    if outstanding > 0 {
                        p.warning
                    } else {
                        p.success
                    },
                )),
        );
    for card_state in &onboarding.cards {
        if card_state.state.needs_action() {
            let open = std::rc::Rc::clone(&on_open);
            column = column.child(card(*card_state, platform, move |s, permission| {
                open(s, permission);
            }));
        }
    }
    column = column.child(row().w_full().justify_end().child(ui::button(
        "Record anyway",
        Variant::Ghost,
        Size::Sm,
        on_dismiss,
    )));
    Some(column)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mac_onboarding_lists_screen_and_accessibility() {
        let onboarding = Onboarding::for_platform(Platform::MacOs);
        let outstanding = onboarding.outstanding();
        assert!(outstanding.contains(&Permission::Screen));
        assert!(outstanding.contains(&Permission::InputMonitoring));
        assert_eq!(onboarding.cards[1].state, PermissionState::Prompt);
        assert!(!onboarding.outstanding().contains(&Permission::Microphone));
    }

    #[test]
    fn granting_clears_a_card() {
        let mut onboarding = Onboarding::for_platform(Platform::MacOs);
        onboarding.granted(Permission::Screen);
        assert!(!onboarding.outstanding().contains(&Permission::Screen));
    }

    #[test]
    fn denying_brings_the_cards_back() {
        let mut onboarding = Onboarding::for_platform(Platform::Windows);
        onboarding.dismiss();
        assert!(!onboarding.is_visible());
        onboarding.denied(Permission::Microphone);
        assert!(onboarding.is_visible());
        assert_eq!(onboarding.cards[1].state, PermissionState::Missing);
    }

    #[test]
    fn every_platform_has_a_fix_for_every_permission() {
        for platform in [
            Platform::Windows,
            Platform::MacOs,
            Platform::LinuxX11,
            Platform::LinuxWayland,
        ] {
            for permission in Permission::ALL {
                assert!(
                    !permission.fix(platform).is_empty(),
                    "{permission:?} on {platform:?}"
                );
            }
        }
    }
}
