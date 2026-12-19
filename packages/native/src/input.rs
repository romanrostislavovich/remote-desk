//! Mouse and keyboard injection. Consent and session state are checked by the caller
//! (`apps/desktop/main`): this module does exactly what it is told.

use napi_derive::napi;

use crate::keymap;

/// Moves the pointer. Virtual-desktop coordinates: physical pixels on Windows, points on macOS.
#[napi]
pub fn pointer_move(x: i32, y: i32) -> napi::Result<()> {
    imp::pointer_move(x, y).map_err(napi::Error::from_reason)
}

/// Presses or releases a button (DOM numbering: 0 left, 1 middle, 2 right, 3 back, 4 forward).
#[napi]
pub fn pointer_button(button: u32, down: bool, x: i32, y: i32) -> napi::Result<()> {
    if button > 4 {
        return Err(napi::Error::from_reason("unknown mouse button"));
    }
    imp::pointer_button(button, down, x, y).map_err(napi::Error::from_reason)
}

/// Scrolls. 120 units are one wheel notch; positive is down / right, like in the DOM.
#[napi]
pub fn wheel(dx: i32, dy: i32) -> napi::Result<()> {
    imp::wheel(dx, dy).map_err(napi::Error::from_reason)
}

/// Presses or releases a key given by `KeyboardEvent.code`. False if this OS has no such key.
#[napi]
pub fn key(code: String, down: bool) -> napi::Result<bool> {
    match keymap::find(&code) {
        Some(key) => imp::key(key, down).map_err(napi::Error::from_reason),
        None => Ok(false),
    }
}

/// Maps a virtual-desktop pixel to the 0..65535 range of `MOUSEEVENTF_ABSOLUTE`.
/// Aims at the middle of the pixel, so rounding inside Windows cannot shift it.
#[cfg_attr(not(windows), allow(dead_code))]
fn to_absolute(pos: i32, origin: i32, size: i32) -> i32 {
    let size = i64::from(size.max(1));
    let offset = (i64::from(pos) - i64::from(origin)).clamp(0, size - 1);
    ((offset * 2 + 1) * 65536 / (size * 2)) as i32
}

