//! Compact status panel and system-tray integration.
//!
//! The panel is deliberately small: a logo, one live status line, the pairing
//! token, and the actions people need. It is not an app shell. Closing the
//! panel hides it (on Wayland, where a client cannot hide a mapped surface, the
//! window is closed and recreated on demand) while the bridge keeps serving
//! from the tray. Quit is the only path that stops the server.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use eframe::egui;
use egui::load::SizedTexture;
use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

use crate::assets;
use crate::backend;
use crate::hub::Hub;
use crate::platform;

const EDITOR_URL: &str = platform::EDITOR_URL;

const CANVAS: egui::Color32 = egui::Color32::from_rgb(0x08, 0x08, 0x07);
const PANEL: egui::Color32 = egui::Color32::from_rgb(0x10, 0x10, 0x0f);
const PANEL_ALT: egui::Color32 = egui::Color32::from_rgb(0x18, 0x18, 0x16);
const BORDER: egui::Color32 = egui::Color32::from_rgb(0x2a, 0x29, 0x23);
const BONE: egui::Color32 = egui::Color32::from_rgb(0xe9, 0xe4, 0xd8);
const BONE_HOVER: egui::Color32 = egui::Color32::from_rgb(0xf3, 0xef, 0xe6);
const BONE_ACTIVE: egui::Color32 = egui::Color32::from_rgb(0xd6, 0xd0, 0xc2);
const STEEL: egui::Color32 = egui::Color32::from_rgb(0xa9, 0xbc, 0xc9);
const MUTED: egui::Color32 = egui::Color32::from_rgb(0x8c, 0x88, 0x7d);
const DANGER: egui::Color32 = egui::Color32::from_rgb(0xc9, 0x7a, 0x6b);
const PILL_START: egui::Color32 = egui::Color32::from_rgb(0x1a, 0x1a, 0x17);
const PILL_LISTEN: egui::Color32 = egui::Color32::from_rgb(0x18, 0x23, 0x28);
const PILL_CONNECTED: egui::Color32 = egui::Color32::from_rgb(0x24, 0x23, 0x1d);
const PILL_ERROR: egui::Color32 = egui::Color32::from_rgb(0x2c, 0x1e, 0x1a);

const MENU_SHOW: &str = "show";
const MENU_COPY: &str = "copy";
const MENU_OPEN: &str = "open";
const MENU_QUIT: &str = "quit";

pub(crate) enum Wake {
    Show,
    Quit,
}

/// Shared state between the tray thread, the single-instance socket, the panel
/// and the main loop that owns the server.
pub struct Controller {
    running: Arc<AtomicBool>,
    quitting: AtomicBool,
    visible: AtomicBool,
    context: Mutex<Option<egui::Context>>,
    wake: mpsc::Sender<Wake>,
    tray_ready: AtomicBool,
    tray_error: Mutex<Option<String>>,
}

impl Controller {
    fn new(wake: mpsc::Sender<Wake>) -> Self {
        Self {
            running: Arc::new(AtomicBool::new(true)),
            quitting: AtomicBool::new(false),
            visible: AtomicBool::new(true),
            context: Mutex::new(None),
            wake,
            tray_ready: AtomicBool::new(false),
            tray_error: Mutex::new(None),
        }
    }

