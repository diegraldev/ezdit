//! Physical key code to `KeyboardEvent.code` / `key` mapping.
//!
//! Layouts are not resolved: Linux evdev and `rdev` both expose a US-QWERTY physical code, which
//! is exactly what a shortcut overlay wants. The `key` field is the unshifted label.

/// The canonical `KeyboardEvent`-style pair for one physical key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KeyInfo {
    /// Unshifted key label, for example `a` or `Enter`.
    pub key: &'static str,
    /// Physical code, for example `KeyA` or `Enter`.
    pub code: &'static str,
}

/// One modifier held while a key event happens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Modifier {
    /// Control.
    Ctrl,
    /// Shift.
    Shift,
    /// Alt / Option.
    Alt,
    /// Meta / Command / Windows.
    Meta,
}

const fn info(key: &'static str, code: &'static str) -> KeyInfo {
    KeyInfo { key, code }
}

/// Maps an evdev key code to its label pair.
#[cfg(target_os = "linux")]
#[must_use]
pub fn linux_key(code: evdev::KeyCode) -> Option<KeyInfo> {
    use evdev::KeyCode;
    let info = match code {
        KeyCode::KEY_ESC => info("Escape", "Escape"),
        KeyCode::KEY_TAB => info("Tab", "Tab"),
        KeyCode::KEY_CAPSLOCK => info("CapsLock", "CapsLock"),
        KeyCode::KEY_ENTER => info("Enter", "Enter"),
        KeyCode::KEY_SPACE => info(" ", "Space"),
        KeyCode::KEY_BACKSPACE => info("Backspace", "Backspace"),
        KeyCode::KEY_DELETE => info("Delete", "Delete"),
        KeyCode::KEY_INSERT => info("Insert", "Insert"),
        KeyCode::KEY_HOME => info("Home", "Home"),
        KeyCode::KEY_END => info("End", "End"),
        KeyCode::KEY_PAGEUP => info("PageUp", "PageUp"),
        KeyCode::KEY_PAGEDOWN => info("PageDown", "PageDown"),
        KeyCode::KEY_UP => info("ArrowUp", "ArrowUp"),
        KeyCode::KEY_DOWN => info("ArrowDown", "ArrowDown"),
        KeyCode::KEY_LEFT => info("ArrowLeft", "ArrowLeft"),
        KeyCode::KEY_RIGHT => info("ArrowRight", "ArrowRight"),
        KeyCode::KEY_LEFTCTRL => info("Control", "ControlLeft"),
        KeyCode::KEY_RIGHTCTRL => info("Control", "ControlRight"),
        KeyCode::KEY_LEFTSHIFT => info("Shift", "ShiftLeft"),
        KeyCode::KEY_RIGHTSHIFT => info("Shift", "ShiftRight"),
        KeyCode::KEY_LEFTALT => info("Alt", "AltLeft"),
        KeyCode::KEY_RIGHTALT => info("AltGraph", "AltRight"),
        KeyCode::KEY_LEFTMETA => info("Meta", "MetaLeft"),
        KeyCode::KEY_RIGHTMETA => info("Meta", "MetaRight"),
        KeyCode::KEY_SYSRQ => info("PrintScreen", "PrintScreen"),
        KeyCode::KEY_SCROLLLOCK => info("ScrollLock", "ScrollLock"),
        KeyCode::KEY_PAUSE => info("Pause", "Pause"),
        KeyCode::KEY_NUMLOCK => info("NumLock", "NumLock"),
        KeyCode::KEY_MINUS => info("-", "Minus"),
        KeyCode::KEY_EQUAL => info("=", "Equal"),
        KeyCode::KEY_LEFTBRACE => info("[", "BracketLeft"),
        KeyCode::KEY_RIGHTBRACE => info("]", "BracketRight"),
        KeyCode::KEY_SEMICOLON => info(";", "Semicolon"),
        KeyCode::KEY_APOSTROPHE => info("'", "Quote"),
        KeyCode::KEY_GRAVE => info("`", "Backquote"),
        KeyCode::KEY_BACKSLASH => info("\\", "Backslash"),
        KeyCode::KEY_COMMA => info(",", "Comma"),
        KeyCode::KEY_DOT => info(".", "Period"),
        KeyCode::KEY_SLASH => info("/", "Slash"),
        KeyCode::KEY_1 => info("1", "Digit1"),
        KeyCode::KEY_2 => info("2", "Digit2"),
        KeyCode::KEY_3 => info("3", "Digit3"),
        KeyCode::KEY_4 => info("4", "Digit4"),
        KeyCode::KEY_5 => info("5", "Digit5"),
        KeyCode::KEY_6 => info("6", "Digit6"),
        KeyCode::KEY_7 => info("7", "Digit7"),
        KeyCode::KEY_8 => info("8", "Digit8"),
        KeyCode::KEY_9 => info("9", "Digit9"),
        KeyCode::KEY_0 => info("0", "Digit0"),
        KeyCode::KEY_Q => info("q", "KeyQ"),
        KeyCode::KEY_W => info("w", "KeyW"),
        KeyCode::KEY_E => info("e", "KeyE"),
        KeyCode::KEY_R => info("r", "KeyR"),
        KeyCode::KEY_T => info("t", "KeyT"),
        KeyCode::KEY_Y => info("y", "KeyY"),
        KeyCode::KEY_U => info("u", "KeyU"),
        KeyCode::KEY_I => info("i", "KeyI"),
        KeyCode::KEY_O => info("o", "KeyO"),
        KeyCode::KEY_P => info("p", "KeyP"),
        KeyCode::KEY_A => info("a", "KeyA"),
        KeyCode::KEY_S => info("s", "KeyS"),
        KeyCode::KEY_D => info("d", "KeyD"),
        KeyCode::KEY_F => info("f", "KeyF"),
        KeyCode::KEY_G => info("g", "KeyG"),
        KeyCode::KEY_H => info("h", "KeyH"),
        KeyCode::KEY_J => info("j", "KeyJ"),
        KeyCode::KEY_K => info("k", "KeyK"),
        KeyCode::KEY_L => info("l", "KeyL"),
        KeyCode::KEY_Z => info("z", "KeyZ"),
        KeyCode::KEY_X => info("x", "KeyX"),
        KeyCode::KEY_C => info("c", "KeyC"),
        KeyCode::KEY_V => info("v", "KeyV"),
        KeyCode::KEY_B => info("b", "KeyB"),
        KeyCode::KEY_N => info("n", "KeyN"),
        KeyCode::KEY_M => info("m", "KeyM"),
        KeyCode::KEY_F1 => info("F1", "F1"),
        KeyCode::KEY_F2 => info("F2", "F2"),
        KeyCode::KEY_F3 => info("F3", "F3"),
        KeyCode::KEY_F4 => info("F4", "F4"),
        KeyCode::KEY_F5 => info("F5", "F5"),
        KeyCode::KEY_F6 => info("F6", "F6"),
        KeyCode::KEY_F7 => info("F7", "F7"),
        KeyCode::KEY_F8 => info("F8", "F8"),
        KeyCode::KEY_F9 => info("F9", "F9"),
        KeyCode::KEY_F10 => info("F10", "F10"),
        KeyCode::KEY_F11 => info("F11", "F11"),
        KeyCode::KEY_F12 => info("F12", "F12"),
        KeyCode::KEY_KPENTER => info("Enter", "NumpadEnter"),
        KeyCode::KEY_KPMINUS => info("-", "NumpadSubtract"),
        KeyCode::KEY_KPPLUS => info("+", "NumpadAdd"),
        KeyCode::KEY_KPASTERISK => info("*", "NumpadMultiply"),
        KeyCode::KEY_KPSLASH => info("/", "NumpadDivide"),
        KeyCode::KEY_KPDOT => info(".", "NumpadDecimal"),
        KeyCode::KEY_KP0 => info("0", "Numpad0"),
        KeyCode::KEY_KP1 => info("1", "Numpad1"),
        KeyCode::KEY_KP2 => info("2", "Numpad2"),
        KeyCode::KEY_KP3 => info("3", "Numpad3"),
        KeyCode::KEY_KP4 => info("4", "Numpad4"),
        KeyCode::KEY_KP5 => info("5", "Numpad5"),
        KeyCode::KEY_KP6 => info("6", "Numpad6"),
        KeyCode::KEY_KP7 => info("7", "Numpad7"),
        KeyCode::KEY_KP8 => info("8", "Numpad8"),
        KeyCode::KEY_KP9 => info("9", "Numpad9"),
        _ => return None,
    };
    Some(info)
}

