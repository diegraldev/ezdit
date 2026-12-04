//! Linux app-menu installation.
//!
//! `--install` (and the panel's Install link) copies the running binary to
//! `~/.local/bin`, the 256 px icon into the hicolor theme and a `.desktop`
//! entry into `~/.local/share/applications`. It never touches autostart.
//!
//! The paths are passed in explicitly so the whole flow can be exercised in a
//! temporary home directory by the unit tests.

use std::fs;
use std::path::{Path, PathBuf};

pub const BIN_NAME: &str = "ezdit-companion";
pub const DESKTOP_NAME: &str = "ezdit-companion.desktop";
pub const ICON_NAME: &str = "ezdit-companion.png";

const ICON_BYTES: &[u8] = include_bytes!("../assets/icon.png");

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallPaths {
    pub bin: PathBuf,
    pub icon: PathBuf,
    pub desktop: PathBuf,
}

impl InstallPaths {
    pub fn for_home(home: impl AsRef<Path>) -> Self {
        let data = home.as_ref().join(".local").join("share");
        Self {
            bin: home.as_ref().join(".local").join("bin").join(BIN_NAME),
            icon: data
                .join("icons")
                .join("hicolor")
                .join("256x256")
                .join("apps")
                .join(ICON_NAME),
            desktop: data.join("applications").join(DESKTOP_NAME),
        }
    }

    pub fn from_env() -> Result<Self, String> {
        let home = std::env::var_os("HOME")
            .filter(|home| !home.is_empty())
            .ok_or("HOME is not set, so there is nowhere to install ezdit companion")?;
        Ok(Self::for_home(PathBuf::from(home)))
    }
}

pub fn desktop_entry() -> String {
    "\
[Desktop Entry]
Type=Application
Version=1.0
Name=ezdit companion
Comment=Global mouse for ezdit
Exec=ezdit-companion
Icon=ezdit-companion
Terminal=false
Categories=AudioVideo;Utility;
Keywords=ezdit;screen recording;auto-zoom;global mouse;
StartupNotify=false
"
    .to_string()
}

/// Copy the running executable and its app-menu resources into `paths`.
pub fn install(exe: &Path, paths: &InstallPaths) -> Result<(), String> {
    if !exe.is_file() {
        return Err(format!(
            "cannot find the companion binary at {}",
            exe.display()
        ));
    }

    for dir in [
        paths.bin.parent(),
        paths.icon.parent(),
        paths.desktop.parent(),
    ]
    .into_iter()
    .flatten()
    {
        fs::create_dir_all(dir)
            .map_err(|error| format!("cannot create {}: {error}", dir.display()))?;
    }

    // Running the installed copy and pressing Install again must not truncate
    // the executable that is currently in use.
    if !same_file(exe, &paths.bin) {
        fs::copy(exe, &paths.bin)
            .map_err(|error| format!("cannot copy binary to {}: {error}", paths.bin.display()))?;
    }
    set_executable(&paths.bin)?;

    fs::write(&paths.icon, ICON_BYTES)
        .map_err(|error| format!("cannot write icon to {}: {error}", paths.icon.display()))?;
    fs::write(&paths.desktop, desktop_entry()).map_err(|error| {
        format!(
            "cannot write desktop entry to {}: {error}",
            paths.desktop.display()
        )
    })?;

    Ok(())
}

pub fn install_current_exe() -> Result<InstallPaths, String> {
    let paths = InstallPaths::from_env()?;
    let exe = std::env::current_exe()
        .map_err(|error| format!("cannot locate the running companion binary: {error}"))?;
    install(&exe, &paths)?;
    Ok(paths)
}

#[derive(Debug, Default)]
pub struct UninstallReport {
    pub removed: Vec<PathBuf>,
    pub missing: Vec<PathBuf>,
}

/// Remove only the files this installer owns. The pairing token is kept.
pub fn uninstall(paths: &InstallPaths) -> Result<UninstallReport, String> {
    let mut report = UninstallReport::default();
    for path in [&paths.desktop, &paths.icon, &paths.bin] {
        match fs::remove_file(path) {
            Ok(()) => report.removed.push(path.clone()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                report.missing.push(path.clone());
            }
            Err(error) => {
                return Err(format!("cannot remove {}: {error}", path.display()));
            }
        }
    }
    Ok(report)
}

