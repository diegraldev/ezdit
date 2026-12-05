//! Timeline interaction state: viewport, springs, selection and the live playhead.
//!
//! The state is plain data owned by the app. Handlers mutate it between frames; [`TimelineState::poll`]
//! animates zoom and scroll, and publishes the playhead position through a [`Live`] value so
//! playback never rebuilds the element tree.

use ezdit_core::Transport;
use ezdit_editor::timeline_math::{DEFAULT_PIXELS_PER_SECOND, LABEL_WIDTH as LANE_LABEL_WIDTH};
use ezdit_editor::{
    TimeRange, TimelineLaneVisibility, TimelineSelection, anchored_scroll_left,
    clamp_pixels_per_second, time_at_cursor, time_to_x, visible_time_range,
};
use ezdit_model::{BlurBlockId, CaptionId, ClipId, KeystrokeId, Project, TrackId, ZoomId};
use rune::Live;

use super::geometry::{
    SPRING_REST, clamp_scroll, fit_pixels_per_second, spring_step, zoom_fraction,
};

/// Width of the fixed label column in points.
pub const LABEL_WIDTH: f64 = LANE_LABEL_WIDTH;

/// Which edge of a block a trim gesture moves.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Edge {
    /// The leading edge.
    Start,
    /// The trailing edge.
    End,
}

/// A timed block on a non-clip lane.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SegmentRef {
    /// An effects-lane zoom block.
    Zoom(ZoomId),
    /// A caption block.
    Caption(CaptionId),
    /// A keystroke chip.
    Keystroke(KeystrokeId),
    /// A blur / redaction block.
    Blur(BlurBlockId),
}

impl SegmentRef {
    /// Lane slug used in element keys.
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Zoom(_) => "zoom",
            Self::Caption(_) => "caption",
            Self::Keystroke(_) => "keystroke",
            Self::Blur(_) => "blur",
        }
    }

    /// The block id as a string, for keys and accessibility labels.
    #[must_use]
    pub fn id(&self) -> &str {
        match self {
            Self::Zoom(id) => id.as_str(),
            Self::Caption(id) => id.as_str(),
            Self::Keystroke(id) => id.as_str(),
            Self::Blur(id) => id.as_str(),
        }
    }

    /// The selection value this block maps to.
    #[must_use]
    pub fn selection(&self) -> TimelineSelection {
        match self {
            Self::Zoom(id) => TimelineSelection::Zoom(id.to_string()),
            Self::Caption(id) => TimelineSelection::Caption(id.to_string()),
            Self::Keystroke(id) => TimelineSelection::Keystroke(id.to_string()),
            Self::Blur(id) => TimelineSelection::Caption(id.to_string()),
        }
    }
}

/// An in-flight clip move.
#[derive(Clone, Debug)]
pub struct ClipDrag {
    /// Project snapshot taken when the press started.
    pub original: Project,
    /// The dragged clip.
    pub clip_id: ClipId,
    /// Track the clip started on.
    pub source_track: TrackId,
    /// The clip's start at the press.
    pub origin_start: f64,
    /// The clip's duration at the press.
    pub duration: f64,
    /// Track chosen by the latest move while the clip still renders on its source track.
    pub pending_track: Option<TrackId>,
    /// Start time chosen by the latest move.
    pub pending_start: f64,
}

/// An in-flight clip trim.
#[derive(Clone, Debug)]
pub struct TrimDrag {
    /// Project snapshot taken when the press started.
    pub original: Project,
    /// The trimmed clip.
    pub clip_id: ClipId,
    /// Which edge moves.
    pub edge: Edge,
}

/// An in-flight lane block move or trim.
#[derive(Clone, Debug)]
pub struct SegmentDrag {
    /// Project snapshot taken when the press started.
    pub original: Project,
    /// The block being edited.
    pub target: SegmentRef,
    /// `None` moves the whole block; `Some(edge)` trims it.
    pub edge: Option<Edge>,
    /// Block start at the press.
    pub start: f64,
    /// Block end at the press.
    pub end_on_timeline: f64,
}