    pub fn running(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    pub fn running_flag(&self) -> Arc<AtomicBool> {
        self.running.clone()
    }

    pub fn quitting(&self) -> bool {
        self.quitting.load(Ordering::SeqCst)
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
    }

    pub fn tray_ready(&self) -> bool {
        self.tray_ready.load(Ordering::SeqCst)
    }

    pub fn tray_error(&self) -> Option<String> {
        self.tray_error.lock().ok().and_then(|error| error.clone())
    }

    fn set_tray_ready(&self) {
        self.tray_ready.store(true, Ordering::SeqCst);
        if let Ok(mut error) = self.tray_error.lock() {
            *error = None;
        }
    }

    fn set_tray_error(&self, message: String) {
        if let Ok(mut error) = self.tray_error.lock() {
            *error = Some(message);
        }
    }

    fn set_context(&self, ctx: egui::Context) {
        if let Ok(mut context) = self.context.lock() {
            *context = Some(ctx);
        }
    }

    fn clear_context(&self) {
        if let Ok(mut context) = self.context.lock() {
            *context = None;
        }
    }

    fn context(&self) -> Option<egui::Context> {
        self.context.lock().ok().and_then(|context| context.clone())
    }

    fn mark_hidden(&self) {
        self.visible.store(false, Ordering::SeqCst);
    }

    pub fn show(&self) {
        self.visible.store(true, Ordering::SeqCst);
        if let Some(ctx) = self.context() {
            show_panel_ctx(&ctx);
        } else {
            let _ = self.wake.send(Wake::Show);
        }
    }

    pub fn hide(&self) {
        self.mark_hidden();
        if let Some(ctx) = self.context() {
            // winit cannot hide a mapped Wayland surface. Close the window
            // instead; the main loop recreates it when Show is selected.
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            ctx.request_repaint();
        }
    }

    pub fn toggle(&self) {
        if self.visible.load(Ordering::SeqCst) {
            self.hide();
        } else {
            self.show();
        }
    }

    pub fn quit(&self) {
        self.quitting.store(true, Ordering::SeqCst);
        self.running.store(false, Ordering::SeqCst);
        if let Some(ctx) = self.context() {
            ctx.send_viewport_cmd(egui::ViewportCommand::Visible(true));
            ctx.request_repaint();
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
        } else {
            let _ = self.wake.send(Wake::Quit);
        }
    }

    fn copy_token(&self, token: &str) {
        if let Some(ctx) = self.context() {
            ctx.copy_text(token.to_string());
            ctx.request_repaint();
        } else if let Ok(mut clipboard) = arboard::Clipboard::new() {
            let _ = clipboard.set_text(token.to_string());
        }
    }
}

pub fn controller() -> (Arc<Controller>, mpsc::Receiver<Wake>) {
    let (wake, receiver) = mpsc::channel();
    (Arc::new(Controller::new(wake)), receiver)
}

#[derive(Clone)]
pub struct Launch {
    pub token: String,
    pub port: Option<u16>,
    pub hub: Arc<Hub>,
    pub startup_error: Option<String>,
    pub backend_error: Option<String>,
    pub controller: Arc<Controller>,
}

pub fn run(launch: Launch, wake_rx: mpsc::Receiver<Wake>) -> Result<(), String> {
    let window_icon = assets::decode_png(assets::ICON_PNG, "icon.png")
        .ok()
        .map(assets::Bitmap::into_window_icon);

    #[cfg(target_os = "linux")]
    spawn_tray_thread(launch.controller.clone());
    spawn_event_pump(launch.controller.clone(), launch.token.clone());

    loop {
        let app_launch = launch.clone();
        let mut viewport = egui::ViewportBuilder::default()
            .with_title("ezdit companion")
            .with_inner_size([320.0, 260.0])
            .with_min_inner_size([320.0, 260.0])
            .with_max_inner_size([320.0, 260.0])
            .with_resizable(false);
        if let Some(icon) = &window_icon {
            viewport = viewport.with_icon(icon.clone());
        }

        let native = eframe::NativeOptions {
            viewport,
            ..Default::default()
        };

        let result = eframe::run_native(
            "ezdit companion",
            native,
            Box::new(move |cc| Ok(Box::new(CompanionApp::new(cc, app_launch)))),
        );
        launch.controller.clear_context();
        launch.controller.mark_hidden();

        result.map_err(|error| error.to_string())?;

        if launch.controller.quitting() || !launch.controller.running() {
            return Ok(());
        }

        // The window is closed rather than hidden. Wait until the tray (or a
        // second launch) asks for it again.
        match wake_rx.recv() {
            Ok(Wake::Show) => {}
            Ok(Wake::Quit) | Err(_) => return Ok(()),
        }
    }
}

struct Note {
    text: String,
    color: egui::Color32,
    detail: Option<String>,
}

struct CompanionApp {
    logo: egui::TextureHandle,
    launch: Launch,
    copied_at: Option<f64>,
    note: Option<Note>,
    installed: bool,
}

impl CompanionApp {
    fn new(cc: &eframe::CreationContext<'_>, launch: Launch) -> Self {
        configure_style(&cc.egui_ctx);
        launch.controller.set_context(cc.egui_ctx.clone());

        let logo = assets::decode_png(assets::LOGO_PNG, "logo.png")
            .map(assets::Bitmap::into_color_image)
            .map(|image| {
                cc.egui_ctx
                    .load_texture("ezdit-logo", image, egui::TextureOptions::LINEAR)
            })
            .expect("the embedded ezdit logo is a valid PNG");

        Self {
            logo,
            launch,
            copied_at: None,
            note: None,
            installed: crate::install::InstallPaths::from_env()
                .map(|paths| crate::install::is_installed(&paths))
                .unwrap_or(false),
        }
    }

