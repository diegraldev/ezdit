//! Project loading: stepwise migrations plus defensive normalisation.
//!
//! Mirrors `src/state/migrations.ts`. Stored JSON is upgraded to [`crate::PROJECT_VERSION`], every
//! missing field receives the reference default and unknown fields survive so a file written by a
//! newer build can still round-trip. [`ProjectLoadError`] messages are safe to show in the UI.

use crate::PROJECT_VERSION;
use crate::schema::{Easing, Project, TrackKind};
use crate::time;
use serde_json::{Map, Value};

/// Error returned when stored or imported JSON cannot become a valid project.
///
/// `Display` is one actionable sentence, ready for a toast or an error dialog.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct ProjectLoadError {
    message: String,
}

impl ProjectLoadError {
    /// Creates a load error with a user-readable message.
    #[must_use]
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }

    /// Returns the message shown to the user.
    #[must_use]
    pub fn message(&self) -> &str {
        &self.message
    }
}

const NOT_A_PROJECT: &str = "This file does not contain an ezdit project.";
const BAD_VERSION: &str = "This project file is damaged: its format version is invalid.";
const NEWER_VERSION: &str =
    "This project was created with a newer version of ezdit. Update the app to open it.";
const BAD_UPGRADE: &str = "This project could not be upgraded to the current format.";
const BAD_JSON: &str = "This project file is not valid JSON and cannot be opened.";
const BAD_FIELDS: &str = "This project file is damaged: some fields could not be read.";

const CLIP_KINDS: [&str; 5] = ["screen", "webcam", "video", "image", "audio"];
const EASINGS: [&str; 2] = ["linear", "easeInOut"];
const BACKGROUND_TYPES: [&str; 4] = ["gradient", "color", "image", "video"];
const CURSOR_STYLES: [&str; 3] = ["precise", "soft", "outline"];
const KEYSTROKE_KINDS: [&str; 3] = ["shortcut", "typing", "key"];
const KEYSTROKE_POSITIONS: [&str; 5] = [
    "bottom-left",
    "bottom-center",
    "bottom-right",
    "top-left",
    "top-right",
];

/// Returns the format version stored in a raw project, or `None` when it is not a valid version.
///
/// A document without a `version` key is treated as version `0`, matching the reference.
#[must_use]
pub fn project_version(raw: &Value) -> Option<u32> {
    let map = raw.as_object()?;
    version_of(map)
}

fn version_of(map: &Map<String, Value>) -> Option<u32> {
    match map.get("version") {
        None => Some(0),
        Some(value) => version_number(value),
    }
}

fn version_number(value: &Value) -> Option<u32> {
    let number = value.as_f64()?;
    if !number.is_finite() || number.fract() != 0.0 || number < 0.0 {
        return None;
    }
    if number > f64::from(u32::MAX) {
        return None;
    }
    Some(number as u32)
}

/// Upgrades any stored project JSON to the current schema.
///
/// Unknown fields are preserved and missing fields receive defaults. Returns a user-readable
/// [`ProjectLoadError`] when the data is damaged or was written by a newer app version.
pub fn migrate_project(raw: &Value) -> Result<Project, ProjectLoadError> {
    let Some(map) = raw.as_object() else {
        return Err(ProjectLoadError::new(NOT_A_PROJECT));
    };
    let raw_version = match map.get("version") {
        None => 0.0,
        Some(value) => value
            .as_f64()
            .ok_or_else(|| ProjectLoadError::new(BAD_VERSION))?,
    };
    if !raw_version.is_finite() || raw_version.fract() != 0.0 || raw_version < 0.0 {
        return Err(ProjectLoadError::new(BAD_VERSION));
    }
    let mut version = raw_version as u32;
    if version > PROJECT_VERSION {
        return Err(ProjectLoadError::new(NEWER_VERSION));
    }

    let mut working = map.clone();
    while version < PROJECT_VERSION {
        let Some(next) = migrate_step(version, &working) else {
            return Err(ProjectLoadError::new(format!(
                "This project uses an unsupported format (version {version}) that this build cannot open."
            )));
        };
        let next_version = version_of(&next).ok_or_else(|| ProjectLoadError::new(BAD_UPGRADE))?;
        if next_version <= version {
            return Err(ProjectLoadError::new(BAD_UPGRADE));
        }
        version = next_version;
        working = next;
    }

    normalize_project(&working)
}