/// Maps an evdev key code to the modifier it represents.
#[cfg(target_os = "linux")]
#[must_use]
pub fn linux_modifier(code: evdev::KeyCode) -> Option<Modifier> {
    use evdev::KeyCode;
    match code {
        KeyCode::KEY_LEFTCTRL | KeyCode::KEY_RIGHTCTRL => Some(Modifier::Ctrl),
        KeyCode::KEY_LEFTSHIFT | KeyCode::KEY_RIGHTSHIFT => Some(Modifier::Shift),
        KeyCode::KEY_LEFTALT | KeyCode::KEY_RIGHTALT => Some(Modifier::Alt),
        KeyCode::KEY_LEFTMETA | KeyCode::KEY_RIGHTMETA => Some(Modifier::Meta),
        _ => None,
    }
}

/// Maps an `rdev` key to its label pair.
#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
#[must_use]
pub fn rdev_key(key: rdev::Key) -> Option<KeyInfo> {
    use rdev::Key::*;
    let info = match key {
        Escape => info("Escape", "Escape"),
        Tab => info("Tab", "Tab"),
        CapsLock => info("CapsLock", "CapsLock"),
        Return | KpReturn => info("Enter", "Enter"),
        Space => info(" ", "Space"),
        Backspace => info("Backspace", "Backspace"),
        Delete | KpDelete => info("Delete", "Delete"),
        Insert => info("Insert", "Insert"),
        Home => info("Home", "Home"),
        End => info("End", "End"),
        PageUp => info("PageUp", "PageUp"),
        PageDown => info("PageDown", "PageDown"),
        UpArrow => info("ArrowUp", "ArrowUp"),
        DownArrow => info("ArrowDown", "ArrowDown"),
        LeftArrow => info("ArrowLeft", "ArrowLeft"),
        RightArrow => info("ArrowRight", "ArrowRight"),
        ControlLeft => info("Control", "ControlLeft"),
        ControlRight => info("Control", "ControlRight"),
        ShiftLeft => info("Shift", "ShiftLeft"),
        ShiftRight => info("Shift", "ShiftRight"),
        Alt => info("Alt", "AltLeft"),
        AltGr => info("AltGraph", "AltRight"),
        MetaLeft => info("Meta", "MetaLeft"),
        MetaRight => info("Meta", "MetaRight"),
        PrintScreen => info("PrintScreen", "PrintScreen"),
        ScrollLock => info("ScrollLock", "ScrollLock"),
        Pause => info("Pause", "Pause"),
        NumLock => info("NumLock", "NumLock"),
        Minus | KpMinus => info("-", "Minus"),
        Equal | KpPlus => info("=", "Equal"),
        LeftBracket => info("[", "BracketLeft"),
        RightBracket => info("]", "BracketRight"),
        SemiColon => info(";", "Semicolon"),
        Quote => info("'", "Quote"),
        BackQuote => info("`", "Backquote"),
        BackSlash | IntlBackslash => info("\\", "Backslash"),
        Comma => info(",", "Comma"),
        Dot => info(".", "Period"),
        Slash | KpDivide => info("/", "Slash"),
        KpMultiply => info("*", "NumpadMultiply"),
        KeyQ => info("q", "KeyQ"),
        KeyW => info("w", "KeyW"),
        KeyE => info("e", "KeyE"),
        KeyR => info("r", "KeyR"),
        KeyT => info("t", "KeyT"),
        KeyY => info("y", "KeyY"),
        KeyU => info("u", "KeyU"),
        KeyI => info("i", "KeyI"),
        KeyO => info("o", "KeyO"),
        KeyP => info("p", "KeyP"),
        KeyA => info("a", "KeyA"),
        KeyS => info("s", "KeyS"),
        KeyD => info("d", "KeyD"),
        KeyF => info("f", "KeyF"),
        KeyG => info("g", "KeyG"),
        KeyH => info("h", "KeyH"),
        KeyJ => info("j", "KeyJ"),
        KeyK => info("k", "KeyK"),
        KeyL => info("l", "KeyL"),
        KeyZ => info("z", "KeyZ"),
        KeyX => info("x", "KeyX"),
        KeyC => info("c", "KeyC"),
        KeyV => info("v", "KeyV"),
        KeyB => info("b", "KeyB"),
        KeyN => info("n", "KeyN"),
        KeyM => info("m", "KeyM"),
        Num1 | Kp1 => info("1", "Digit1"),
        Num2 | Kp2 => info("2", "Digit2"),
        Num3 | Kp3 => info("3", "Digit3"),
        Num4 | Kp4 => info("4", "Digit4"),
        Num5 | Kp5 => info("5", "Digit5"),
        Num6 | Kp6 => info("6", "Digit6"),
        Num7 | Kp7 => info("7", "Digit7"),
        Num8 | Kp8 => info("8", "Digit8"),
        Num9 | Kp9 => info("9", "Digit9"),
        Num0 | Kp0 => info("0", "Digit0"),
        F1 => info("F1", "F1"),
        F2 => info("F2", "F2"),
        F3 => info("F3", "F3"),
        F4 => info("F4", "F4"),
        F5 => info("F5", "F5"),
        F6 => info("F6", "F6"),
        F7 => info("F7", "F7"),
        F8 => info("F8", "F8"),
        F9 => info("F9", "F9"),
        F10 => info("F10", "F10"),
        F11 => info("F11", "F11"),
        F12 => info("F12", "F12"),
        Function | Unknown(_) => return None,
    };
    Some(info)
}