#[cfg(windows)]
mod imp {
    use super::to_absolute;
    use crate::keymap::{Key, WinKey};
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY,
        KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, MOUSE_EVENT_FLAGS, MOUSEEVENTF_ABSOLUTE,
        MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN,
        MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
        MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL, MOUSEEVENTF_XDOWN, MOUSEEVENTF_XUP, MOUSEINPUT,
        SendInput, VIRTUAL_KEY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_SWAPBUTTON, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN, XBUTTON1, XBUTTON2,
    };

    fn send(inputs: &[INPUT]) -> Result<(), String> {
        // SAFETY: `inputs` is a valid slice and the size matches the struct.
        let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
        if sent as usize == inputs.len() {
            Ok(())
        } else {
            Err("SendInput was blocked".into())
        }
    }

    fn mouse(flags: MOUSE_EVENT_FLAGS, x: i32, y: i32, data: i32) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: x,
                    dy: y,
                    mouseData: data as u32,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn move_to(x: i32, y: i32) -> INPUT {
        // SAFETY: plain queries without side effects.
        let (left, top, width, height) = unsafe {
            (
                GetSystemMetrics(SM_XVIRTUALSCREEN),
                GetSystemMetrics(SM_YVIRTUALSCREEN),
                GetSystemMetrics(SM_CXVIRTUALSCREEN),
                GetSystemMetrics(SM_CYVIRTUALSCREEN),
            )
        };
        mouse(
            MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
            to_absolute(x, left, width),
            to_absolute(y, top, height),
            0,
        )
    }

    pub fn pointer_move(x: i32, y: i32) -> Result<(), String> {
        send(&[move_to(x, y)])
    }

    pub fn pointer_button(button: u32, down: bool, x: i32, y: i32) -> Result<(), String> {
        // SendInput works with physical buttons, the teacher sends logical ones.
        // SAFETY: plain query without side effects.
        let swapped = unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0;
        let physical = match button {
            0 if swapped => 2,
            2 if swapped => 0,
            other => other,
        };
        let (flags, data) = match (physical, down) {
            (0, true) => (MOUSEEVENTF_LEFTDOWN, 0),
            (0, false) => (MOUSEEVENTF_LEFTUP, 0),
            (1, true) => (MOUSEEVENTF_MIDDLEDOWN, 0),
            (1, false) => (MOUSEEVENTF_MIDDLEUP, 0),
            (2, true) => (MOUSEEVENTF_RIGHTDOWN, 0),
            (2, false) => (MOUSEEVENTF_RIGHTUP, 0),
            (3, true) => (MOUSEEVENTF_XDOWN, XBUTTON1),
            (3, false) => (MOUSEEVENTF_XUP, XBUTTON1),
            (_, true) => (MOUSEEVENTF_XDOWN, XBUTTON2),
            (_, false) => (MOUSEEVENTF_XUP, XBUTTON2),
        };
        send(&[move_to(x, y), mouse(flags, 0, 0, i32::from(data))])
    }

    pub fn wheel(dx: i32, dy: i32) -> Result<(), String> {
        let mut inputs = Vec::with_capacity(2);
        if dy != 0 {
            // Windows counts up as positive, the DOM counts down.
            inputs.push(mouse(MOUSEEVENTF_WHEEL, 0, 0, dy.saturating_neg()));
        }
        if dx != 0 {
            inputs.push(mouse(MOUSEEVENTF_HWHEEL, 0, 0, dx));
        }
        if inputs.is_empty() {
            return Ok(());
        }
        send(&inputs)
    }

    pub fn key(key: &Key, down: bool) -> Result<bool, String> {
        let mut ki = KEYBDINPUT::default();
        match key.win {
            WinKey::Scan(scan) => {
                ki.wScan = scan & 0xFF;
                ki.dwFlags = KEYEVENTF_SCANCODE;
                if scan & 0xE000 != 0 {
                    ki.dwFlags |= KEYEVENTF_EXTENDEDKEY;
                }
            }
            WinKey::Vk(vk) => ki.wVk = VIRTUAL_KEY(vk),
        }
        if !down {
            ki.dwFlags |= KEYEVENTF_KEYUP;
        }
        send(&[INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki },
        }])?;
        Ok(true)
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use crate::keymap::Key;
    use core_graphics::event::{
        CGEvent, CGEventFlags, CGEventTapLocation, CGEventType, CGMouseButton, EventField,
        ScrollEventUnit,
    };
    use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
    use core_graphics::geometry::CGPoint;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    const DOUBLE_CLICK_TIME: Duration = Duration::from_millis(500);
    const DOUBLE_CLICK_DISTANCE: i32 = 4;

    /// macOS does not derive these from injected events, so we keep track ourselves.
    struct State {
        /// Pressed buttons, bit per DOM button: a move with a button pressed is a "drag".
        buttons: u32,
        /// Pressed modifier keys, as a bit per entry of `MODIFIERS`.
        modifiers: u32,
        last_click: Option<Click>,
    }

    struct Click {
        button: u32,
        x: i32,
        y: i32,
        at: Instant,
        count: i64,
    }

    static STATE: Mutex<State> = Mutex::new(State {
        buttons: 0,
        modifiers: 0,
        last_click: None,
    });

    const MODIFIERS: [(&str, CGEventFlags); 8] = [
        ("ShiftLeft", CGEventFlags::CGEventFlagShift),
        ("ShiftRight", CGEventFlags::CGEventFlagShift),
        ("ControlLeft", CGEventFlags::CGEventFlagControl),
        ("ControlRight", CGEventFlags::CGEventFlagControl),
        ("AltLeft", CGEventFlags::CGEventFlagAlternate),
        ("AltRight", CGEventFlags::CGEventFlagAlternate),
        ("MetaLeft", CGEventFlags::CGEventFlagCommand),
        ("MetaRight", CGEventFlags::CGEventFlagCommand),
    ];

    fn state() -> std::sync::MutexGuard<'static, State> {
        STATE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    impl State {
        fn flags(&self) -> CGEventFlags {
            MODIFIERS
                .iter()
                .enumerate()
                .filter(|(i, _)| self.modifiers & (1 << i) != 0)
                .fold(CGEventFlags::empty(), |flags, (_, (_, flag))| flags | *flag)
        }
    }

    fn source() -> Result<CGEventSource, String> {
        CGEventSource::new(CGEventSourceStateID::HIDSystemState)
            .map_err(|()| "cannot create an event source".to_string())
    }

    fn mouse_event(
        kind: CGEventType,
        x: i32,
        y: i32,
        button: CGMouseButton,
    ) -> Result<CGEvent, String> {
        let point = CGPoint::new(f64::from(x), f64::from(y));
        CGEvent::new_mouse_event(source()?, kind, point, button)
            .map_err(|()| "cannot create a mouse event".to_string())
    }

    fn cg_button(button: u32) -> CGMouseButton {
        match button {
            0 => CGMouseButton::Left,
            2 => CGMouseButton::Right,
            _ => CGMouseButton::Center,
        }
    }

    /// Middle is 2 in Core Graphics, back and forward are 3 and 4.
    fn cg_button_number(button: u32) -> i64 {
        match button {
            0 => 0,
            1 => 2,
            2 => 1,
            other => i64::from(other),
        }
    }

    pub fn pointer_move(x: i32, y: i32) -> Result<(), String> {
        let state = state();
        let (kind, button) = match state.buttons {
            0 => (CGEventType::MouseMoved, 0),
            b if b & 0b001 != 0 => (CGEventType::LeftMouseDragged, 0),
            b if b & 0b100 != 0 => (CGEventType::RightMouseDragged, 2),
            b => (CGEventType::OtherMouseDragged, b.trailing_zeros()),
        };
        let event = mouse_event(kind, x, y, cg_button(button))?;
        event.set_integer_value_field(
            EventField::MOUSE_EVENT_BUTTON_NUMBER,
            cg_button_number(button),
        );
        event.set_flags(state.flags());
        event.post(CGEventTapLocation::HID);
        Ok(())
    }

    pub fn pointer_button(button: u32, down: bool, x: i32, y: i32) -> Result<(), String> {
        let mut state = state();
        if down {
            let now = Instant::now();
            let count = match &state.last_click {
                Some(last)
                    if last.button == button
                        && now.duration_since(last.at) < DOUBLE_CLICK_TIME
                        && (last.x - x).abs() <= DOUBLE_CLICK_DISTANCE
                        && (last.y - y).abs() <= DOUBLE_CLICK_DISTANCE =>
                {
                    last.count + 1
                }
                _ => 1,
            };
            state.last_click = Some(Click {
                button,
                x,
                y,
                at: now,
                count,
            });
            state.buttons |= 1 << button;
        } else {
            state.buttons &= !(1 << button);
        }
        let kind = match (button, down) {
            (0, true) => CGEventType::LeftMouseDown,
            (0, false) => CGEventType::LeftMouseUp,
            (2, true) => CGEventType::RightMouseDown,
            (2, false) => CGEventType::RightMouseUp,
            (_, true) => CGEventType::OtherMouseDown,
            (_, false) => CGEventType::OtherMouseUp,
        };
        let event = mouse_event(kind, x, y, cg_button(button))?;
        event.set_integer_value_field(
            EventField::MOUSE_EVENT_BUTTON_NUMBER,
            cg_button_number(button),
        );
        let count = state.last_click.as_ref().map_or(1, |click| click.count);
        event.set_integer_value_field(EventField::MOUSE_EVENT_CLICK_STATE, count);
        event.set_flags(state.flags());
        event.post(CGEventTapLocation::HID);
        Ok(())
    }

    pub fn wheel(dx: i32, dy: i32) -> Result<(), String> {
        // Core Graphics counts up / left as positive, the DOM counts down / right.
        let event = CGEvent::new_scroll_event(
            source()?,
            ScrollEventUnit::PIXEL,
            2,
            dy.saturating_neg(),
            dx.saturating_neg(),
            0,
        )
        .map_err(|()| "cannot create a scroll event".to_string())?;
        event.set_flags(state().flags());
        event.post(CGEventTapLocation::HID);
        Ok(())
    }

    pub fn key(key: &Key, down: bool) -> Result<bool, String> {
        let Some(code) = key.mac else {
            return Ok(false);
        };
        let mut state = state();
        if let Some(bit) = MODIFIERS.iter().position(|(name, _)| *name == key.code) {
            if down {
                state.modifiers |= 1 << bit;
            } else {
                state.modifiers &= !(1 << bit);
            }
        }
        let event = CGEvent::new_keyboard_event(source()?, code, down)
            .map_err(|()| "cannot create a keyboard event".to_string())?;
        // Arrows and function keys carry flags of their own, which must stay.
        let own = event.get_flags()
            & (CGEventFlags::CGEventFlagNumericPad | CGEventFlags::CGEventFlagSecondaryFn);
        event.set_flags(own | state.flags());
        event.post(CGEventTapLocation::HID);
        Ok(true)
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    use crate::keymap::Key;

    const UNSUPPORTED: &str = "input injection is not supported on this OS";

    pub fn pointer_move(_x: i32, _y: i32) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }
    pub fn pointer_button(_button: u32, _down: bool, _x: i32, _y: i32) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }
    pub fn wheel(_dx: i32, _dy: i32) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }
    pub fn key(_key: &Key, _down: bool) -> Result<bool, String> {
        Err(UNSUPPORTED.into())
    }
}

#[cfg(test)]
mod tests {
    use super::to_absolute;

    /// Both known ways to convert back must give the original pixel.
    #[test]
    fn absolute_coordinates_hit_the_exact_pixel() {
        for (origin, size) in [(0, 1920), (-1920, 6400), (0, 1), (-240, 1440), (0, 15360)] {
            for pos in origin..origin + size {
                let absolute = i64::from(to_absolute(pos, origin, size));
                assert!((0..=65535).contains(&absolute));
                let size = i64::from(size);
                let offset = i64::from(pos - origin);
                assert_eq!(absolute * size / 65536, offset);
                assert_eq!((absolute * (size - 1) + 32767) / 65535, offset);
            }
        }
    }

    #[test]
    fn clamps_to_the_desktop() {
        assert_eq!(to_absolute(-5, 0, 1920), to_absolute(0, 0, 1920));
        assert_eq!(to_absolute(5000, 0, 1920), to_absolute(1919, 0, 1920));
    }
}
