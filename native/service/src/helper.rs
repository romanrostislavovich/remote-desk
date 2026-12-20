//! Runs as SYSTEM in the student's session while the app is connected: applies the teacher's input
//! on the usual desktop and on a UAC prompt, and sends pictures of the prompt. The lock screen and
//! the Ctrl+Alt+Del screen get neither. On every secure desktop it watches for the student's
//! disconnect hotkey. Commands come on stdin and pictures go to stdout, both
//! connected to the app by the service. The end of stdin ends the helper, after it has released
//! everything the teacher held down.

use std::collections::HashSet;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VIRTUAL_KEY, VK_CONTROL, VK_F12, VK_MENU, VK_SHIFT,
};

use crate::capture::capture;
use crate::desktop::{DesktopFollower, PromptCheck};
use crate::inject::imp;
use crate::keymap;
use crate::protocol::{
    Command, Desktop, Rect, read_command, write_desktop, write_frame, write_ready, write_stop,
};

/// How often the secure desktop is looked at, and photographed while it is there.
const SECURE_INTERVAL: Duration = Duration::from_millis(200);
const USUAL_INTERVAL: Duration = Duration::from_millis(300);
/// The hotkey is looked for this often on a secure desktop: a press is short.
const HOTKEY_INTERVAL: Duration = Duration::from_millis(40);
/// The app's disconnect hotkeys are Ctrl+Alt+Shift and one of these (session-indicators.ts).
const HOTKEY_KEYS: [VIRTUAL_KEY; 3] = [VIRTUAL_KEY(b'Q' as u16), VIRTUAL_KEY(b'X' as u16), VK_F12];

type Watched = Arc<Mutex<Option<Rect>>>;

pub fn run() -> ExitCode {
    // Physical pixels everywhere, like the app's addon.
    // SAFETY: plain call before any window or thread.
    let _ = unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    if write_ready(&mut io::stdout().lock()).is_err() {
        return ExitCode::FAILURE;
    }

    let watched = Watched::default();
    let pictures = Arc::clone(&watched);
    thread::spawn(move || watch_desktop(&pictures));
    thread::spawn(watch_hotkey);

    let mut input = Input::default();
    let mut commands = io::stdin().lock();
    // Unknown commands are skipped; the end of the stream or a broken one ends the helper.
    while let Ok(Some(command)) = read_command(&mut commands) {
        match command {
            Some(Command::Watch(rect)) => *watched.lock().unwrap_or_else(|e| e.into_inner()) = rect,
            Some(command) => input.apply(command),
            None => {}
        }
    }
    input.release_all();
    ExitCode::SUCCESS
}

/// Moves the calling thread to the input desktop and tells what it is. If that fails, the thread
/// may still be on another desktop, so it counts as one that gets nothing.
fn current_desktop(follower: &mut DesktopFollower, prompt: &mut PromptCheck) -> Desktop {
    match follower.follow() {
        Ok(false) => Desktop::Usual,
        Ok(true) if prompt.in_front() => Desktop::UacPrompt,
        _ => Desktop::OtherSecure,
    }
}

/// Tells the app what the input desktop is, and sends pictures of the monitor the teacher sees
/// while it is a UAC prompt. Only when the picture has changed: the prompt is still most of the time.
fn watch_desktop(watched: &Watched) {
    let mut follower = DesktopFollower::default();
    let mut prompt = PromptCheck::default();
    let mut reported = None;
    let mut last = None;
    loop {
        // Looked at right before the picture is taken.
        let desktop = current_desktop(&mut follower, &mut prompt);
        if reported != Some(desktop) {
            reported = Some(desktop);
            if write_desktop(&mut io::stdout().lock(), desktop).is_err() {
                return; // the app is gone, and the helper will end
            }
        }
        let rect = *watched.lock().unwrap_or_else(|e| e.into_inner());
        match rect {
            Some(rect) if desktop == Desktop::UacPrompt => {
                if let Ok((width, height, pixels)) = capture(&rect) {
                    let mut hasher = DefaultHasher::new();
                    (rect, &pixels).hash(&mut hasher);
                    let hash = hasher.finish();
                    if last != Some(hash) {
                        last = Some(hash);
                        let mut output = io::stdout().lock();
                        if write_frame(&mut output, width, height, &pixels).is_err() {
                            return; // the app is gone, and the helper will end
                        }
                    }
                }
            }
            // The next prompt sends its first picture even if it looks the same.
            _ => last = None,
        }
        thread::sleep(if desktop == Desktop::Usual {
            USUAL_INTERVAL
        } else {
            SECURE_INTERVAL
        });
    }
}

