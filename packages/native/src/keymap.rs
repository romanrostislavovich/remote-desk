//! `KeyboardEvent.code` -> native key codes. Physical keys only: the layout is the student's.

/// How a key is injected on Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WinKey {
    /// Set 1 scan code; `0xE0xx` means the extended-key prefix.
    Scan(u16),
    /// Virtual key, for the rare key without a usable scan code.
    Vk(u16),
}

pub struct Key {
    pub code: &'static str,
    #[cfg_attr(not(windows), allow(dead_code))]
    pub win: WinKey,
    /// `CGKeyCode`; `None` when a Mac keyboard has no such key.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    pub mac: Option<u16>,
}

pub fn find(code: &str) -> Option<&'static Key> {
    KEYS.iter().find(|key| key.code == code)
}

const fn key(code: &'static str, scan: u16, mac: u16) -> Key {
    Key {
        code,
        win: WinKey::Scan(scan),
        mac: Some(mac),
    }
}

const fn win_only(code: &'static str, scan: u16) -> Key {
    Key {
        code,
        win: WinKey::Scan(scan),
        mac: None,
    }
}

static KEYS: &[Key] = &[
    // Letters
    key("KeyA", 0x1E, 0x00),
    key("KeyB", 0x30, 0x0B),
    key("KeyC", 0x2E, 0x08),
    key("KeyD", 0x20, 0x02),
    key("KeyE", 0x12, 0x0E),
    key("KeyF", 0x21, 0x03),
    key("KeyG", 0x22, 0x05),
    key("KeyH", 0x23, 0x04),
    key("KeyI", 0x17, 0x22),
    key("KeyJ", 0x24, 0x26),
    key("KeyK", 0x25, 0x28),
    key("KeyL", 0x26, 0x25),
    key("KeyM", 0x32, 0x2E),
    key("KeyN", 0x31, 0x2D),
    key("KeyO", 0x18, 0x1F),
    key("KeyP", 0x19, 0x23),
    key("KeyQ", 0x10, 0x0C),
    key("KeyR", 0x13, 0x0F),
    key("KeyS", 0x1F, 0x01),
    key("KeyT", 0x14, 0x11),
    key("KeyU", 0x16, 0x20),
    key("KeyV", 0x2F, 0x09),
    key("KeyW", 0x11, 0x0D),
    key("KeyX", 0x2D, 0x07),
    key("KeyY", 0x15, 0x10),
    key("KeyZ", 0x2C, 0x06),
    // Digits
    key("Digit1", 0x02, 0x12),
    key("Digit2", 0x03, 0x13),
    key("Digit3", 0x04, 0x14),
    key("Digit4", 0x05, 0x15),
    key("Digit5", 0x06, 0x17),
    key("Digit6", 0x07, 0x16),
    key("Digit7", 0x08, 0x1A),
    key("Digit8", 0x09, 0x1C),
    key("Digit9", 0x0A, 0x19),
    key("Digit0", 0x0B, 0x1D),
    // Punctuation
    key("Minus", 0x0C, 0x1B),
    key("Equal", 0x0D, 0x18),
    key("BracketLeft", 0x1A, 0x21),
    key("BracketRight", 0x1B, 0x1E),
    key("Backslash", 0x2B, 0x2A),
    key("Semicolon", 0x27, 0x29),
    key("Quote", 0x28, 0x27),
    key("Backquote", 0x29, 0x32),
    key("Comma", 0x33, 0x2B),
    key("Period", 0x34, 0x2F),
    key("Slash", 0x35, 0x2C),
    key("IntlBackslash", 0x56, 0x0A),
    key("IntlRo", 0x73, 0x5E),
    key("IntlYen", 0x7D, 0x5D),
    // Editing and navigation
    key("Escape", 0x01, 0x35),
    key("Backspace", 0x0E, 0x33),
    key("Tab", 0x0F, 0x30),
    key("Enter", 0x1C, 0x24),
    key("Space", 0x39, 0x31),
    key("CapsLock", 0x3A, 0x39),
    key("Insert", 0xE052, 0x72),
    key("Delete", 0xE053, 0x75),
    key("Home", 0xE047, 0x73),
    key("End", 0xE04F, 0x77),
    key("PageUp", 0xE049, 0x74),
    key("PageDown", 0xE051, 0x79),
    key("ArrowUp", 0xE048, 0x7E),
    key("ArrowDown", 0xE050, 0x7D),
    key("ArrowLeft", 0xE04B, 0x7B),
    key("ArrowRight", 0xE04D, 0x7C),
    key("ContextMenu", 0xE05D, 0x6E),
    // Modifiers
    key("ShiftLeft", 0x2A, 0x38),
    key("ShiftRight", 0x36, 0x3C),
    key("ControlLeft", 0x1D, 0x3B),
    key("ControlRight", 0xE01D, 0x3E),
    key("AltLeft", 0x38, 0x3A),
    key("AltRight", 0xE038, 0x3D),
    key("MetaLeft", 0xE05B, 0x37),
    key("MetaRight", 0xE05C, 0x36),
    // Function keys
    key("F1", 0x3B, 0x7A),
    key("F2", 0x3C, 0x78),
    key("F3", 0x3D, 0x63),
    key("F4", 0x3E, 0x76),
    key("F5", 0x3F, 0x60),
    key("F6", 0x40, 0x61),
    key("F7", 0x41, 0x62),
    key("F8", 0x42, 0x64),
    key("F9", 0x43, 0x65),
    key("F10", 0x44, 0x6D),
    key("F11", 0x57, 0x67),
    key("F12", 0x58, 0x6F),
    key("F13", 0x64, 0x69),
    key("F14", 0x65, 0x6B),
    key("F15", 0x66, 0x71),
    key("F16", 0x67, 0x6A),
    key("F17", 0x68, 0x40),
    key("F18", 0x69, 0x4F),
    key("F19", 0x6A, 0x50),
    key("F20", 0x6B, 0x5A),
    win_only("PrintScreen", 0xE037),
    win_only("ScrollLock", 0x46),
    // The real key sends E1 1D 45, which SendInput cannot express as one scan code. VK_PAUSE.
    Key {
        code: "Pause",
        win: WinKey::Vk(0x13),
        mac: None,
    },
    // Numpad
    key("NumLock", 0x45, 0x47),
    key("NumpadDivide", 0xE035, 0x4B),
    key("NumpadMultiply", 0x37, 0x43),
    key("NumpadSubtract", 0x4A, 0x4E),
    key("NumpadAdd", 0x4E, 0x45),
    key("NumpadEnter", 0xE01C, 0x4C),
    key("NumpadDecimal", 0x53, 0x41),
    key("Numpad0", 0x52, 0x52),
    key("Numpad1", 0x4F, 0x53),
    key("Numpad2", 0x50, 0x54),
    key("Numpad3", 0x51, 0x55),
    key("Numpad4", 0x4B, 0x56),
    key("Numpad5", 0x4C, 0x57),
    key("Numpad6", 0x4D, 0x58),
    key("Numpad7", 0x47, 0x59),
    key("Numpad8", 0x48, 0x5B),
    key("Numpad9", 0x49, 0x5C),
];

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn codes_are_unique() {
        let codes: HashSet<_> = KEYS.iter().map(|k| k.code).collect();
        assert_eq!(codes.len(), KEYS.len());
        let win: HashSet<_> = KEYS.iter().map(|k| format!("{:?}", k.win)).collect();
        assert_eq!(win.len(), KEYS.len());
        let mac: Vec<_> = KEYS.iter().filter_map(|k| k.mac).collect();
        assert_eq!(mac.iter().collect::<HashSet<_>>().len(), mac.len());
    }

    #[test]
    fn scan_codes_are_plain_or_extended() {
        for key in KEYS {
            if let WinKey::Scan(scan) = key.win {
                assert!(matches!(scan >> 8, 0x00 | 0xE0), "{}", key.code);
                // The high bit marks a key release in set 1.
                assert_eq!(scan & 0x80, 0, "{}", key.code);
            }
        }
    }

    /// The only keys that exist on one platform and not on the other.
    #[test]
    fn mac_gaps_are_intentional() {
        let gaps: Vec<_> = KEYS
            .iter()
            .filter(|k| k.mac.is_none())
            .map(|k| k.code)
            .collect();
        assert_eq!(gaps, ["PrintScreen", "ScrollLock", "Pause"]);
    }

    #[test]
    fn finds_by_code() {
        assert_eq!(find("KeyA").unwrap().win, WinKey::Scan(0x1E));
        assert!(find("BrowserBack").is_none());
    }
}