pub fn is_installed(paths: &InstallPaths) -> bool {
    paths.desktop.is_file() && paths.bin.is_file()
}

fn same_file(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

#[cfg(unix)]
fn set_executable(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;

    let mut permissions = fs::metadata(path)
        .map_err(|error| format!("cannot read {}: {error}", path.display()))?
        .permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(path, permissions)
        .map_err(|error| format!("cannot make {} executable: {error}", path.display()))
}

#[cfg(not(unix))]
fn set_executable(_path: &Path) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_source(dir: &Path) -> PathBuf {
        let source = dir.join("downloaded-ezdit-companion");
        fs::write(&source, b"#!fake companion\n").expect("write fake binary");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&source).unwrap().permissions();
            permissions.set_mode(0o755);
            fs::set_permissions(&source, permissions).unwrap();
        }
        source
    }

    #[test]
    fn resolves_the_documented_home_paths() {
        let paths = InstallPaths::for_home("/home/demo");
        assert_eq!(
            paths.bin,
            PathBuf::from("/home/demo/.local/bin/ezdit-companion")
        );
        assert_eq!(
            paths.icon,
            PathBuf::from("/home/demo/.local/share/icons/hicolor/256x256/apps/ezdit-companion.png")
        );
        assert_eq!(
            paths.desktop,
            PathBuf::from("/home/demo/.local/share/applications/ezdit-companion.desktop")
        );
    }

    #[test]
    fn desktop_entry_matches_the_app_menu_contract() {
        let entry = desktop_entry();
        for line in [
            "Name=ezdit companion",
            "Comment=Global mouse for ezdit",
            "Exec=ezdit-companion",
            "Icon=ezdit-companion",
            "Categories=AudioVideo;Utility;",
            "Terminal=false",
        ] {
            assert!(entry.lines().any(|item| item == line), "missing {line:?}");
        }
    }

    #[test]
    fn install_writes_binary_icon_and_launcher() {
        let home = tempfile::tempdir().expect("temp home");
        let source_dir = tempfile::tempdir().expect("temp source");
        let source = fake_source(source_dir.path());
        let paths = InstallPaths::for_home(home.path());

        install(&source, &paths).expect("install succeeds");

        assert_eq!(
            fs::read(&paths.bin).expect("installed binary"),
            fs::read(&source).expect("source binary")
        );
        assert_eq!(fs::read(&paths.icon).expect("installed icon"), ICON_BYTES);
        assert_eq!(
            fs::read_to_string(&paths.desktop).expect("installed desktop entry"),
            desktop_entry()
        );
        assert!(is_installed(&paths));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&paths.bin).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o755);
        }
    }

    #[test]
    fn reinstalling_the_installed_binary_does_not_truncate_it() {
        let home = tempfile::tempdir().expect("temp home");
        let source_dir = tempfile::tempdir().expect("temp source");
        let source = fake_source(source_dir.path());
        let paths = InstallPaths::for_home(home.path());
        install(&source, &paths).expect("first install");
        let before = fs::read(&paths.bin).unwrap();

        install(&paths.bin, &paths).expect("reinstall from installed path");

        assert_eq!(fs::read(&paths.bin).unwrap(), before);
    }

    #[test]
    fn uninstall_removes_only_installed_files() {
        let home = tempfile::tempdir().expect("temp home");
        let source_dir = tempfile::tempdir().expect("temp source");
        let source = fake_source(source_dir.path());
        let paths = InstallPaths::for_home(home.path());
        install(&source, &paths).expect("install succeeds");

        let report = uninstall(&paths).expect("uninstall succeeds");

        assert_eq!(report.removed.len(), 3);
        assert!(report.missing.is_empty());
        assert!(!paths.bin.exists());
        assert!(!paths.icon.exists());
        assert!(!paths.desktop.exists());
        assert!(uninstall(&paths)
            .expect("second uninstall succeeds")
            .removed
            .is_empty());
    }
}
