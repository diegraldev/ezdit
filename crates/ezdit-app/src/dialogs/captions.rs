//! Caption generation: audio summary, model acquisition, language, progress and result.
//!
//! Transcription runs outside the UI thread. The app answers [`Msg::Install`], [`Msg::Generate`]
//! and [`Msg::ClearModel`] and drives [`CaptionsState::installing`], [`CaptionsState::working`],
//! [`CaptionsState::complete`] and [`CaptionsState::fail`]; those helpers are what the tests move
//! through so the visual states match the worker's real transitions.

use rune::tok::TextStyle;
use rune::{El, col, el, row, text};

use crate::theme::palette;
use crate::ui::{self, Size, Variant};

use super::common;
use super::common::keyed;
use super::model_status::{self, InstallProgress, ModelState, ModelStatus};

/// Languages offered in the picker. `auto` lets Whisper decide.
pub const LANGUAGES: &[(&str, &str)] = &[
    ("auto", "Auto detect"),
    ("en", "English"),
    ("es", "Spanish"),
    ("fr", "French"),
    ("de", "German"),
    ("pt", "Portuguese"),
    ("it", "Italian"),
    ("ja", "Japanese"),
    ("zh", "Chinese"),
    ("ko", "Korean"),
];

/// Audible material on the timeline.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AudioSummary {
    /// Number of audible clips.
    pub clips: usize,
    /// Total duration in seconds.
    pub duration: f64,
}

/// Which stage the card is in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Phase {
    /// Configure and (optionally) install the model.
    #[default]
    Setup,
    /// Weights are downloading.
    Installing,
    /// Audio is being mixed and transcribed.
    Working,
    /// Captions were added to the timeline.
    Done,
    /// A stage failed.
    Error,
}

/// The stage that failed, so the title can say which.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    /// The model download failed.
    Install,
    /// Transcription failed.
    Generate,
}

/// A finished transcription.
#[derive(Clone, Debug, PartialEq)]
pub struct Result {
    /// Captions added.
    pub count: usize,
    /// Word timings written.
    pub words: usize,
    /// Audio duration transcribed.
    pub duration: f64,
    /// Detected language label.
    pub language: String,
    /// Non-fatal warnings.
    pub warnings: Vec<String>,
}

/// Everything the captions card reads.
pub struct CaptionsState {
    /// Whether the card is mounted.
    pub open: bool,
    /// Current stage.
    pub phase: Phase,
    /// Index into [`LANGUAGES`].
    pub language: usize,
    /// Whether the language listbox is open.
    pub language_open: bool,
    /// Model cache snapshot; `None` while checking.
    pub status: Option<ModelStatus>,
    /// Runtime variant description shown under the model card.
    pub variant: String,
    /// Download progress while installing.
    pub install: Option<InstallProgress>,
    /// Last install error.
    pub install_error: Option<String>,
    /// Last transcription error.
    pub error: Option<String>,
    /// Which stage failed.
    pub failed_at: Option<Failure>,
    /// Audible clips on the timeline; `None` when there is nothing to transcribe.
    pub summary: Option<AudioSummary>,
    /// Existing captions on the project.
    pub existing: usize,
    /// Live generation progress.
    pub progress: f64,
    /// Current worker step.
    pub message: String,
    /// Result once done.
    pub result: Option<Result>,
}

impl CaptionsState {
    /// A card for `summary`, with `existing` captions already on the project.
    pub fn new(
        summary: Option<AudioSummary>,
        existing: usize,
        status: Option<ModelStatus>,
    ) -> Self {
        Self {
            open: false,
            phase: Phase::Setup,
            language: 0,
            language_open: false,
            status,
            variant: String::from("Whisper base · native CPU"),
            install: None,
            install_error: None,
            error: None,
            failed_at: None,
            summary,
            existing,
            progress: 0.0,
            message: String::from("Mixing timeline audio"),
            result: None,
        }
    }

    /// Opens the card on a clean setup form.
    pub fn open(&mut self) {
        self.open = true;
        self.reset();
    }

    /// Returns to setup.
    pub fn reset(&mut self) {
        self.phase = Phase::Setup;
        self.install = None;
        self.install_error = None;
        self.error = None;
        self.failed_at = None;
        self.progress = 0.0;
        self.message = String::from("Mixing timeline audio");
        self.result = None;
        self.language_open = false;
    }