/// What the pointer is currently manipulating.
#[derive(Clone, Debug)]
pub enum Drag {
    /// A clip is being moved (possibly across tracks).
    Clip(ClipDrag),
    /// A clip edge is being trimmed.
    Trim(TrimDrag),
    /// A zoom, caption, keystroke or blur block is being moved or trimmed.
    Segment(SegmentDrag),
    /// The playhead is being scrubbed on the ruler.
    Scrub,
}

/// Timeline viewport and interaction state.
pub struct TimelineState {
    /// Rendered pixels per second (springs toward [`Self::target_pixels_per_second`]).
    pub pixels_per_second: f64,
    /// Requested pixels per second.
    pub target_pixels_per_second: f64,
    /// Rendered horizontal scroll offset.
    pub scroll_left: f64,
    /// Requested horizontal scroll offset.
    pub target_scroll_left: f64,
    /// Vertical scroll offset inside the lane stack.
    pub scroll_top: f64,
    /// Lane viewport size from the last layout pass.
    pub viewport_width: f32,
    /// Lane viewport height from the last layout pass.
    pub viewport_height: f32,
    /// Current timeline selection.
    pub selection: Option<TimelineSelection>,
    /// Selected blur block (the shared selection enum has no blur variant).
    pub selected_blur: Option<BlurBlockId>,
    /// Magnetic snapping is on.
    pub snapping: bool,
    /// Collapsed state for the effects and captions lanes.
    pub lanes: TimelineLaneVisibility,
    /// Time of the active snap guide, if any.
    pub guide: Option<f64>,
    /// The gesture currently in flight.
    pub drag: Option<Drag>,

    zoom_velocity: f64,
    scroll_velocity: f64,
    playhead: Live<[f32; 2]>,
    playhead_ruler: Live<[f32; 2]>,
    playhead_time: f64,
}

impl std::fmt::Debug for TimelineState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TimelineState")
            .field("pixels_per_second", &self.pixels_per_second)
            .field("scroll_left", &self.scroll_left)
            .field("selection", &self.selection)
            .field("drag", &self.drag)
            .finish_non_exhaustive()
    }
}

impl Default for TimelineState {
    fn default() -> Self {
        let pixels_per_second = DEFAULT_PIXELS_PER_SECOND;
        let mut state = Self {
            pixels_per_second,
            target_pixels_per_second: pixels_per_second,
            scroll_left: 0.0,
            target_scroll_left: 0.0,
            scroll_top: 0.0,
            viewport_width: 0.0,
            viewport_height: 0.0,
            selection: None,
            selected_blur: None,
            snapping: true,
            lanes: TimelineLaneVisibility {
                effects: Some(false),
                captions: Some(false),
            },
            guide: None,
            drag: None,
            zoom_velocity: 0.0,
            scroll_velocity: 0.0,
            playhead: Live::new([LABEL_WIDTH as f32, 0.0]),
            playhead_ruler: Live::new([0.0, 0.0]),
            playhead_time: 0.0,
        };
        state.sync_playhead(0.0);
        state
    }
}

impl TimelineState {
    /// Builds default timeline state.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// The live playhead translation, bound with `El::live_offset`.
    #[must_use]
    pub fn playhead(&self) -> &Live<[f32; 2]> {
        &self.playhead
    }

    /// The playhead translation inside the ruler content (label column excluded).
    #[must_use]
    pub fn playhead_ruler(&self) -> &Live<[f32; 2]> {
        &self.playhead_ruler
    }

    /// Records the laid-out lane viewport and clamps both scroll axes to it.
    pub fn set_viewport(&mut self, width: f32, height: f32, content_height: f64, duration: f64) {
        if (self.viewport_width - width).abs() > 0.5 || (self.viewport_height - height).abs() > 0.5
        {
            self.viewport_width = width;
            self.viewport_height = height;
        }
        self.scroll_top = clamp_scroll(
            self.scroll_top,
            content_height,
            f64::from(self.viewport_height),
        );
        let max_scroll = Self::max_scroll(
            duration,
            self.target_pixels_per_second,
            f64::from(self.viewport_width),
        );
        self.target_scroll_left = self.target_scroll_left.clamp(0.0, max_scroll);
        self.scroll_left = self.scroll_left.clamp(0.0, max_scroll);
    }