/// The app's hotkey does not work on a secure desktop: there the helper looks for it and tells
/// the app, which ends the session. A press by the teacher ends it too, which does no harm.
fn watch_hotkey() {
    let mut follower = DesktopFollower::default();
    let mut held = false;
    loop {
        let secure = follower.follow().unwrap_or(false);
        let pressed = secure && hotkey_pressed();
        if pressed && !held && write_stop(&mut io::stdout().lock()).is_err() {
            return; // the app is gone, and the helper will end
        }
        held = pressed;
        thread::sleep(if secure {
            HOTKEY_INTERVAL
        } else {
            USUAL_INTERVAL
        });
    }
}

fn hotkey_pressed() -> bool {
    // SAFETY: plain query of the keyboard of the thread's desktop.
    let down = |key: VIRTUAL_KEY| unsafe { GetAsyncKeyState(i32::from(key.0)) } < 0;
    down(VK_CONTROL) && down(VK_MENU) && down(VK_SHIFT) && HOTKEY_KEYS.into_iter().any(down)
}

/// The teacher's input, applied on the usual desktop and in a UAC prompt. Another secure desktop
/// gets only the release of what the teacher holds. Errors are ignored: Windows may refuse input
/// for a moment, and the session must go on.
#[derive(Default)]
struct Input {
    desktop: DesktopFollower,
    prompt: PromptCheck,
    keys: HashSet<String>,
    buttons: HashSet<u8>,
}

impl Input {
    fn apply(&mut self, command: Command) {
        // Looked at before every command: the desktop may have changed since the last one.
        if current_desktop(&mut self.desktop, &mut self.prompt) == Desktop::OtherSecure {
            self.release_only(command);
            return;
        }
        match command {
            Command::Move { x, y } => {
                let _ = imp::pointer_move(x, y);
            }
            Command::Button { button, down, x, y } => {
                if down {
                    self.buttons.insert(button);
                } else {
                    self.buttons.remove(&button);
                }
                let _ = imp::pointer_button(u32::from(button), down, x, y);
            }
            Command::Wheel { dx, dy } => {
                let _ = imp::wheel(dx, dy);
            }
            Command::Key { code, down } => {
                let Some(key) = keymap::find(&code) else {
                    return;
                };
                if down {
                    self.keys.insert(code);
                } else {
                    self.keys.remove(&code);
                }
                let _ = imp::key(key, down);
            }
            Command::Watch(_) => {}
        }
    }

    /// Releases a key or button the teacher holds, without moving the pointer.
    fn release_only(&mut self, command: Command) {
        match command {
            Command::Button {
                button,
                down: false,
                ..
            } if self.buttons.remove(&button) => {
                let _ = imp::pointer_button_at(u32::from(button), false, None);
            }
            Command::Key { code, down: false } if self.keys.remove(&code) => {
                if let Some(key) = keymap::find(&code) {
                    let _ = imp::key(key, false);
                }
            }
            _ => {}
        }
    }

    fn release_all(&mut self) {
        let _ = self.desktop.follow();
        for code in self.keys.drain() {
            if let Some(key) = keymap::find(&code) {
                let _ = imp::key(key, false);
            }
        }
        for button in self.buttons.drain() {
            let _ = imp::pointer_button_at(u32::from(button), false, None);
        }
    }
}