    /// Whether the weights are installed.
    pub fn ready(&self) -> bool {
        self.status
            .is_some_and(|status| status.state == ModelState::Ready)
    }

    /// The selected language code (`auto` for detection).
    pub fn language_code(&self) -> &'static str {
        LANGUAGES
            .get(self.language)
            .map_or("auto", |language| language.0)
    }

    /// The selected language label.
    pub fn language_label(&self) -> &'static str {
        LANGUAGES
            .get(self.language)
            .map_or("Auto detect", |language| language.1)
    }

    /// Enters the download stage with a starting progress row.
    pub fn installing(&mut self) {
        self.phase = Phase::Installing;
        self.error = None;
        self.install_error = None;
        self.failed_at = None;
        self.install = Some(InstallProgress {
            ratio: 0.0,
            loaded: 0,
            total: 0,
            message: String::from("Starting model download…"),
        });
    }

    /// Enters the transcription stage.
    pub fn working(&mut self) {
        self.phase = Phase::Working;
        self.progress = 0.0;
        self.message = String::from("Mixing timeline audio");
        self.error = None;
        self.failed_at = None;
        self.result = None;
    }

    /// Records install progress.
    pub fn tick_install(&mut self, progress: InstallProgress) {
        self.install = Some(progress);
    }

    /// Records transcription progress.
    pub fn tick(&mut self, ratio: f64, message: impl Into<String>) {
        self.progress = ratio.clamp(0.0, 1.0);
        let message = message.into();
        if !message.is_empty() {
            self.message = message;
        }
    }

    /// Marks the model ready.
    pub fn installed(&mut self, bytes: u64) {
        self.install = None;
        self.status = Some(ModelStatus::ready(bytes));
    }

    /// Finishes with captions added to the project.
    pub fn complete(&mut self, result: Result) {
        self.phase = Phase::Done;
        self.progress = 1.0;
        self.result = Some(result);
    }

    /// Fails the current stage.
    pub fn fail(&mut self, message: impl Into<String>, at: Failure) {
        let message = message.into();
        if at == Failure::Install {
            self.install_error = Some(message.clone());
            self.install = None;
        }
        self.error = Some(message);
        self.failed_at = Some(at);
        self.phase = Phase::Error;
    }

    /// Applies local UI messages. The app handles install/generate/clear itself.
    pub fn apply(&mut self, msg: Msg) {
        match msg {
            Msg::ToggleLanguage => self.language_open = !self.language_open,
            Msg::CloseLanguage => self.language_open = false,
            Msg::SelectLanguage(index) => {
                if index < LANGUAGES.len() {
                    self.language = index;
                }
                self.language_open = false;
            }
            Msg::GenerateAgain | Msg::Cancel => self.reset(),
            Msg::Install => self.installing(),
            Msg::Generate | Msg::Retry => self.working(),
            Msg::ClearModel => {
                self.status = Some(ModelStatus::missing(
                    self.status.map_or(0, |status| status.total_bytes),
                ));
                self.install_error = None;
                self.error = None;
            }
        }
    }

    fn title(&self) -> &'static str {
        match self.phase {
            Phase::Setup => "Generate captions",
            Phase::Installing => "Downloading the caption model",
            Phase::Working => "Generating captions",
            Phase::Done => "Captions ready",
            Phase::Error => match self.failed_at {
                Some(Failure::Install) => "The caption model could not be downloaded",
                _ => "Captions could not be generated",
            },
        }
    }

    fn description(&self) -> Option<&'static str> {
        match self.phase {
            Phase::Setup => Some(
                "Whisper listens to the timeline on this device and lays word-level captions onto \
                 the track. Nothing is uploaded.",
            ),
            Phase::Installing => Some(
                "The weights are downloaded once and kept locally, so later runs work offline.",
            ),
            Phase::Working => Some("Mixing the audible clips, then transcribing speech."),
            Phase::Done | Phase::Error => None,
        }
    }
}

