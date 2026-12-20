//! Runs as SYSTEM in the student's session while the app is connected: applies the teacher's input
//! on the usual desktop and on a UAC prompt, and sends pictures of the prompt. The lock screen and
//! the Ctrl+Alt+Del screen get neither. Commands come on stdin and pictures go to stdout, both
//! connected to the app by the service. The end of stdin ends the helper, after it has released
//! everything the teacher held down.

use std::collections::HashSet;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::{self, Write};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
};

use crate::capture::capture;
use crate::desktop::{DesktopFollower, uac_prompt_open};
use crate::inject::imp;
use crate::keymap;
use crate::protocol::{
    Command, Desktop, Rect, read_command, write_desktop, write_frame, write_ready,
};

/// How often the secure desktop is looked at, and photographed while it is there.
const SECURE_INTERVAL: Duration = Duration::from_millis(200);
const USUAL_INTERVAL: Duration = Duration::from_millis(300);

type Watched = Arc<Mutex<Option<Rect>>>;

pub fn run() -> ExitCode {
    // Physical pixels everywhere, like the app's addon.
    // SAFETY: plain call before any window or thread.
    let _ = unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let mut output = io::stdout().lock();
    if write_ready(&mut output).is_err() {
        return ExitCode::FAILURE;
    }
    drop(output);

    let watched = Watched::default();
    let prompt = Arc::new(AtomicBool::new(false));
    let (pictures, prompt_seen) = (Arc::clone(&watched), Arc::clone(&prompt));
    thread::spawn(move || watch_desktop(&pictures, &prompt_seen, &mut io::stdout()));

    let mut input = Input {
        prompt,
        ..Input::default()
    };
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

/// Tells the app what the input desktop is, and sends pictures of the monitor the teacher sees
/// while it is a UAC prompt. Only when the picture has changed: the prompt is still most of the time.
fn watch_desktop(watched: &Watched, prompt: &AtomicBool, output: &mut impl Write) {
    let mut follower = DesktopFollower::default();
    let mut reported = None;
    let mut last = None;
    loop {
        let secure = follower.follow().unwrap_or(false);
        let desktop = match secure {
            false => Desktop::Usual,
            true if uac_prompt_open() => Desktop::UacPrompt,
            true => Desktop::OtherSecure,
        };
        prompt.store(desktop == Desktop::UacPrompt, Ordering::Relaxed);
        if reported != Some(desktop) {
            reported = Some(desktop);
            if write_desktop(output, desktop).is_err() {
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
                        if write_frame(output, width, height, &pixels).is_err() {
                            return; // the app is gone, and the helper will end
                        }
                    }
                }
            }
            // The next secure desktop sends its first picture even if it looks the same.
            _ => last = None,
        }
        thread::sleep(if secure {
            SECURE_INTERVAL
        } else {
            USUAL_INTERVAL
        });
    }
}

/// The teacher's input, applied on the desktop that gets it. Errors are ignored: Windows may
/// refuse input for a moment, and the session must go on.
#[derive(Default)]
struct Input {
    desktop: DesktopFollower,
    /// A UAC prompt is open; another secure desktop gets nothing but releases.
    prompt: Arc<AtomicBool>,
    keys: HashSet<String>,
    buttons: HashSet<u8>,
    position: (i32, i32),
}

impl Input {
    fn apply(&mut self, command: Command) {
        let secure = self.desktop.follow().unwrap_or(false);
        let release = matches!(
            command,
            Command::Button { down: false, .. } | Command::Key { down: false, .. }
        );
        if secure && !release && !self.prompt.load(Ordering::Relaxed) {
            return;
        }
        match command {
            Command::Move { x, y } => {
                self.position = (x, y);
                let _ = imp::pointer_move(x, y);
            }
            Command::Button { button, down, x, y } => {
                self.position = (x, y);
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

    fn release_all(&mut self) {
        let _ = self.desktop.follow();
        for code in self.keys.drain() {
            if let Some(key) = keymap::find(&code) {
                let _ = imp::key(key, false);
            }
        }
        let (x, y) = self.position;
        for button in self.buttons.drain() {
            let _ = imp::pointer_button(u32::from(button), false, x, y);
        }
    }
}
