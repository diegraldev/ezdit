//! Round-trip checks against projects produced by the TypeScript implementation.

use ezdit_model::{Clip, ClipId, Project};
use serde_json::Value;
use std::fs;

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn cases(name: &str) -> Result<Vec<Value>, Box<dyn std::error::Error>> {
    let path = format!(
        "{}/../../fixtures/golden/{name}.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let text = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&text)?)
}

#[test]
fn typescript_projects_round_trip() -> TestResult {
    for case in cases("state-ops")? {
        let name = case["name"].as_str().unwrap_or("unnamed");
        let expected = &case["output"];
        let project: Project = serde_json::from_value(expected.clone())?;
        let actual = serde_json::to_value(&project)?;
        let reparsed: Project = serde_json::from_value(actual)?;
        assert_eq!(reparsed, project, "project changed for case `{name}`");
    }
    Ok(())
}

#[test]
fn unknown_fields_survive_a_round_trip() -> TestResult {
    let cases = cases("state-migrations")?;
    let Some(legacy) = cases.iter().find(|case| case["name"] == "legacy") else {
        return Err("legacy fixture missing".into());
    };
    let raw = &legacy["input"]["project"];

    let project: Project = serde_json::from_value(raw.clone())?;
    assert_eq!(project.extra["customField"], "kept");

    let Some(clip): Option<&Clip> = project.find_clip(&ClipId::from("video-clip")) else {
        return Err("legacy clip missing".into());
    };
    assert_eq!(clip.extra["customClipField"], 42);

    let actual = serde_json::to_value(&project)?;
    assert_eq!(actual["customField"], "kept");
    assert_eq!(actual["tracks"][1]["clips"][0]["customClipField"], 42);
    Ok(())
}

#[test]
fn project_version_constant_is_two() {
    assert_eq!(ezdit_model::PROJECT_VERSION, 2);
}