/// User intent from the captions card.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Msg {
    /// Open or close the language list.
    ToggleLanguage,
    /// Dismiss the language list.
    CloseLanguage,
    /// Pick a language by index.
    SelectLanguage(usize),
    /// Download (or verify) the model without transcribing.
    Install,
    /// Download if needed, then transcribe.
    Generate,
    /// Abort the running stage.
    Cancel,
    /// Return to setup after success.
    GenerateAgain,
    /// Retry the failed stage.
    Retry,
    /// Delete the cached weights.
    ClearModel,
}

/// Primary action label for the setup footer.
fn generate_label(state: &CaptionsState) -> &'static str {
    if !state.ready() {
        "Download & generate"
    } else if state.existing > 0 {
        "Replace captions"
    } else {
        "Generate captions"
    }
}

/// Renders the card. `None` while closed.
///
/// `close_language` lets [`crate::ui::select`] dismiss its popup when the scrim is clicked.
pub fn view<S: 'static>(
    state: &CaptionsState,
    close: fn(&mut S),
    close_language: fn(&mut S),
    on: impl Fn(&mut S, Msg) + Clone + 'static,
) -> Option<El> {
    if !state.open {
        return None;
    }
    let body = match state.phase {
        Phase::Setup => setup_body(state, close_language, &on),
        Phase::Installing => installing_body(state, &on),
        Phase::Working => working_body(state),
        Phase::Done => done_body(state),
        Phase::Error => error_body(state, &on),
    };
    let mut content = col().w_full().gap(10.0);
    if let Some(description) = state.description() {
        content = content.child(
            text(description)
                .font(TextStyle::new(10.5, 430.0))
                .color(palette().faint)
                .wrap(),
        );
    }
    content = content.child(body);
    ui::dialog(
        true,
        state.title(),
        540.0,
        content,
        Some(footer(state, close, &on)),
        close,
    )
}

fn summary_card(state: &CaptionsState) -> El {
    let p = palette();
    let (title, detail) = match state.summary {
        Some(summary) => (
            format!(
                "{} audible clip{} · {}",
                summary.clips,
                if summary.clips == 1 { "" } else { "s" },
                common::clock(summary.duration)
            ),
            String::from("The full timeline is mixed to 16 kHz mono before transcription."),
        ),
        None => (
            String::from("No audible audio on the timeline"),
            String::from(
                "Import a recording with a microphone or system audio, add a voiceover, or unmute \
                 the audio track.",
            ),
        ),
    };
    let mut card = row()
        .w_full()
        .items_center()
        .gap(10.0)
        .padding(10.0)
        .radius(6.0)
        .fill(p.surface)
        .border(1.0, p.line)
        .child(
            el().size(34.0, 34.0)
                .radius(6.0)
                .fill(p.panel)
                .border(1.0, p.line_strong)
                .items_center()
                .justify_center()
                .child(rune::icon(&crate::icons::Music, 15.0).color(p.muted)),
        )
        .child(
            col()
                .grow(1.0)
                .min_w(0.0)
                .gap(2.0)
                .child(
                    text(title)
                        .font(TextStyle::new(11.5, 500.0))
                        .color(p.ink)
                        .truncate(),
                )
                .child(
                    text(detail)
                        .font(TextStyle::new(10.0, 430.0))
                        .color(p.faint),
                ),
        );
    if state.existing > 0 {
        card = card.child(ui::badge(format!("{} existing", state.existing), p.warning));
    }
    card
}

fn setup_body<S: 'static>(
    state: &CaptionsState,
    close_language: fn(&mut S),
    on: &(impl Fn(&mut S, Msg) + Clone + 'static),
) -> El {
    let p = palette();
    let mut body = col().w_full().gap(10.0).child(summary_card(state));

    if state.summary.is_none() {
        return body.child(common::alert(
            "There is nothing to transcribe yet. A screen-only capture with no microphone has no \
             audio; record again with the mic on, or import a voiceover.",
            p.warning,
        ));
    }

    let install = on.clone();
    let cancel = on.clone();
    let clear = on.clone();
    body = body.child(model_status::model_status_card(
        "Whisper base",
        &state.variant,
        state.status,
        None,
        state.install_error.as_deref(),
        false,
        move |s| install(s, Msg::Install),
        move |s| cancel(s, Msg::Cancel),
        move |s| clear(s, Msg::ClearModel),
    ));

    let options: Vec<&'static str> = LANGUAGES.iter().map(|language| language.1).collect();
    let toggle = on.clone();
    let select = on.clone();
    let language = ui::select(
        "captions/language",
        state.language_label(),
        &options,
        state.language_open,
        move |s| toggle(s, Msg::ToggleLanguage),
        move |s, index| select(s, Msg::SelectLanguage(index)),
        close_language,
    );

    body = body.child(
        col()
            .w_full()
            .gap(4.0)
            .child(common::section("Spoken language"))
            .child(language)
            .child(
                text(
                    "Auto detect works for most takes. Choose a language if the result mixes them.",
                )
                .font(TextStyle::new(10.0, 430.0))
                .color(p.faint),
            ),
    );

    if state.existing > 0 {
        body = body.child(common::note(format!(
            "Generating replaces the {} existing caption{} on this project. You can undo it \
             afterwards.",
            state.existing,
            if state.existing == 1 { "" } else { "s" }
        )));
    }

    body
}