/// Maps an `rdev` key to the modifier it represents.
#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
#[must_use]
pub fn rdev_modifier(key: rdev::Key) -> Option<Modifier> {
    use rdev::Key::*;
    match key {
        ControlLeft | ControlRight => Some(Modifier::Ctrl),
        ShiftLeft | ShiftRight => Some(Modifier::Shift),
        Alt | AltGr => Some(Modifier::Alt),
        MetaLeft | MetaRight => Some(Modifier::Meta),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_linux_letters_and_punctuation() {
        #[cfg(target_os = "linux")]
        {
            use evdev::KeyCode;
            assert_eq!(linux_key(KeyCode::KEY_A), Some(info("a", "KeyA")));
            assert_eq!(linux_key(KeyCode::KEY_SPACE), Some(info(" ", "Space")));
            assert_eq!(
                linux_key(KeyCode::KEY_LEFTCTRL),
                Some(info("Control", "ControlLeft"))
            );
            assert_eq!(linux_key(KeyCode::KEY_5), Some(info("5", "Digit5")));
            assert_eq!(linux_key(KeyCode::KEY_F12), Some(info("F12", "F12")));
            assert_eq!(linux_key(KeyCode::KEY_UNKNOWN), None);
            assert_eq!(
                linux_modifier(KeyCode::KEY_LEFTSHIFT),
                Some(Modifier::Shift)
            );
            assert_eq!(linux_modifier(KeyCode::KEY_A), None);
        }
    }

    #[test]
    fn maps_rdev_keys() {
        assert_eq!(rdev_key(rdev::Key::KeyA), Some(info("a", "KeyA")));
        assert_eq!(
            rdev_key(rdev::Key::ControlLeft),
            Some(info("Control", "ControlLeft"))
        );
        assert_eq!(rdev_modifier(rdev::Key::MetaRight), Some(Modifier::Meta));
        assert_eq!(rdev_key(rdev::Key::Unknown(42)), None);
    }
}