/// Parses JSON before migrating; the message is safe to show in the UI.
pub fn migrate_project_json(json: &str) -> Result<Project, ProjectLoadError> {
    let parsed: Value = serde_json::from_str(json).map_err(|_| ProjectLoadError::new(BAD_JSON))?;
    migrate_project(&parsed)
}

/// Applies the step that upgrades `version` to the next format. Each step only bumps `version`;
/// additive fields stay absent so older files keep their exact shape.
fn migrate_step(version: u32, project: &Map<String, Value>) -> Option<Map<String, Value>> {
    let mut next = project.clone();
    match version {
        0 => {
            next.insert("version".to_owned(), Value::from(1));
            Some(next)
        }
        1 => {
            next.insert("version".to_owned(), Value::from(2));
            Some(next)
        }
        _ => None,
    }
}

fn normalize_project(raw: &Map<String, Value>) -> Result<Project, ProjectLoadError> {
    let now = time::now_iso8601();
    let canvas_raw = record(raw.get("canvas"));
    let canvas_width = number(canvas_raw.and_then(|map| map.get("width")), 1_920.0).max(1.0);
    let canvas_height = number(canvas_raw.and_then(|map| map.get("height")), 1_080.0).max(1.0);
    let canvas = {
        let mut out = Map::new();
        out.insert("width".to_owned(), Value::from(canvas_width as u32));
        out.insert("height".to_owned(), Value::from(canvas_height as u32));
        out.insert(
            "fps".to_owned(),
            Value::from(clamp(
                number(canvas_raw.and_then(|map| map.get("fps")), 60.0),
                1.0,
                240.0,
            )),
        );
        out
    };

    let mut tracks: Vec<Value> = raw
        .get("tracks")
        .and_then(Value::as_array)
        .map(|tracks| {
            tracks
                .iter()
                .enumerate()
                .map(|(index, track)| normalize_track(track, index, canvas_width, canvas_height))
                .collect()
        })
        .unwrap_or_default();
    tracks.sort_by_key(|track| {
        if track_kind(track) == TrackKind::Video {
            0
        } else {
            1
        }
    });

    let mut captions: Vec<Value> = raw
        .get("captions")
        .and_then(Value::as_array)
        .map(|captions| {
            captions
                .iter()
                .filter_map(normalize_caption)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    sort_by_start(&mut captions);

    let mut keystrokes: Vec<Value> = raw
        .get("keystrokes")
        .and_then(Value::as_array)
        .map(|keystrokes| {
            keystrokes
                .iter()
                .filter_map(normalize_keystroke)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    sort_by_start(&mut keystrokes);

    let keystroke_style = normalize_keystroke_style(raw.get("keystrokeStyle"));

    let mut out = raw.clone();
    out.insert("version".to_owned(), Value::from(PROJECT_VERSION));
    out.insert(
        "id".to_owned(),
        Value::String(text(raw.get("id"), &crate::factory::fresh_id())),
    );
    out.insert(
        "name".to_owned(),
        Value::String(text(raw.get("name"), "Untitled project")),
    );
    out.insert(
        "createdAt".to_owned(),
        Value::String(text(raw.get("createdAt"), &now)),
    );
    out.insert(
        "updatedAt".to_owned(),
        Value::String(text(raw.get("updatedAt"), &now)),
    );
    out.insert("canvas".to_owned(), Value::Object(canvas));
    out.insert(
        "background".to_owned(),
        normalize_background(raw.get("background")),
    );
    out.insert("tracks".to_owned(), Value::Array(tracks));
    out.insert("captions".to_owned(), Value::Array(captions));
    out.insert("keystrokes".to_owned(), Value::Array(keystrokes));
    match keystroke_style {
        Some(style) => {
            out.insert("keystrokeStyle".to_owned(), style);
        }
        None => {
            out.remove("keystrokeStyle");
        }
    }

    serde_json::from_value(Value::Object(out)).map_err(|_| ProjectLoadError::new(BAD_FIELDS))
}

fn normalize_track(raw: &Value, index: usize, canvas_width: f64, canvas_height: f64) -> Value {
    let mut out = record(Some(raw)).cloned().unwrap_or_default();
    let kind = if out.get("kind").and_then(Value::as_str) == Some("audio") {
        TrackKind::Audio
    } else {
        TrackKind::Video
    };
    let mut clips: Vec<Value> = out
        .get("clips")
        .and_then(Value::as_array)
        .map(|clips| {
            clips
                .iter()
                .map(|clip| normalize_clip(clip, canvas_width, canvas_height))
                .collect()
        })
        .unwrap_or_default();
    sort_by_start(&mut clips);
    let default_name = match kind {
        TrackKind::Video => format!("Video {}", index + 1),
        TrackKind::Audio => format!("Audio {}", index + 1),
    };
    out.insert(
        "id".to_owned(),
        Value::String(text(out.get("id"), &crate::factory::fresh_id())),
    );
    out.insert(
        "kind".to_owned(),
        Value::String(
            if kind == TrackKind::Audio {
                "audio"
            } else {
                "video"
            }
            .to_owned(),
        ),
    );
    out.insert(
        "name".to_owned(),
        Value::String(text(out.get("name"), &default_name)),
    );
    out.insert(
        "muted".to_owned(),
        Value::Bool(flag(out.get("muted"), false)),
    );
    out.insert(
        "locked".to_owned(),
        Value::Bool(flag(out.get("locked"), false)),
    );
    out.insert("clips".to_owned(), Value::Array(clips));
    Value::Object(out)
}

fn normalize_clip(raw: &Value, canvas_width: f64, canvas_height: f64) -> Value {
    let mut out = record(Some(raw)).cloned().unwrap_or_default();
    let kind = match out.get("kind").and_then(Value::as_str) {
        Some(value) if CLIP_KINDS.contains(&value) => value.to_owned(),
        _ => "video".to_owned(),
    };
    let duration = number(out.get("duration"), 1.0).max(0.05);
    let keyframes_raw = record(out.get("keyframes"));
    let keyframes = normalize_keyframes(keyframes_raw);
    let crossfade = number(out.get("crossfade"), 0.0);
    let default_name = if kind == "audio" { "Audio" } else { "Clip" };

    out.insert(
        "id".to_owned(),
        Value::String(text(out.get("id"), &crate::factory::fresh_id())),
    );
    out.insert(
        "name".to_owned(),
        Value::String(text(out.get("name"), default_name)),
    );
    out.insert("kind".to_owned(), Value::String(kind.clone()));
    out.insert(
        "start".to_owned(),
        Value::from(number(out.get("start"), 0.0).max(0.0)),
    );
    out.insert("duration".to_owned(), Value::from(duration));
    out.insert(
        "sourceIn".to_owned(),
        Value::from(number(out.get("sourceIn"), 0.0).max(0.0)),
    );
    out.insert(
        "transform".to_owned(),
        normalize_transform(out.get("transform"), canvas_width, canvas_height),
    );
    out.insert("keyframes".to_owned(), keyframes);
    out.insert(
        "volume".to_owned(),
        Value::from(clamp(number(out.get("volume"), 1.0), 0.0, 1.0)),
    );
    out.insert(
        "fadeIn".to_owned(),
        Value::from(number(out.get("fadeIn"), 0.0).max(0.0)),
    );
    out.insert(
        "fadeOut".to_owned(),
        Value::from(number(out.get("fadeOut"), 0.0).max(0.0)),
    );
    out.insert(
        "videoFadeIn".to_owned(),
        Value::from(number(out.get("videoFadeIn"), 0.0).max(0.0)),
    );
    out.insert(
        "videoFadeOut".to_owned(),
        Value::from(number(out.get("videoFadeOut"), 0.0).max(0.0)),
    );
    out.insert(
        "muted".to_owned(),
        Value::Bool(flag(out.get("muted"), false)),
    );
    out.insert(
        "effects".to_owned(),
        normalize_effects(out.get("effects"), &kind),
    );

    match out.get("mediaId").and_then(Value::as_str) {
        Some(media_id) if !media_id.is_empty() => {
            out.insert("mediaId".to_owned(), Value::String(media_id.to_owned()));
        }
        _ => {
            out.remove("mediaId");
        }
    }
    if crossfade > 0.0 {
        out.insert("crossfade".to_owned(), Value::from(crossfade));
    } else {
        out.remove("crossfade");
    }
    Value::Object(out)
}

fn normalize_transform(raw: Option<&Value>, canvas_width: f64, canvas_height: f64) -> Value {
    let value = record(raw);
    let mut out = Map::new();
    out.insert(
        "x".to_owned(),
        Value::from(number(value.and_then(|map| map.get("x")), 0.0)),
    );
    out.insert(
        "y".to_owned(),
        Value::from(number(value.and_then(|map| map.get("y")), 0.0)),
    );
    out.insert(
        "width".to_owned(),
        Value::from(number(value.and_then(|map| map.get("width")), canvas_width).max(1.0)),
    );
    out.insert(
        "height".to_owned(),
        Value::from(number(value.and_then(|map| map.get("height")), canvas_height).max(1.0)),
    );
    out.insert(
        "scale".to_owned(),
        Value::from(number(value.and_then(|map| map.get("scale")), 1.0).max(0.01)),
    );
    out.insert(
        "rotation".to_owned(),
        Value::from(number(value.and_then(|map| map.get("rotation")), 0.0)),
    );
    out.insert(
        "opacity".to_owned(),
        Value::from(clamp(
            number(value.and_then(|map| map.get("opacity")), 1.0),
            0.0,
            1.0,
        )),
    );
    out.insert(
        "radius".to_owned(),
        Value::from(number(value.and_then(|map| map.get("radius")), 0.0).max(0.0)),
    );
    Value::Object(out)
}

fn normalize_effects(raw: Option<&Value>, kind: &str) -> Value {
    let value = record(raw);
    let mut out = Map::new();
    out.insert(
        "cursor".to_owned(),
        Value::Bool(flag(
            value.and_then(|map| map.get("cursor")),
            kind == "screen",
        )),
    );
    out.insert(
        "motionBlur".to_owned(),
        Value::from(clamp(
            number(value.and_then(|map| map.get("motionBlur")), 0.0),
            0.0,
            1.0,
        )),
    );
    if let Some(style) = value
        .and_then(|map| map.get("cursorStyle"))
        .and_then(Value::as_str)
        && CURSOR_STYLES.contains(&style)
    {
        out.insert("cursorStyle".to_owned(), Value::String(style.to_owned()));
    }
    let size = number(value.and_then(|map| map.get("cursorSize")), f64::NAN);
    if size.is_finite() {
        out.insert("cursorSize".to_owned(), Value::from(clamp(size, 0.2, 4.0)));
    }
    let idle_hide = number(value.and_then(|map| map.get("cursorIdleHide")), f64::NAN);
    if idle_hide.is_finite() {
        out.insert(
            "cursorIdleHide".to_owned(),
            Value::from(clamp(idle_hide, 0.1, 10.0)),
        );
    }
    Value::Object(out)
}

fn normalize_keyframes(raw: Option<&Map<String, Value>>) -> Value {
    let mut out = Map::new();
    if let Some(scale) = normalize_keyframe_list(raw.and_then(|map| map.get("scale"))) {
        out.insert("scale".to_owned(), scale);
    }
    if let Some(x) = normalize_keyframe_list(raw.and_then(|map| map.get("x"))) {
        out.insert("x".to_owned(), x);
    }
    if let Some(y) = normalize_keyframe_list(raw.and_then(|map| map.get("y"))) {
        out.insert("y".to_owned(), y);
    }
    Value::Object(out)
}

fn normalize_keyframe_list(raw: Option<&Value>) -> Option<Value> {
    let entries = raw?.as_array()?;
    let mut frames: Vec<(f64, f64, Option<Easing>)> = Vec::new();
    for entry in entries {
        let Some(entry) = entry.as_object() else {
            continue;
        };
        let time = number(entry.get("time"), f64::NAN);
        let value = number(entry.get("value"), f64::NAN);
        if !time.is_finite() || !value.is_finite() {
            continue;
        }
        let easing = match entry.get("easing").and_then(Value::as_str) {
            Some(value) if EASINGS.contains(&value) => {
                if value == "easeInOut" {
                    Some(Easing::EaseInOut)
                } else {
                    Some(Easing::Linear)
                }
            }
            _ => None,
        };
        frames.push((time, value, easing));
    }
    if frames.is_empty() {
        return None;
    }
    frames.sort_by(|a, b| a.0.total_cmp(&b.0));
    let list: Vec<Value> = frames
        .into_iter()
        .map(|(time, value, easing)| {
            let mut frame = Map::new();
            frame.insert("time".to_owned(), Value::from(time));
            frame.insert("value".to_owned(), Value::from(value));
            if let Some(easing) = easing {
                frame.insert(
                    "easing".to_owned(),
                    Value::String(
                        match easing {
                            Easing::Linear => "linear",
                            Easing::EaseInOut => "easeInOut",
                        }
                        .to_owned(),
                    ),
                );
            }
            Value::Object(frame)
        })
        .collect();
    Some(Value::Array(list))
}

fn normalize_background(raw: Option<&Value>) -> Value {
    let value = record(raw);
    let kind = match value
        .and_then(|map| map.get("type"))
        .and_then(Value::as_str)
    {
        Some(kind) if BACKGROUND_TYPES.contains(&kind) => kind.to_owned(),
        _ => "gradient".to_owned(),
    };
    // Start from the raw object so newer optional fields (`padding`, `gradient`, `preset`,
    // `assetId`, `duration`) survive a load/save cycle instead of being dropped.
    let mut out = value.cloned().unwrap_or_default();
    out.insert("type".to_owned(), Value::String(kind));
    out.insert(
        "from".to_owned(),
        Value::String(text(value.and_then(|map| map.get("from")), "#0e2a24")),
    );
    out.insert(
        "to".to_owned(),
        Value::String(text(value.and_then(|map| map.get("to")), "#070b12")),
    );
    out.insert(
        "angle".to_owned(),
        Value::from(number(value.and_then(|map| map.get("angle")), 135.0)),
    );
    out.insert(
        "blur".to_owned(),
        Value::from(number(value.and_then(|map| map.get("blur")), 0.0).max(0.0)),
    );
    match value.and_then(|map| map.get("url")).and_then(Value::as_str) {
        Some(url) if !url.is_empty() => {
            out.insert("url".to_owned(), Value::String(url.to_owned()));
        }
        _ => {
            out.remove("url");
        }
    }
    Value::Object(out)
}

fn normalize_caption(raw: &Value) -> Option<Value> {
    let mut out = raw.as_object()?.clone();
    let start = number(out.get("start"), 0.0).max(0.0);
    let end = number(out.get("end"), start).max(start);
    let words: Vec<Value> = out
        .get("words")
        .and_then(Value::as_array)
        .map(|words| words.iter().filter_map(normalize_word).collect())
        .unwrap_or_default();
    out.insert(
        "id".to_owned(),
        Value::String(text(out.get("id"), &crate::factory::fresh_id())),
    );
    out.insert("start".to_owned(), Value::from(start));
    out.insert("end".to_owned(), Value::from(end));
    out.insert("text".to_owned(), Value::String(text(out.get("text"), "")));
    out.insert("words".to_owned(), Value::Array(words));
    Some(Value::Object(out))
}

fn normalize_word(raw: &Value) -> Option<Value> {
    let value = raw.as_object()?;
    let start = number(value.get("start"), f64::NAN);
    let end = number(value.get("end"), f64::NAN);
    if !start.is_finite() || !end.is_finite() {
        return None;
    }
    let mut out = Map::new();
    out.insert(
        "text".to_owned(),
        Value::String(text(value.get("text"), "")),
    );
    out.insert("start".to_owned(), Value::from(start));
    out.insert("end".to_owned(), Value::from(end));
    Some(Value::Object(out))
}

fn normalize_keystroke(raw: &Value) -> Option<Value> {
    let value = raw.as_object()?;
    let start = number(value.get("start"), 0.0).max(0.0);
    let end = number(value.get("end"), start + 0.5).max(start + 0.05);
    let keys: Vec<String> = value
        .get("keys")
        .and_then(Value::as_array)
        .map(|keys| {
            keys.iter()
                .filter_map(Value::as_str)
                .filter(|key| !key.is_empty())
                .map(ToOwned::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let joined = keys.join(" ");
    let label = text(value.get("text"), &joined).trim().to_owned();
    if label.is_empty() {
        return None;
    }
    let modifiers = record(value.get("modifiers"));
    let kind = match value.get("kind").and_then(Value::as_str) {
        Some(kind) if KEYSTROKE_KINDS.contains(&kind) => kind.to_owned(),
        _ => "key".to_owned(),
    };
    let key_count = number(value.get("keyCount"), 1.0).floor().max(1.0);

    let mut out = Map::new();
    out.insert(
        "id".to_owned(),
        Value::String(text(value.get("id"), &crate::factory::fresh_id())),
    );
    out.insert("start".to_owned(), Value::from(start));
    out.insert("end".to_owned(), Value::from(end));
    out.insert("text".to_owned(), Value::String(label.clone()));
    out.insert("kind".to_owned(), Value::String(kind));
    out.insert(
        "keys".to_owned(),
        Value::Array(if keys.is_empty() {
            vec![Value::String(label)]
        } else {
            keys.into_iter().map(Value::String).collect()
        }),
    );
    let mut mods = Map::new();
    for key in ["ctrl", "shift", "alt", "meta"] {
        mods.insert(
            key.to_owned(),
            Value::Bool(flag(modifiers.and_then(|map| map.get(key)), false)),
        );
    }
    out.insert("modifiers".to_owned(), Value::Object(mods));
    out.insert("keyCount".to_owned(), Value::from(key_count as u32));
    Some(Value::Object(out))
}

fn normalize_keystroke_style(raw: Option<&Value>) -> Option<Value> {
    let value = raw?.as_object()?;
    let position = match value.get("position").and_then(Value::as_str) {
        Some(position) if KEYSTROKE_POSITIONS.contains(&position) => position.to_owned(),
        _ => "bottom-left".to_owned(),
    };
    let mut out = Map::new();
    out.insert(
        "enabled".to_owned(),
        Value::Bool(flag(value.get("enabled"), true)),
    );
    out.insert("position".to_owned(), Value::String(position));
    out.insert(
        "size".to_owned(),
        Value::from(clamp(number(value.get("size"), 30.0), 10.0, 120.0)),
    );
    out.insert(
        "opacity".to_owned(),
        Value::from(clamp(number(value.get("opacity"), 0.92), 0.0, 1.0)),
    );
    Some(Value::Object(out))
}

fn record(value: Option<&Value>) -> Option<&Map<String, Value>> {
    value.and_then(Value::as_object)
}

fn number(value: Option<&Value>, fallback: f64) -> f64 {
    value
        .and_then(Value::as_f64)
        .filter(|number| number.is_finite())
        .unwrap_or(fallback)
}

fn text(value: Option<&Value>, fallback: &str) -> String {
    value
        .and_then(Value::as_str)
        .map_or_else(|| fallback.to_owned(), ToOwned::to_owned)
}

fn flag(value: Option<&Value>, fallback: bool) -> bool {
    value.and_then(Value::as_bool).unwrap_or(fallback)
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

fn track_kind(value: &Value) -> TrackKind {
    if value.get("kind").and_then(Value::as_str) == Some("audio") {
        TrackKind::Audio
    } else {
        TrackKind::Video
    }
}

fn sort_by_start(values: &mut [Value]) {
    values.sort_by(|a, b| start_of(a).total_cmp(&start_of(b)));
}

fn start_of(value: &Value) -> f64 {
    value
        .get("start")
        .and_then(Value::as_f64)
        .filter(|start| start.is_finite())
        .unwrap_or(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn normalisation_is_idempotent() {
        let project = crate::demo::create_demo_project();
        let once = migrate_project(&serde_json::to_value(&project).expect("serialise"))
            .expect("first load");
        let twice =
            migrate_project(&serde_json::to_value(&once).expect("serialise")).expect("second load");
        assert_eq!(once, twice);
        assert_eq!(once.version, PROJECT_VERSION);
        assert_eq!(once.background.padding, Some(0.0));
        assert!(once.tracks[3].muted);
    }

    #[test]
    fn legacy_project_is_upgraded_and_normalised() {
        let raw = json!({
            "id": "legacy-project",
            "name": "Legacy",
            "createdAt": "2026-01-01T00:00:00.000Z",
            "updatedAt": "2026-01-02T00:00:00.000Z",
            "customField": "kept",
            "tracks": [
                { "id": "audio-track", "kind": "audio", "name": "Mic",
                  "clips": [{ "id": "audio-clip", "kind": "audio", "start": 4, "duration": 2 }] },
                { "id": "video-track", "kind": "video", "name": "Screen",
                  "clips": [{ "id": "video-clip", "kind": "screen", "start": 0,
                              "duration": 10, "crossfade": 1, "customClipField": 42 }] }
            ]
        });
        let project = migrate_project(&raw).expect("migrate");
        assert_eq!(project.version, PROJECT_VERSION);
        assert_eq!(project.name, "Legacy");
        assert_eq!(project.extra.get("customField"), Some(&json!("kept")));
        assert_eq!(project.tracks[0].kind, TrackKind::Video);
        assert_eq!(project.tracks[1].kind, TrackKind::Audio);
        assert_eq!(project.tracks[0].clips[0].name, "Clip");
        assert_eq!(project.tracks[1].clips[0].name, "Audio");
        assert_eq!(project.tracks[0].clips[0].crossfade, Some(1.0));
        assert_eq!(
            project.tracks[0].clips[0].extra.get("customClipField"),
            Some(&json!(42))
        );
        assert!(project.tracks[0].clips[0].effects.cursor);
        assert!(!project.tracks[1].clips[0].effects.cursor);
    }

    #[test]
    fn missing_timestamps_and_names_get_defaults() {
        let project = migrate_project(&json!({ "tracks": [] })).expect("migrate");
        assert_eq!(project.name, "Untitled project");
        assert!(!project.created_at.is_empty());
        assert_eq!(project.created_at, project.updated_at);
        assert_eq!(project.canvas, crate::factory::default_canvas());
        assert_eq!(project.background.from, "#0e2a24");
    }

    #[test]
    fn unsorted_clips_are_sorted_and_media_ids_kept() {
        let project = migrate_project(&json!({
            "tracks": [{ "id": "v", "kind": "video", "clips": [
                { "id": "b", "kind": "video", "start": 8, "duration": 2, "mediaId": "media-b" },
                { "id": "a", "kind": "video", "start": 1, "duration": 2, "mediaId": "media-a" }
            ]}]
        }))
        .expect("migrate");
        let clips = &project.tracks[0].clips;
        assert_eq!(clips[0].id.as_str(), "a");
        assert_eq!(clips[1].id.as_str(), "b");
        assert_eq!(
            clips[0].media_id.as_ref().map(|id| id.as_str()),
            Some("media-a")
        );
    }

    #[test]
    fn errors_are_actionable() {
        assert_eq!(
            migrate_project(&json!([])).expect_err("array").message(),
            NOT_A_PROJECT
        );
        assert_eq!(
            migrate_project(&json!({"version": -1}))
                .expect_err("negative")
                .message(),
            BAD_VERSION
        );
        assert_eq!(
            migrate_project(&json!({"version": PROJECT_VERSION + 1}))
                .expect_err("future")
                .message(),
            NEWER_VERSION
        );
        assert_eq!(
            migrate_project_json("{ nope").expect_err("json").message(),
            BAD_JSON
        );
    }

    #[test]
    fn project_version_reads_missing_as_zero() {
        assert_eq!(project_version(&json!({})), Some(0));
        assert_eq!(project_version(&json!({"version": 1})), Some(1));
        assert_eq!(project_version(&json!({"version": 1.5})), None);
        assert_eq!(project_version(&json!({"version": "2"})), None);
        assert_eq!(project_version(&json!(null)), None);
    }
}