fn installing_body<S: 'static>(
    state: &CaptionsState,
    on: &(impl Fn(&mut S, Msg) + Clone + 'static),
) -> El {
    let install = on.clone();
    let cancel = on.clone();
    let clear = on.clone();
    col()
        .w_full()
        .gap(10.0)
        .child(model_status::model_status_card(
            "Whisper base",
            &state.variant,
            state.status,
            state.install.as_ref(),
            state.install_error.as_deref(),
            true,
            move |s| install(s, Msg::Install),
            move |s| cancel(s, Msg::Cancel),
            move |s| clear(s, Msg::ClearModel),
        ))
        .child(common::note(
            "The model is stored locally. If the download stops, retry — cached files are kept and \
             only the missing ones are fetched again.",
        ))
}

fn working_body(state: &CaptionsState) -> El {
    let p = palette();
    let percent = (state.progress * 100.0).round() as u32;
    col()
        .w_full()
        .gap(14.0)
        .padding(4.0)
        .child(
            row()
                .w_full()
                .items_center()
                .gap(8.0)
                .child(common::dot(p.steel))
                .child(
                    text(state.message.clone())
                        .font(TextStyle::new(11.5, 500.0))
                        .color(p.ink)
                        .truncate(),
                ),
        )
        .child(common::progress_bar(
            "captions/progress",
            "Caption generation progress",
            state.progress,
        ))
        .child(
            row()
                .w_full()
                .justify_between()
                .child(
                    text(common::eta(None))
                        .font(TextStyle::new(10.5, 430.0))
                        .color(p.faint),
                )
                .child(
                    text(format!("{percent}%"))
                        .font(TextStyle::new(10.5, 450.0).mono())
                        .color(p.faint),
                ),
        )
        .child(common::note(
            "Speech recognition runs on this device. The weights are cached, so later runs work \
             offline.",
        ))
}

fn done_body(state: &CaptionsState) -> El {
    let p = palette();
    let Some(result) = &state.result else {
        return common::alert("The transcription finished without a result.", p.warning);
    };
    let mut body = col()
        .w_full()
        .gap(12.0)
        .child(
            col()
                .w_full()
                .items_center()
                .gap(8.0)
                .padding(6.0)
                .child(
                    el().size(40.0, 40.0)
                        .radius(20.0)
                        .fill(p.success_soft)
                        .border(1.0, p.success.alpha(0.35))
                        .items_center()
                        .justify_center()
                        .child(rune::icon(&crate::icons::Check, 18.0).color(p.success)),
                )
                .child(
                    text(format!(
                        "{} caption{} on the timeline",
                        result.count,
                        if result.count == 1 { "" } else { "s" }
                    ))
                    .font(TextStyle::new(14.0, 540.0))
                    .color(p.ink),
                )
                .child(
                    text(
                        "Word timings are preserved. Double-click a caption block to edit the \
                         words, or change style in the inspector.",
                    )
                    .font(TextStyle::new(10.5, 430.0))
                    .color(p.muted),
                ),
        )
        .child(common::stat_row(vec![
            common::stat("Language", result.language.clone()),
            common::stat("Audio", common::clock(result.duration)),
            common::stat("Words", result.words.to_string()),
        ]));
    for warning in &result.warnings {
        body = body.child(common::alert(warning.clone(), p.warning));
    }
    body
}