    /// Horizontal scroll range for the current zoom and duration (track area, excluding labels).
    ///
    /// Content that already fits inside the visible lane width cannot scroll at all; overflowing
    /// content may scroll just past its end by a small margin so the boundary stays reachable.
    pub(crate) fn max_scroll(duration: f64, pixels_per_second: f64, viewport_width: f64) -> f64 {
        let visible_width = (viewport_width - LABEL_WIDTH).max(1.0);
        if !duration.is_finite() || duration <= 0.0 {
            return 0.0;
        }
        let content_width = time_to_x(duration, pixels_per_second);
        if !content_width.is_finite() || content_width <= visible_width {
            return 0.0;
        }
        (content_width - visible_width + 16.0).max(0.0)
    }

    /// Visible time window with a small overscan band.
    #[must_use]
    pub fn visible_range(&self) -> TimeRange {
        visible_time_range(
            self.scroll_left,
            f64::from(self.viewport_width),
            self.pixels_per_second,
            LABEL_WIDTH,
            120.0,
        )
    }

    /// Horizontal position of a time in viewport points, including the label column.
    #[must_use]
    pub fn x_for_time(&self, time: f64) -> f64 {
        LABEL_WIDTH + time_to_x(time, self.pixels_per_second) - self.scroll_left
    }

    /// Time under a viewport x offset (including the label column).
    #[must_use]
    pub fn time_at(&self, x: f64) -> f64 {
        time_at_cursor(self.scroll_left, x, self.pixels_per_second, LABEL_WIDTH)
    }

    /// Publishes the playhead for `time` without running a view pass.
    pub fn sync_playhead(&mut self, time: f64) {
        self.playhead_time = time.max(0.0);
        let x = self.x_for_time(self.playhead_time) as f32;
        self.playhead.set([x, 0.0]);
        self.playhead_ruler.set([x - LABEL_WIDTH as f32, 0.0]);
    }

    /// Re-publishes the playhead after a zoom or scroll change.
    pub fn resync_playhead(&mut self) {
        self.sync_playhead(self.playhead_time);
    }

    /// Animates zoom and scroll toward their targets and keeps the playhead live.
    ///
    /// Returns `true` only when the rendered zoom or scroll changed, which needs a new view pass.
    /// Playback publishes the playhead through `Live` and never asks for one.
    pub fn poll(&mut self, time: f64, dt: f64, duration: f64) -> bool {
        let max_scroll = Self::max_scroll(
            duration,
            self.target_pixels_per_second,
            f64::from(self.viewport_width),
        );
        self.target_scroll_left = self.target_scroll_left.clamp(0.0, max_scroll);
        let mut changed = false;
        let (zoom, zoom_velocity) = spring_step(
            self.pixels_per_second,
            self.zoom_velocity,
            self.target_pixels_per_second,
            dt,
        );
        if (zoom - self.target_pixels_per_second).abs() <= SPRING_REST
            && zoom_velocity.abs() <= SPRING_REST
        {
            if (self.pixels_per_second - self.target_pixels_per_second).abs() > f64::EPSILON {
                self.pixels_per_second = self.target_pixels_per_second;
                self.zoom_velocity = 0.0;
                changed = true;
            }
        } else {
            self.pixels_per_second = clamp_pixels_per_second(zoom);
            self.zoom_velocity = zoom_velocity;
            changed = true;
        }

        let (scroll, scroll_velocity) = spring_step(
            self.scroll_left,
            self.scroll_velocity,
            self.target_scroll_left,
            dt,
        );
        if (scroll - self.target_scroll_left).abs() <= SPRING_REST
            && scroll_velocity.abs() <= SPRING_REST
        {
            if (self.scroll_left - self.target_scroll_left).abs() > f64::EPSILON {
                self.scroll_left = self.target_scroll_left;
                self.scroll_velocity = 0.0;
                changed = true;
            }
        } else {
            self.scroll_left = scroll.max(0.0);
            self.scroll_velocity = scroll_velocity;
            changed = true;
        }

        let clamped = self.scroll_left.clamp(0.0, max_scroll);
        if (clamped - self.scroll_left).abs() > f64::EPSILON {
            self.scroll_left = clamped;
            self.scroll_velocity = 0.0;
        }
        self.sync_playhead(time);
        changed
    }

