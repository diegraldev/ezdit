//! Canonical keyboard shortcut map and display formatting.

use serde::{Deserialize, Serialize};

/// Platform family used to pick display glyphs.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ShortcutPlatform {
    /// macOS / iOS: ⌘, ⇧, ⌥.
    Mac,
    /// Everything else: Ctrl, Shift, Alt.
    Other,
}

/// One shortcut row.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutItem {
    pub keys: Vec<String>,
    pub label: String,
}

/// A group of shortcut rows.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutGroup {
    pub title: String,
    pub items: Vec<ShortcutItem>,
}

fn item(keys: &[&str], label: &str) -> ShortcutItem {
    ShortcutItem {
        keys: keys.iter().map(|key| (*key).to_owned()).collect(),
        label: label.to_owned(),
    }
}

/// Canonical shortcut map. `Mod` renders as ⌘ on macOS and Ctrl elsewhere.
#[must_use]
pub fn shortcut_groups() -> Vec<ShortcutGroup> {
    vec![
        ShortcutGroup {
            title: "Playback".to_owned(),
            items: vec![
                item(&["Space"], "Play / pause"),
                item(&["J"], "Step back one second"),
                item(&["K"], "Pause"),
                item(&["L"], "Play forward"),
                item(&["←", "→"], "Step one frame"),
                item(&["Shift", "←", "→"], "Step one second"),
                item(&["Home", "End"], "Jump to start / end"),
            ],
        },
        ShortcutGroup {
            title: "Editing".to_owned(),
            items: vec![
                item(&["S"], "Split clip at playhead"),
                item(&["Del"], "Delete selected clip"),
                item(&["M"], "Mute / unmute clip"),
                item(&["Esc"], "Deselect"),
                item(&["Mod", "Z"], "Undo"),
                item(&["Mod", "Shift", "Z"], "Redo"),
            ],
        },
        ShortcutGroup {
            title: "Project".to_owned(),
            items: vec![
                item(&["I"], "Import media"),
                item(&["Mod", "E"], "Export MP4"),
                item(&["?"], "Show this cheatsheet"),
                item(&["Enter"], "Commit a numeric field"),
                item(&["Shift"], "Scrub values ×10"),
                item(&["Alt"], "Scrub values ÷10"),
            ],
        },
    ]
}

/// Detects the platform family from the host OS.
#[must_use]
pub fn detect_platform() -> ShortcutPlatform {
    detect_platform_from(&format!(
        "{} {}",
        std::env::consts::OS,
        std::env::consts::ARCH
    ))
}

/// Detects the platform family from a user-agent or platform string.
#[must_use]
pub fn detect_platform_from(source: &str) -> ShortcutPlatform {
    let lower = source.to_ascii_lowercase();
    if ["mac", "iphone", "ipad", "ipod"]
        .iter()
        .any(|needle| lower.contains(needle))
    {
        ShortcutPlatform::Mac
    } else {
        ShortcutPlatform::Other
    }
}

/// Turns shortcut tokens into display caps.
#[must_use]
pub fn format_shortcut(keys: &[String], platform: ShortcutPlatform) -> Vec<String> {
    keys.iter()
        .map(|key| {
            let mapped = match (platform, key.as_str()) {
                (ShortcutPlatform::Mac, "Mod") => "⌘",
                (ShortcutPlatform::Mac, "Shift") => "⇧",
                (ShortcutPlatform::Mac, "Alt") => "⌥",
                (ShortcutPlatform::Mac, "Del") => "⌫",
                (ShortcutPlatform::Mac, "Enter") => "↵",
                (ShortcutPlatform::Other, "Mod") => "Ctrl",
                (ShortcutPlatform::Other, "Shift") => "Shift",
                (ShortcutPlatform::Other, "Alt") => "Alt",
                (ShortcutPlatform::Other, "Del") => "Del",
                (ShortcutPlatform::Other, "Enter") => "Enter",
                _ => return key.clone(),
            };
            mapped.to_owned()
        })
        .collect()
}

/// Joined shortcut label for tooltips.
#[must_use]
pub fn shortcut_label(keys: &[String], platform: ShortcutPlatform) -> String {
    let separator = if platform == ShortcutPlatform::Mac {
        ""
    } else {
        "+"
    };
    format_shortcut(keys, platform).join(separator)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_has_the_three_named_groups() {
        let groups = shortcut_groups();
        let titles: Vec<&str> = groups.iter().map(|group| group.title.as_str()).collect();
        assert_eq!(titles, ["Playback", "Editing", "Project"]);
        assert!(groups.iter().all(|group| !group.items.is_empty()));
    }

    #[test]
    fn mac_uses_glyphs_and_other_uses_words() {
        let keys = vec!["Mod".to_owned(), "Shift".to_owned(), "Z".to_owned()];
        assert_eq!(
            format_shortcut(&keys, ShortcutPlatform::Mac),
            ["⌘", "⇧", "Z"]
        );
        assert_eq!(
            format_shortcut(&keys, ShortcutPlatform::Other),
            ["Ctrl", "Shift", "Z"]
        );
        assert_eq!(shortcut_label(&keys, ShortcutPlatform::Mac), "⌘⇧Z");
        assert_eq!(
            shortcut_label(&keys, ShortcutPlatform::Other),
            "Ctrl+Shift+Z"
        );
    }

    #[test]
    fn platform_detection_reads_ua_strings() {
        assert_eq!(
            detect_platform_from("MacIntel Mozilla/5.0"),
            ShortcutPlatform::Mac
        );
        assert_eq!(
            detect_platform_from("Linux x86_64"),
            ShortcutPlatform::Other
        );
    }
}
