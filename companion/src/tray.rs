//! Windows and macOS tray-only companion.
//!
//! These platforms have a native tray/menu-bar popover, so there is no app
//! window at all: the tray menu shows the live status and offers Open ezdit and
//! Quit. The pairing token and loopback URL stay internal. Linux keeps a small
//! panel because niri/Wayland has no tray popover surface.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tray_icon::{TrayIcon, TrayIconBuilder};
use winit::application::ApplicationHandler;
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop};
use winit::window::WindowId;

use crate::assets;
use crate::backend;
use crate::hub::{ConnectionState, Hub};
use crate::platform;

const MENU_TOGGLE: &str = "toggle";
const MENU_OPEN: &str = "open";
const MENU_QUIT: &str = "quit";

const TICK: Duration = Duration::from_millis(200);

pub struct Config {
    pub port: Option<u16>,
    pub hub: Arc<Hub>,
    pub startup_error: Option<String>,
    pub backend_error: Option<String>,
    pub running: Arc<AtomicBool>,
}

pub fn run(config: Config) -> Result<(), String> {
    let mut builder = EventLoop::builder();
    #[cfg(target_os = "macos")]
    {
        use winit::platform::macos::{ActivationPolicy, EventLoopBuilderExtMacOS};
        builder.with_activation_policy(ActivationPolicy::Accessory);
    }
    let event_loop = builder
        .build()
        .map_err(|error| format!("cannot create the tray event loop: {error}"))?;

    let mut app = TrayApp {
        config,
        ui: None,
        error: None,
    };
    let result = event_loop
        .run_app(&mut app)
        .map_err(|error| format!("tray event loop failed: {error}"));

    if let Some(error) = app.error {
        return Err(error);
    }
    result
}

struct TrayApp {
    config: Config,
    ui: Option<TrayUi>,
    error: Option<String>,
}

impl ApplicationHandler for TrayApp {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.ui.is_some() {
            return;
        }
        match TrayUi::build(&self.config) {
            Ok(ui) => {
                self.ui = Some(ui);
                #[cfg(target_os = "windows")]
                detach_console();
            }
            Err(error) => {
                eprintln!("fatal: {error}");
                self.error = Some(error);
                self.config.running.store(false, Ordering::SeqCst);
                event_loop.exit();
            }
        }
    }

    fn window_event(
        &mut self,
        _event_loop: &ActiveEventLoop,
        _window_id: WindowId,
        _event: WindowEvent,
    ) {
        // The tray build has no application window.
    }

    fn about_to_wait(&mut self, event_loop: &ActiveEventLoop) {
        if !self.config.running.load(Ordering::SeqCst) {
            event_loop.exit();
            return;
        }

        if let Some(ui) = &mut self.ui {
            if ui.tick(&self.config) {
                self.config.running.store(false, Ordering::SeqCst);
                event_loop.exit();
                return;
            }
        }

        event_loop.set_control_flow(ControlFlow::WaitUntil(Instant::now() + TICK));
    }
}

struct TrayUi {
    tray: TrayIcon,
    menu: Menu,
    status_menu: Submenu,
    status: MenuItem,
    toggle: MenuItem,
    status_text: String,
    status_visible: bool,
}

impl TrayUi {
    fn build(config: &Config) -> Result<Self, String> {
        let status_text = format!("● {}", status_text(config));

        let status = MenuItem::new(status_text.clone(), false, None);
        let status_menu = Submenu::with_items("Status", true, &[&status])
            .map_err(|error| format!("cannot build the status menu: {error}"))?;

        let toggle = MenuItem::with_id(MENU_TOGGLE, "Hide status", true, None);
        let open = MenuItem::with_id(MENU_OPEN, "Open ezdit", true, None);
        let quit = MenuItem::with_id(MENU_QUIT, "Quit", true, None);
        let separator = PredefinedMenuItem::separator();
        let menu = Menu::with_items(&[&toggle, &status_menu, &open, &separator, &quit])
            .map_err(|error| format!("cannot build the tray menu: {error}"))?;

        #[cfg(target_os = "macos")]
        let icon_bytes = assets::TRAY_PNG;
        #[cfg(target_os = "windows")]
        let icon_bytes = assets::ICON_PNG;
        let icon = assets::decode_png(icon_bytes, "tray icon")?.into_tray_icon()?;

        let tray = TrayIconBuilder::new()
            .with_id(assets::APP_ID)
            .with_tooltip(tooltip(config))
            .with_menu(Box::new(menu.clone()))
            .with_menu_on_left_click(true)
            .with_icon(icon);

        #[cfg(target_os = "macos")]
        let tray = tray.with_icon_as_template(true);

        let tray = tray
            .build()
            .map_err(|error| format!("cannot create the tray icon: {error}"))?;

        Ok(Self {
            tray,
            menu,
            status_menu,
            status,
            toggle,
            status_text,
            status_visible: true,
        })
    }

    /// Returns true when Quit was selected.
    fn tick(&mut self, config: &Config) -> bool {
        while let Ok(event) = MenuEvent::receiver().try_recv() {
            match event.id.as_ref() {
                MENU_TOGGLE => self.toggle_status(),
                MENU_OPEN => {
                    if let Err(error) = platform::open_url(platform::EDITOR_URL) {
                        eprintln!("{error}");
                    }
                }
                MENU_QUIT => return true,
                _ => {}
            }
        }

        self.refresh(config);
        false
    }

    /// There is no window in the tray-only build, so Show/Hide controls the
    /// status entry itself. Show always brings back the live status text.
    fn toggle_status(&mut self) {
        self.status_visible = !self.status_visible;
        self.toggle.set_text(if self.status_visible {
            "Hide status"
        } else {
            "Show status"
        });
        let result = if self.status_visible {
            self.menu.insert(&self.status_menu, 1)
        } else {
            self.menu.remove(&self.status_menu)
        };
        if let Err(error) = result {
            eprintln!("warning: cannot update the tray status entry: {error}");
        }
    }

    fn refresh(&mut self, config: &Config) {
        let text = status_text(config);
        if text != self.status_text {
            self.status_text = text.clone();
            self.status.set_text(format!("● {text}"));
            let _ = self.tray.set_tooltip(Some(tooltip(config)));
        }
    }
}

fn status_text(config: &Config) -> String {
    if config.startup_error.is_some() {
        return "Error — could not start the local bridge".into();
    }
    if config.backend_error.is_some() {
        return "Error — input backend unavailable".into();
    }
    match config.port {
        None => "Starting the local bridge…".into(),
        Some(_) if config.hub.connection() == ConnectionState::Connected => {
            if config.hub.session_active() {
                "Connected to the editor · recording".into()
            } else {
                "Connected to the editor".into()
            }
        }
        Some(_) => "Listening — waiting for ezdit".into(),
    }
}

/// Error detail for the tray tooltip, where the platform supports one.
fn tooltip(config: &Config) -> String {
    let status = status_text(config);
    let detail = config
        .startup_error
        .clone()
        .or_else(|| config.backend_error.clone());
    match detail {
        Some(error) => {
            let hint = if config.backend_error.is_some() {
                format!("\n\n{}", backend::permission_hint())
            } else {
                String::new()
            };
            format!("ezdit companion — {status}\n\n{error}{hint}")
        }
        None => format!("ezdit companion — {status}"),
    }
}

#[cfg(target_os = "windows")]
fn detach_console() {
    use windows_sys::Win32::System::Console::FreeConsole;
    // SAFETY: FreeConsole just detaches this process from its console; the
    // handle is not used afterwards.
    unsafe {
        FreeConsole();
    }
}