fn error_body<S: 'static>(
    state: &CaptionsState,
    on: &(impl Fn(&mut S, Msg) + Clone + 'static),
) -> El {
    let p = palette();
    let install = on.clone();
    let cancel = on.clone();
    let clear = on.clone();
    let mut body = col().w_full().gap(10.0).child(common::alert(
        state
            .error
            .clone()
            .unwrap_or_else(|| String::from("The captions could not be generated.")),
        p.danger,
    ));
    if let Some(status) = state.status {
        body = body.child(model_status::model_status_card(
            "Whisper base",
            &state.variant,
            Some(status),
            None,
            state.install_error.as_deref(),
            false,
            move |s| install(s, Msg::Install),
            move |s| cancel(s, Msg::Cancel),
            move |s| clear(s, Msg::ClearModel),
        ));
    }
    body.child(common::note(
        "Weights come from huggingface.co; the recognition runtime loads its kernel on first use. \
         Both need network access. If this machine blocks them, self-host the model files.",
    ))
}

fn footer<S: 'static>(
    state: &CaptionsState,
    close: fn(&mut S),
    on: &(impl Fn(&mut S, Msg) + Clone + 'static),
) -> El {
    let p = palette();
    let install = on.clone();
    let generate = on.clone();
    let cancel = on.clone();
    let again = on.clone();
    let retry = on.clone();
    match state.phase {
        Phase::Setup => {
            let mut row_el = row().w_full().items_center().gap(8.0).child(ui::button(
                if state.summary.is_some() {
                    "Cancel"
                } else {
                    "Close"
                },
                Variant::Ghost,
                Size::Sm,
                close,
            ));
            if state.summary.is_some() {
                if !state.ready() {
                    row_el = row_el.child(el().grow(1.0)).child(keyed(
                        "captions/install",
                        ui::button("Download only", Variant::Ghost, Size::Sm, move |s| {
                            install(s, Msg::Install)
                        }),
                    ));
                } else {
                    row_el = row_el.child(el().grow(1.0));
                }
                let label = generate_label(state);
                row_el = row_el.child(keyed(
                    "captions/generate",
                    ui::button_with_icon(
                        &crate::icons::Sparkles,
                        label,
                        Variant::Primary,
                        Size::Sm,
                        move |s| generate(s, Msg::Generate),
                    ),
                ));
            }
            row_el
        }
        Phase::Installing => row()
            .w_full()
            .items_center()
            .gap(8.0)
            .child(common::dot(p.steel))
            .child(
                text("One-time download · cached files are kept if you retry")
                    .font(TextStyle::new(10.0, 430.0))
                    .color(p.faint),
            ),
        Phase::Working => row()
            .w_full()
            .items_center()
            .gap(8.0)
            .child(common::dot(p.steel))
            .child(
                text("Running on this device · keep the app open")
                    .font(TextStyle::new(10.0, 430.0))
                    .color(p.faint)
                    .truncate(),
            )
            .child(el().grow(1.0))
            .child(keyed(
                "captions/cancel",
                ui::button(
                    "Cancel transcription",
                    Variant::Danger,
                    Size::Sm,
                    move |s| cancel(s, Msg::Cancel),
                ),
            )),
        Phase::Done => row()
            .w_full()
            .items_center()
            .gap(8.0)
            .child(keyed(
                "captions/again",
                ui::button("Generate again", Variant::Ghost, Size::Sm, move |s| {
                    again(s, Msg::GenerateAgain)
                }),
            ))
            .child(el().grow(1.0))
            .child(keyed(
                "captions/review",
                ui::button_with_icon(
                    &crate::icons::Check,
                    "Review captions",
                    Variant::Primary,
                    Size::Sm,
                    close,
                ),
            )),
        Phase::Error => row()
            .w_full()
            .items_center()
            .gap(8.0)
            .child(ui::button("Close", Variant::Ghost, Size::Sm, move |s| {
                close(s)
            }))
            .child(el().grow(1.0))
            .child(keyed(
                "captions/retry",
                ui::button_with_icon(
                    &crate::icons::Sparkles,
                    "Try again",
                    Variant::Primary,
                    Size::Sm,
                    move |s| retry(s, Msg::Retry),
                ),
            )),
    }
}