    /// Zooms to a new pixels-per-second, keeping the time under `anchor_x` fixed.
    ///
    /// The scroll target and rendered offset are clamped immediately so a zoom-out can never
    /// leave the viewport parked past the end of the project.
    pub fn zoom_to(&mut self, pixels_per_second: f64, anchor_x: Option<f32>, duration: f64) {
        let next = clamp_pixels_per_second(pixels_per_second);
        let offset = f64::from(anchor_x.unwrap_or(self.viewport_width * 0.5));
        let anchor_time = self.time_at(offset);
        self.target_pixels_per_second = next;
        let max_scroll = Self::max_scroll(duration, next, f64::from(self.viewport_width));
        self.target_scroll_left =
            anchored_scroll_left(anchor_time, next, offset, LABEL_WIDTH).clamp(0.0, max_scroll);
        self.scroll_left = self.scroll_left.clamp(0.0, max_scroll);
        if self.scroll_left > self.target_scroll_left {
            self.scroll_left = self.target_scroll_left;
        }
        self.scroll_velocity = 0.0;
    }

    /// Multiplies the zoom by `factor` around `anchor_x`.
    pub fn zoom_by(&mut self, factor: f64, anchor_x: Option<f32>, duration: f64) {
        self.zoom_to(self.target_pixels_per_second * factor, anchor_x, duration);
    }

    /// Sets the zoom from the toolbar slider's `0..=1` position.
    pub fn zoom_fraction_to(&mut self, fraction: f64, anchor_x: Option<f32>, duration: f64) {
        self.zoom_to(
            super::geometry::pixels_per_second_at(fraction),
            anchor_x,
            duration,
        );
    }

    /// The toolbar slider's current position.
    #[must_use]
    pub fn zoom_fraction(&self) -> f64 {
        zoom_fraction(self.target_pixels_per_second)
    }

    /// Frames the whole project in the lane viewport.
    pub fn fit(&mut self, duration: f64) {
        let width = f64::from(self.viewport_width) - LABEL_WIDTH;
        self.target_pixels_per_second = fit_pixels_per_second(duration, width);
        self.target_scroll_left = 0.0;
        self.scroll_top = 0.0;
    }

    /// Scrolls by a wheel delta, clamping both axes without momentum overshoot.
    pub fn scroll_by(&mut self, dx: f64, dy: f64, content_height: f64, duration: f64) {
        let dx = if dx.is_finite() { dx } else { 0.0 };
        let dy = if dy.is_finite() { dy } else { 0.0 };
        let viewport = f64::from(self.viewport_height);
        let max_scroll = Self::max_scroll(
            duration,
            self.target_pixels_per_second,
            f64::from(self.viewport_width),
        );
        self.target_scroll_left = (self.target_scroll_left - dx).clamp(0.0, max_scroll);
        self.scroll_left = (self.scroll_left - dx).clamp(0.0, max_scroll);
        self.scroll_velocity = 0.0;
        self.scroll_top = clamp_scroll(self.scroll_top + dy, content_height, viewport);
        self.resync_playhead();
    }

    /// Selects a clip and mirrors the selection into the store.
    pub fn select_clip(&mut self, clip_id: &ClipId, store: &mut ezdit_model::Store) {
        let selection = TimelineSelection::Clip(clip_id.to_string());
        if self.selection.as_ref() != Some(&selection) {
            self.selection = Some(selection);
        }
        store.select_clip(Some(clip_id.clone()));
    }