    fn status(&self) -> StatusView {
        if let Some(error) = &self.launch.startup_error {
            return StatusView {
                status: Status::Error,
                detail: "Could not start the bridge".into(),
                hint: Some(error.clone()),
            };
        }
        if let Some(error) = &self.launch.backend_error {
            return StatusView {
                status: Status::Error,
                detail: "Input backend unavailable".into(),
                hint: Some(format!("{error}\n\n{}", backend::permission_hint())),
            };
        }
        match self.launch.port {
            None => StatusView {
                status: Status::Starting,
                detail: "Starting the local bridge…".into(),
                hint: None,
            },
            Some(_) if self.launch.hub.connected_clients() > 0 => StatusView {
                status: Status::Connected,
                detail: "Connected to the editor".into(),
                hint: Some(if self.launch.hub.session_active() {
                    "Recording — global mouse is live.".into()
                } else {
                    "Paired. Events start when you begin recording.".into()
                }),
            },
            Some(_) => StatusView {
                status: Status::Listening,
                detail: "Waiting for ezdit".into(),
                hint: Some("Open ezdit and paste the pairing token.".into()),
            },
        }
    }

    fn note(&self) -> Note {
        if let Some(note) = &self.note {
            return Note {
                text: note.text.clone(),
                color: note.color,
                detail: note.detail.clone(),
            };
        }
        if let Some(error) = self.launch.controller.tray_error() {
            return Note {
                text: "No tray — closing quits.".into(),
                color: DANGER,
                detail: Some(error),
            };
        }
        if !self.launch.controller.tray_ready() {
            return Note {
                text: "Starting the tray icon…".into(),
                color: MUTED,
                detail: None,
            };
        }
        Note {
            text: "Stays in the tray while you record.".into(),
            color: MUTED,
            detail: None,
        }
    }

    #[cfg(target_os = "linux")]
    fn install(&mut self) {
        match crate::install::install_current_exe() {
            Ok(_) => {
                self.installed = true;
                self.note = Some(Note {
                    text: "Installed. Open it from your app menu.".into(),
                    color: STEEL,
                    detail: None,
                });
            }
            Err(error) => {
                self.note = Some(Note {
                    text: "Install failed".into(),
                    color: DANGER,
                    detail: Some(error),
                });
            }
        }
    }

    fn open_editor(&mut self) {
        if let Err(error) = platform::open_url(EDITOR_URL) {
            self.note = Some(Note {
                text: "Could not open the browser".into(),
                color: DANGER,
                detail: Some(error),
            });
        }
    }

