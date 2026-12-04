//! Compile-time brand assets, decoded once at startup.
//!
//! No files are read at runtime: the PNGs are embedded in the binary so an
//! installed copy is completely self-contained.

pub const APP_ID: &str = "ezdit-companion";

#[cfg(target_os = "linux")]
pub const LOGO_PNG: &[u8] = include_bytes!("../assets/logo.png");
#[cfg(any(target_os = "linux", target_os = "windows"))]
pub const ICON_PNG: &[u8] = include_bytes!("../assets/icon.png");
#[cfg(target_os = "macos")]
pub const TRAY_PNG: &[u8] = include_bytes!("../assets/tray.png");

#[derive(Debug, Clone)]
pub struct Bitmap {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

impl Bitmap {
    #[cfg(target_os = "linux")]
    pub fn into_color_image(self) -> eframe::egui::ColorImage {
        eframe::egui::ColorImage::from_rgba_unmultiplied(
            [self.width as usize, self.height as usize],
            &self.rgba,
        )
    }

    #[cfg(target_os = "linux")]
    pub fn into_window_icon(self) -> std::sync::Arc<eframe::egui::IconData> {
        std::sync::Arc::new(eframe::egui::IconData {
            rgba: self.rgba,
            width: self.width,
            height: self.height,
        })
    }

    pub fn into_tray_icon(self) -> Result<tray_icon::Icon, String> {
        tray_icon::Icon::from_rgba(self.rgba, self.width, self.height)
            .map_err(|error| format!("invalid tray icon: {error}"))
    }
}

pub fn decode_png(bytes: &[u8], name: &str) -> Result<Bitmap, String> {
    let image = image::load_from_memory_with_format(bytes, image::ImageFormat::Png)
        .map_err(|error| format!("cannot decode embedded {name}: {error}"))?
        .to_rgba8();
    Ok(Bitmap {
        width: image.width(),
        height: image.height(),
        rgba: image.into_raw(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_assets_decode_with_alpha() {
        let embedded: &[(&[u8], &str)] = &[
            #[cfg(target_os = "linux")]
            (LOGO_PNG, "logo.png"),
            #[cfg(any(target_os = "linux", target_os = "windows"))]
            (ICON_PNG, "icon.png"),
            #[cfg(target_os = "macos")]
            (TRAY_PNG, "tray.png"),
        ];
        for (bytes, name) in embedded {
            let bitmap = decode_png(bytes, name).expect("asset decodes");
            assert!(bitmap.width > 0 && bitmap.height > 0);
            assert_eq!(
                bitmap.rgba.len(),
                bitmap.width as usize * bitmap.height as usize * 4
            );
        }
    }
}