#[cfg(test)]
mod tests {
    use rune::{Cx, Env, Runtime, el};

    use super::*;

    struct Harness {
        captions: CaptionsState,
    }

    fn close(state: &mut Harness) {
        state.captions.open = false;
    }

    fn close_language(state: &mut Harness) {
        state.captions.apply(Msg::CloseLanguage);
    }

    fn view(state: &Harness, _cx: &mut Cx<Harness>) -> El {
        let mut root = el().w_full().h_full().fill(palette().canvas);
        if let Some(dialog) = super::view(&state.captions, close, close_language, |s, msg| {
            s.captions.apply(msg);
        }) {
            root = root.child(dialog);
        }
        root
    }

    fn runtime(summary: Option<AudioSummary>, status: Option<ModelStatus>) -> Runtime<Harness> {
        let mut captions = CaptionsState::new(summary, 0, status);
        captions.open();
        let mut rt = Runtime::new(
            Harness { captions },
            view,
            (900.0, 760.0),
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
    fn setup_shows_summary_model_and_language() {
        let rt = runtime(
            Some(AudioSummary {
                clips: 3,
                duration: 62.0,
            }),
            Some(ModelStatus::ready(140_000_000)),
        );
        for key in [
            "dialog/Generate captions",
            "model/status",
            "model/install",
            "captions/language",
            "captions/generate",
        ] {
            assert!(rt.find(key).is_some(), "{key} is laid out");
        }
    }

    #[test]
    fn silent_timeline_offers_no_generate_action() {
        let rt = runtime(None, Some(ModelStatus::missing(140_000_000)));
        assert!(rt.find("dialog/Generate captions").is_some());
        assert!(rt.find("captions/generate").is_none());
    }

    #[test]
    fn generate_moves_to_working_and_cancel_returns() {
        let mut rt = runtime(
            Some(AudioSummary {
                clips: 1,
                duration: 12.0,
            }),
            Some(ModelStatus::ready(140_000_000)),
        );
        tap(&mut rt, "captions/generate");
        assert_eq!(rt.state.captions.phase, Phase::Working);
        assert!(rt.find("captions/progress").is_some());
        assert!(rt.find("captions/cancel").is_some());

        tap(&mut rt, "captions/cancel");
        assert_eq!(rt.state.captions.phase, Phase::Setup);
    }

    #[test]
    fn install_and_error_states_keep_the_model_card() {
        let mut rt = runtime(
            Some(AudioSummary {
                clips: 2,
                duration: 30.0,
            }),
            Some(ModelStatus::missing(140_000_000)),
        );
        tap(&mut rt, "captions/install");
        assert_eq!(rt.state.captions.phase, Phase::Installing);
        assert!(rt.find("model/progress").is_some());

        rt.update(|s, _| {
            s.captions
                .fail("The download was interrupted.", Failure::Install);
        });
        rt.frame(0.3);
        assert_eq!(rt.state.captions.phase, Phase::Error);
        assert!(rt.find("model/status").is_some());
        assert!(rt.find("captions/retry").is_some());
    }

    #[test]
    fn done_state_reports_the_word_count() {
        let mut rt = runtime(
            Some(AudioSummary {
                clips: 1,
                duration: 8.0,
            }),
            Some(ModelStatus::ready(140_000_000)),
        );
        rt.update(|s, _| {
            s.captions.complete(Result {
                count: 4,
                words: 31,
                duration: 8.0,
                language: String::from("English"),
                warnings: Vec::new(),
            });
        });
        rt.frame(0.2);
        assert!(rt.find("dialog/Captions ready").is_some());
        assert!(rt.find("captions/review").is_some());
        assert!(rt.find("captions/again").is_some());
    }

    #[test]
    fn language_picker_selects_and_closes() {
        let mut rt = runtime(
            Some(AudioSummary {
                clips: 1,
                duration: 8.0,
            }),
            Some(ModelStatus::ready(1)),
        );
        tap(&mut rt, "captions/language");
        assert!(rt.state.captions.language_open);
        assert!(rt.find("captions/language/menu").is_some());
        tap(&mut rt, "captions/language/option/2");
        assert_eq!(rt.state.captions.language, 2);
        assert!(!rt.state.captions.language_open);
    }
}