    fn token_card(&mut self, ui: &mut egui::Ui) {
        let now = ui.input(|input| input.time);
        let copied = self.copied_at.is_some_and(|at| now - at < 1.5);
        let url = self
            .launch
            .port
            .map(|port| format!("ws://127.0.0.1:{port}"))
            .unwrap_or_else(|| "starting…".into());

        card(ui, |ui| {
            ui.horizontal(|ui| {
                ui.label(egui::RichText::new("PAIRING TOKEN").size(8.5).color(MUTED));
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    ui.label(egui::RichText::new(url).monospace().size(8.0).color(MUTED));
                });
            });
            ui.horizontal(|ui| {
                ui.label(
                    egui::RichText::new(&self.launch.token)
                        .monospace()
                        .size(15.0)
                        .color(BONE),
                );
                ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                    let copy = egui::Button::new(
                        egui::RichText::new(if copied { "Copied" } else { "Copy" })
                            .size(9.5)
                            .color(if copied { STEEL } else { BONE }),
                    )
                    .fill(PANEL_ALT)
                    .stroke(egui::Stroke::new(1.0_f32, BORDER))
                    .corner_radius(egui::CornerRadius::same(6))
                    .min_size(egui::vec2(50.0, 22.0));
                    if ui.add(copy).clicked() {
                        ui.ctx().copy_text(self.launch.token.clone());
                        self.copied_at = Some(now);
                    }
                });
            });
        });
    }
}

impl eframe::App for CompanionApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        if self.launch.controller.quitting() || !self.launch.controller.running() {
            self.launch.controller.stop();
            ctx.send_viewport_cmd(egui::ViewportCommand::Close);
            return;
        }

        if ctx.input(|input| input.viewport().close_requested()) {
            if !self.launch.controller.tray_ready() {
                // No tray to reach after closing: stop instead of leaving an
                // invisible process behind.
                self.launch.controller.stop();
            } else {
                // Closing the window is the only reliable way to hide on
                // Wayland; run() recreates it when Show is selected.
                self.launch.controller.mark_hidden();
            }
        }

        let status = self.status();
        let note = self.note();

        egui::CentralPanel::default()
            .frame(
                egui::Frame::new()
                    .fill(CANVAS)
                    .inner_margin(egui::Margin::same(14)),
            )
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.add(egui::Image::from_texture(SizedTexture::new(
                        self.logo.id(),
                        egui::vec2(32.0, 32.0),
                    )));
                    ui.add_space(4.0);
                    ui.vertical(|ui| {
                        ui.spacing_mut().item_spacing.y = 1.0;
                        ui.label(
                            egui::RichText::new("ezdit companion")
                                .size(14.0)
                                .strong()
                                .color(BONE),
                        );
                        ui.label(
                            egui::RichText::new("Global mouse for ezdit")
                                .size(9.5)
                                .color(MUTED),
                        );
                    });
                });

                ui.add_space(8.0);

                ui.horizontal(|ui| {
                    status_pill(ui, status.status);
                    ui.add_space(4.0);
                    let response = ui.add(
                        egui::Label::new(egui::RichText::new(&status.detail).size(11.0).color(
                            if status.status == Status::Error {
                                DANGER
                            } else {
                                BONE
                            },
                        ))
                        .truncate(),
                    );
                    if let Some(hint) = &status.hint {
                        response.on_hover_text(hint);
                    }
                });

                ui.add_space(7.0);
                self.token_card(ui);
                ui.add_space(9.0);

                if primary_button(ui, "Open ezdit").clicked() {
                    self.open_editor();
                }

                ui.add_space(4.0);
                let response = ui.add(
                    egui::Label::new(egui::RichText::new(&note.text).size(9.0).color(note.color))
                        .truncate(),
                );
                if let Some(detail) = &note.detail {
                    response.on_hover_text(detail);
                }

                ui.add_space(3.0);
                ui.horizontal(|ui| {
                    if ui
                        .add(
                            egui::Button::new(
                                egui::RichText::new(if self.installed {
                                    "Reinstall app"
                                } else {
                                    "Install app"
                                })
                                .size(9.5)
                                .color(STEEL),
                            )
                            .frame(false),
                        )
                        .clicked()
                    {
                        self.install();
                    }

                    ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                        if quiet_button(ui, "Quit").clicked() {
                            self.launch.controller.quit();
                        }
                    });
                });
            });

        ctx.request_repaint_after(Duration::from_millis(400));
    }

    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        self.launch.controller.clear_context();
        self.launch.controller.mark_hidden();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Status {
    Starting,
    Listening,
    Connected,
    Error,
}