    /// Selects an arbitrary timeline block, clearing any clip selection.
    pub fn select_segment(&mut self, target: &SegmentRef, store: &mut ezdit_model::Store) {
        if let SegmentRef::Blur(id) = target {
            self.selected_blur = Some(id.clone());
            self.selection = None;
            store.select_clip(None);
            return;
        }
        self.selected_blur = None;
        self.selection = Some(target.selection());
        store.select_clip(None);
    }

    /// Whether a lane block is selected.
    #[must_use]
    pub fn segment_is_selected(&self, target: &SegmentRef) -> bool {
        match target {
            SegmentRef::Blur(id) => self.selected_blur.as_ref() == Some(id),
            other => self.is_selected(&other.selection()),
        }
    }

    /// Clears the selection.
    pub fn clear_selection(&mut self, store: &mut ezdit_model::Store) {
        self.selection = None;
        self.selected_blur = None;
        store.select_clip(None);
    }

    /// Whether `selection` is the current one.
    #[must_use]
    pub fn is_selected(&self, selection: &TimelineSelection) -> bool {
        self.selection.as_ref() == Some(selection)
    }

    /// Whether a clip is selected.
    #[must_use]
    pub fn clip_is_selected(&self, clip_id: &ClipId) -> bool {
        matches!(self.selection, Some(TimelineSelection::Clip(ref id)) if id == clip_id.as_str())
    }

    /// Starts a clip move gesture.
    pub fn begin_clip_drag(&mut self, project: &Project, clip_id: &ClipId, track_id: &TrackId) {
        let Some(clip) = project.find_clip(clip_id) else {
            return;
        };
        self.drag = Some(Drag::Clip(ClipDrag {
            original: project.clone(),
            clip_id: clip_id.clone(),
            source_track: track_id.clone(),
            origin_start: clip.start,
            duration: clip.duration,
            pending_track: None,
            pending_start: clip.start,
        }));
    }

    /// Starts a clip trim gesture.
    pub fn begin_trim(&mut self, project: &Project, clip_id: &ClipId, edge: Edge) {
        self.drag = Some(Drag::Trim(TrimDrag {
            original: project.clone(),
            clip_id: clip_id.clone(),
            edge,
        }));
    }

    /// Starts a lane block move or trim.
    pub fn begin_segment(
        &mut self,
        project: &Project,
        target: SegmentRef,
        edge: Option<Edge>,
        start: f64,
        end_on_timeline: f64,
    ) {
        self.drag = Some(Drag::Segment(SegmentDrag {
            original: project.clone(),
            target,
            edge,
            start,
            end_on_timeline,
        }));
    }

    /// Track that will receive the dragged clip on release.
    #[must_use]
    pub fn pending_drop_track(&self) -> Option<&TrackId> {
        match self.drag.as_ref() {
            Some(Drag::Clip(drag)) => drag.pending_track.as_ref(),
            _ => None,
        }
    }

    /// Ends the current gesture, keeping whatever the store already holds.
    pub fn end_drag(&mut self) {
        self.drag = None;
        self.guide = None;
    }

    /// Scrub on the ruler: seek and publish immediately.
    pub fn scrub(&mut self, transport: &Transport, x: f64, duration: f64) {
        let time = self.time_at(x).clamp(0.0, duration.max(0.0));
        transport.seek(time);
        self.sync_playhead(time);
        self.drag = Some(Drag::Scrub);
    }

    /// Keeps the playhead in view during playback while scrolling only when it leaves the band.
    pub fn follow_playhead(&mut self, time: f64) {
        let x = self.x_for_time(time);
        let left = LABEL_WIDTH;
        let right = f64::from(self.viewport_width) - 48.0;
        if x > right || x < left {
            self.target_scroll_left = (time_to_x(time, self.pixels_per_second) - 48.0).max(0.0);
            self.scroll_left = self.target_scroll_left;
        }
    }
}
