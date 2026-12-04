//! Golden fixtures shared with the TypeScript reference (`fixtures/golden/telemetry-*.json`).
#![allow(clippy::expect_used, clippy::panic, clippy::unwrap_used)]

use std::path::PathBuf;

use ezdit_core::MouseButton;
use ezdit_telemetry::{
    CapturedSurface, CompanionDisplay, CompanionEvent, FusionOptions, MonitorGeometry,
    VisionSample, fuse_track, normalize_point, resolve_monitor,
};
use serde_json::Value;

const TOLERANCE: f64 = 1e-6;

fn fixture(name: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures/golden")
        .join(format!("{name}.json"));
    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("cannot read {}: {error}", path.display()));
    serde_json::from_str(&text)
        .unwrap_or_else(|error| panic!("cannot parse {}: {error}", path.display()))
}

fn close(actual: f64, expected: f64) -> bool {
    (actual - expected).abs() <= TOLERANCE
}

fn assert_number(actual: &Value, expected: &Value) {
    match (actual.as_f64(), expected.as_f64()) {
        (Some(a), Some(e)) => assert!(close(a, e), "value {a} != fixture {e}"),
        _ => assert_eq!(actual, expected, "value shape differs from fixture"),
    }
}

fn assert_events(actual: &Value, expected: &Value) {
    let actual = actual.as_array().expect("actual event list");
    let expected = expected.as_array().expect("expected event list");
    assert_eq!(actual.len(), expected.len(), "event list length");
    for (a, e) in actual.iter().zip(expected) {
        assert_eq!(a["kind"], e["kind"], "event kind");
        for key in ["t", "x", "y", "dx", "dy"] {
            if !e.get(key).is_none_or(Value::is_null) {
                assert_number(&a[key], &e[key]);
            }
        }
        for key in ["button", "shape"] {
            if let Some(value) = e.get(key).filter(|value| !value.is_null()) {
                assert_eq!(&a[key], value, "{key} differs");
            }
        }
    }
}

#[test]
fn screen_map_matches_the_golden_fixture() {
    let cases = fixture("telemetry-screenMap");
    let normalize = &cases[0];
    let input = &normalize["input"];
    let monitor = MonitorGeometry {
        x: input["monitor"]["x"].as_f64().expect("x"),
        y: input["monitor"]["y"].as_f64().expect("y"),
        width: input["monitor"]["width"].as_f64().expect("width"),
        height: input["monitor"]["height"].as_f64().expect("height"),
    };
    let expected_points = normalize["output"]["points"].as_array().expect("points");
    for (index, point) in input["points"]
        .as_array()
        .expect("input points")
        .iter()
        .enumerate()
    {
        let expected = &expected_points[index];
        match (point[0].as_f64(), point[1].as_f64()) {
            (Some(x), Some(y)) => match normalize_point(x, y, &monitor) {
                Some(actual) => {
                    assert!(!expected.is_null(), "point {index} should be outside");
                    assert_number(&Value::from(actual.x), &expected["x"]);
                    assert_number(&Value::from(actual.y), &expected["y"]);
                }
                None => assert!(expected.is_null(), "point {index} should normalize"),
            },
            _ => assert!(expected.is_null(), "non-finite point {index} must be null"),
        }
    }
    assert!(
        normalize_point(
            100.0,
            100.0,
            &MonitorGeometry {
                x: 0.0,
                y: 0.0,
                width: 0.0,
                height: 100.0,
            }
        )
        .is_none(),
        "zero-width monitor must be null"
    );

    let resolve = &cases[1];
    let displays: Vec<CompanionDisplay> = resolve["input"]["displays"]
        .as_array()
        .expect("displays")
        .iter()
        .map(|display| CompanionDisplay {
            x: display["x"].as_f64().expect("x"),
            y: display["y"].as_f64().expect("y"),
            width: display["width"].as_f64().expect("width"),
            height: display["height"].as_f64().expect("height"),
            scale: display["scale"].as_f64().expect("scale"),
        })
        .collect();
    let output = &resolve["output"];
    let checks = [
        (
            "second",
            resolve_monitor(
                &displays,
                Some(CapturedSurface {
                    width: 1280,
                    height: 800,
                }),
            ),
        ),
        (
            "first",
            resolve_monitor(
                &displays,
                Some(CapturedSurface {
                    width: 1920,
                    height: 1080,
                }),
            ),
        ),
        (
            "empty",
            resolve_monitor(
                &[],
                Some(CapturedSurface {
                    width: 800,
                    height: 600,
                }),
            ),
        ),
    ];
    for (name, actual) in checks {
        let actual = actual.expect("monitor");
        assert_number(&Value::from(actual.x), &output[name]["x"]);
        assert_number(&Value::from(actual.y), &output[name]["y"]);
        assert_number(&Value::from(actual.width), &output[name]["width"]);
        assert_number(&Value::from(actual.height), &output[name]["height"]);
    }
    let retina = resolve_monitor(
        &[CompanionDisplay {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
            scale: 2.0,
        }],
        Some(CapturedSurface {
            width: 2880,
            height: 1800,
        }),
    )
    .expect("retina monitor");
    assert_number(&Value::from(retina.width), &output["retina"]["width"]);
    assert!(resolve_monitor(&[], None).is_none());
    assert!(resolve_monitor(&displays[1..], None).is_some());
}