struct StatusView {
    status: Status,
    detail: String,
    hint: Option<String>,
}

fn configure_style(ctx: &egui::Context) {
    let mut style = (*ctx.style()).clone();
    style.visuals = egui::Visuals::dark();
    style.visuals.panel_fill = CANVAS;
    style.visuals.window_fill = CANVAS;
    style.visuals.extreme_bg_color = PANEL;
    style.visuals.faint_bg_color = PANEL_ALT;
    style.visuals.override_text_color = Some(BONE);
    style.visuals.hyperlink_color = STEEL;
    style.visuals.selection.bg_fill = egui::Color32::from_rgb(0x2b, 0x3a, 0x43);
    style.visuals.selection.stroke = egui::Stroke::new(1.0_f32, STEEL);
    style.visuals.widgets.noninteractive.bg_stroke = egui::Stroke::new(1.0_f32, BORDER);
    style.visuals.widgets.inactive.weak_bg_fill = PANEL_ALT;
    style.visuals.widgets.inactive.bg_stroke = egui::Stroke::new(1.0_f32, BORDER);
    style.visuals.widgets.hovered.weak_bg_fill = egui::Color32::from_rgb(0x20, 0x1f, 0x1b);
    style.visuals.widgets.hovered.bg_stroke = egui::Stroke::new(1.0_f32, BONE);
    style.visuals.widgets.active.weak_bg_fill = PANEL_ALT;
    style.visuals.widgets.active.bg_stroke = egui::Stroke::new(1.0_f32, STEEL);
    style.spacing.item_spacing = egui::vec2(6.0, 4.0);
    style.spacing.button_padding = egui::vec2(10.0, 5.0);
    style
        .text_styles
        .insert(egui::TextStyle::Body, egui::FontId::proportional(11.0));
    style
        .text_styles
        .insert(egui::TextStyle::Button, egui::FontId::proportional(10.0));
    style
        .text_styles
        .insert(egui::TextStyle::Small, egui::FontId::proportional(9.0));
    ctx.set_style(style);
}

fn card(ui: &mut egui::Ui, add: impl FnOnce(&mut egui::Ui)) {
    let width = ui.available_width();
    egui::Frame::new()
        .fill(PANEL)
        .stroke(egui::Stroke::new(1.0_f32, BORDER))
        .corner_radius(egui::CornerRadius::same(9))
        .inner_margin(egui::Margin::symmetric(10, 7))
        .show(ui, |ui| {
            ui.set_width(width - 20.0);
            add(ui);
        });
}

fn primary_button(ui: &mut egui::Ui, text: &str) -> egui::Response {
    let width = ui.available_width();
    ui.scope(|ui| {
        let widgets = &mut ui.style_mut().visuals.widgets;
        widgets.inactive.weak_bg_fill = BONE;
        widgets.hovered.weak_bg_fill = BONE_HOVER;
        widgets.active.weak_bg_fill = BONE_ACTIVE;
        widgets.inactive.bg_stroke = egui::Stroke::NONE;
        widgets.hovered.bg_stroke = egui::Stroke::NONE;
        widgets.active.bg_stroke = egui::Stroke::NONE;
        ui.add_sized(
            [width, 31.0],
            egui::Button::new(egui::RichText::new(text).size(11.5).strong().color(CANVAS))
                .corner_radius(egui::CornerRadius::same(8)),
        )
    })
    .inner
}

fn quiet_button(ui: &mut egui::Ui, text: &str) -> egui::Response {
    ui.add(
        egui::Button::new(egui::RichText::new(text).size(9.5).color(MUTED))
            .fill(PANEL)
            .stroke(egui::Stroke::new(1.0_f32, BORDER))
            .corner_radius(egui::CornerRadius::same(6))
            .min_size(egui::vec2(50.0, 22.0)),
    )
}

fn status_pill(ui: &mut egui::Ui, status: Status) {
    let (label, color, fill) = match status {
        Status::Starting => ("Starting", MUTED, PILL_START),
        Status::Listening => ("Listening", STEEL, PILL_LISTEN),
        Status::Connected => ("Connected", BONE, PILL_CONNECTED),
        Status::Error => ("Error", DANGER, PILL_ERROR),
    };
    let galley =
        ui.painter()
            .layout_no_wrap(label.to_string(), egui::FontId::proportional(9.5), color);
    let width = 17.0 + galley.size().x + 8.0;
    let (rect, _) = ui.allocate_exact_size(egui::vec2(width, 20.0), egui::Sense::hover());
    let painter = ui.painter();
    painter.rect_filled(rect, egui::CornerRadius::same(10), fill);
    painter.circle_filled(egui::pos2(rect.left() + 9.0, rect.center().y), 3.0, color);
    painter.galley(
        egui::pos2(rect.left() + 16.0, rect.center().y - galley.size().y / 2.0),
        galley,
        color,
    );
}

fn show_panel_ctx(ctx: &egui::Context) {
    ctx.send_viewport_cmd(egui::ViewportCommand::Visible(true));
    ctx.send_viewport_cmd(egui::ViewportCommand::Focus);
    ctx.request_repaint();
}

fn spawn_event_pump(controller: Arc<Controller>, token: String) {
    std::thread::spawn(move || loop {
        if !controller.running() {
            break;
        }

        while let Ok(event) = MenuEvent::receiver().try_recv() {
            match event.id.as_ref() {
                MENU_SHOW => controller.show(),
                MENU_COPY => controller.copy_token(&token),
                MENU_OPEN => {
                    let _ = platform::open_url(EDITOR_URL);
                }
                MENU_QUIT => {
                    controller.quit();
                    return;
                }
                _ => {}
            }
        }

        while let Ok(event) = TrayIconEvent::receiver().try_recv() {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                controller.toggle();
            }
        }

        std::thread::sleep(Duration::from_millis(80));
    });
}

fn build_tray_icon() -> Result<tray_icon::TrayIcon, String> {
    let menu = Menu::new();
    let show = MenuItem::with_id(MENU_SHOW, "Show status", true, None);
    let separator = PredefinedMenuItem::separator();
    let copy = MenuItem::with_id(MENU_COPY, "Copy pairing token", true, None);
    let open = MenuItem::with_id(MENU_OPEN, "Open ezdit", true, None);
    let separator_two = PredefinedMenuItem::separator();
    let quit = MenuItem::with_id(MENU_QUIT, "Quit", true, None);
    for item in [
        &show as &dyn tray_icon::menu::IsMenuItem,
        &separator,
        &copy,
        &open,
        &separator_two,
        &quit,
    ] {
        menu.append(item)
            .map_err(|error| format!("cannot build the tray menu: {error}"))?;
    }

    let icon = assets::decode_png(assets::ICON_PNG, "tray icon")?.into_tray_icon()?;

    let builder = TrayIconBuilder::new()
        .with_id(assets::APP_ID)
        .with_tooltip("ezdit companion — global mouse for ezdit")
        .with_menu(Box::new(menu))
        .with_menu_on_left_click(false)
        .with_icon(icon);

    builder
        .build()
        .map_err(|error| format!("cannot create the tray icon: {error}"))
}

#[cfg(target_os = "linux")]
fn spawn_tray_thread(controller: Arc<Controller>) {
    std::thread::spawn(move || {
        if let Err(error) = gtk::init() {
            controller.set_tray_error(format!("GTK could not start: {error}"));
            return;
        }
        match build_tray_icon() {
            Ok(_tray) => {
                controller.set_tray_ready();
                // Menu callbacks are delivered by the GTK loop on this thread.
                // The tray icon lives until the process exits.
                gtk::main();
            }
            Err(error) => controller.set_tray_error(error),
        }
    });
}