/// Bit-identical port of the fixture generator's `mulberry32`.
struct Mulberry32 {
    state: i32,
}

impl Mulberry32 {
    fn new(seed: i32) -> Self {
        Self { state: seed }
    }

    fn next(&mut self) -> f64 {
        self.state = self.state.wrapping_add(0x6d2b_79f5_u32 as i32);
        let state = self.state as u32;
        let mut t = (state ^ (state >> 15)).wrapping_mul(1 | state);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }
}

fn truth(t: f64) -> (f64, f64) {
    (0.2 + 0.05 * t, 0.35 + 0.028 * t)
}

fn relative_path(duration: f64) -> Vec<CompanionEvent> {
    let mut events = Vec::new();
    let step = 0.01;
    let mut t = step;
    while t < duration {
        let (from_x, from_y) = truth(t - step);
        let (to_x, to_y) = truth(t);
        events.push(CompanionEvent::Rel {
            t,
            dx: (to_x - from_x) * 1280.0 * 1.06,
            dy: (to_y - from_y) * 720.0 * 1.06,
        });
        t += step;
    }
    events
}

fn vision_path(duration: f64, seed: i32, noise: f64) -> Vec<VisionSample> {
    let mut random = Mulberry32::new(seed);
    let mut samples = Vec::new();
    let mut t = 0.0;
    while t < duration {
        let (x, y) = truth(t);
        samples.push(VisionSample {
            t,
            x: x + (random.next() - 0.5) * noise,
            y: y + (random.next() - 0.5) * noise,
            confidence: 0.9,
            shape: Some(ezdit_core::CursorShape::Arrow),
        });
        t += 1.0 / 30.0;
    }
    samples
}

fn summary(result: &ezdit_telemetry::FusionResult) -> Value {
    let events = &result.events;
    let first = events
        .iter()
        .take(4)
        .map(|e| serde_json::to_value(e).expect("event"));
    let last_start = events.len().saturating_sub(4);
    let last = events
        .iter()
        .skip(last_start)
        .map(|e| serde_json::to_value(e).expect("event"));
    let down = events
        .iter()
        .find(|event| matches!(event, ezdit_core::TelemetryEvent::Down { .. }))
        .map(|event| serde_json::to_value(event).expect("event"));
    serde_json::json!({
        "count": events.len(),
        "first": first.collect::<Vec<_>>(),
        "last": last.collect::<Vec<_>>(),
        "down": down,
    })
}

#[test]
fn fusion_matches_the_golden_fixture() {
    let cases = fixture("telemetry-fuse");
    let fused_case = &cases[0];
    let relative_only_case = &cases[1];

    let mut inputs = relative_path(0.6);
    inputs.push(CompanionEvent::Down {
        t: 0.3,
        x: None,
        y: None,
        button: MouseButton::Left,
    });
    inputs.push(CompanionEvent::Down {
        t: 0.38,
        x: None,
        y: None,
        button: MouseButton::Left,
    });
    let vision = vision_path(0.6, 7, 0.003);
    let options = FusionOptions {
        width: 1280,
        height: 720,
        ..Default::default()
    };
    let fused = fuse_track(&inputs, &vision, options);
    let relative_only = fuse_track(&inputs, &[], options);

    for (result, case) in [(&fused, fused_case), (&relative_only, relative_only_case)] {
        let output = &case["output"];
        let actual = summary(result);
        assert_eq!(
            actual["count"].as_u64(),
            output["events"]["count"].as_u64(),
            "event count for {}",
            case["name"]
        );
        assert_events(&actual["first"], &output["events"]["first"]);
        assert_events(&actual["last"], &output["events"]["last"]);
        assert_events(
            &Value::Array(vec![actual["down"].clone()]),
            &Value::Array(vec![output["events"]["down"].clone()]),
        );
        let stats = serde_json::to_value(result.stats).expect("stats");
        for key in [
            "moves",
            "clicks",
            "visionSamples",
            "visionClicks",
            "relativeEvents",
        ] {
            assert_eq!(stats[key].as_u64(), output["stats"][key].as_u64(), "{key}");
        }
        assert_number(&stats["visionCoverage"], &output["stats"]["visionCoverage"]);
    }

    // Absolute point fusion: two moves because the track emits its initial position first.
    let absolute_case = &cases[2];
    let single = fuse_track(
        &[CompanionEvent::Move {
            t: 0.0,
            x: 0.5,
            y: 0.5,
        }],
        &[],
        FusionOptions {
            width: 1000,
            height: 500,
            ..Default::default()
        },
    );
    let expected = &absolute_case["output"];
    assert_events(
        &serde_json::to_value(&single.events).expect("events"),
        &expected["events"],
    );
    assert_number(
        &serde_json::to_value(single.stats).expect("stats")["visionCoverage"],
        &expected["stats"]["visionCoverage"],
    );
}
