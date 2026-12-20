//! Windows shows a UAC prompt on a desktop of its own (the secure desktop). Input and pictures
//! reach it only from a thread that is on that desktop, and only the system may go there.

use std::ffi::c_void;
use std::mem::size_of;
use std::path::PathBuf;

use windows::Win32::Foundation::{GENERIC_ALL, HANDLE};
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, DESKTOP_ACCESS_FLAGS, DESKTOP_CONTROL_FLAGS, GetUserObjectInformationW, HDESK,
    OpenInputDesktop, SetThreadDesktop, UOI_NAME,
};
use windows::Win32::System::SystemInformation::GetSystemDirectoryW;
use windows::Win32::System::Threading::GetCurrentProcessId;

use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

use crate::security::{Process, SYSTEM, same_path};

/// Keeps the calling thread on the desktop that gets the input. A thread with windows or hooks
/// cannot change its desktop: the helper's threads have none.
#[derive(Default)]
pub struct DesktopFollower {
    current: Option<HDESK>,
    name: String,
}

impl DesktopFollower {
    /// Moves to the input desktop if it has changed. True if it is not the usual one.
    pub fn follow(&mut self) -> windows::core::Result<bool> {
        // SAFETY: plain call; the desktop is kept or closed below.
        let desktop = unsafe {
            OpenInputDesktop(
                DESKTOP_CONTROL_FLAGS(0),
                false,
                DESKTOP_ACCESS_FLAGS(GENERIC_ALL.0),
            )
        }?;
        let name = desktop_name(desktop);
        if self.current.is_some() && name == self.name {
            // SAFETY: opened above and not used.
            let _ = unsafe { CloseDesktop(desktop) };
            return Ok(self.is_secure());
        }
        // SAFETY: the desktop is open; on success it stays open while the thread is on it.
        if let Err(err) = unsafe { SetThreadDesktop(desktop) } {
            // SAFETY: opened above and not used.
            let _ = unsafe { CloseDesktop(desktop) };
            return Err(err);
        }
        if let Some(previous) = self.current.replace(desktop) {
            // SAFETY: the thread is not on it any more.
            let _ = unsafe { CloseDesktop(previous) };
        }
        self.name = name;
        Ok(self.is_secure())
    }

    fn is_secure(&self) -> bool {
        !self.name.eq_ignore_ascii_case("default")
    }
}

/// Tells a UAC prompt from the other secure desktops: the lock screen and the Ctrl+Alt+Del
/// screen are the student's own (ADR-0002). Windows draws the prompt with `consent.exe` from
/// System32, running as SYSTEM; any user can start that file too, but only as themselves.
#[derive(Default)]
pub struct PromptCheck {
    /// The prompt last seen in front: kept open, so its id cannot pass to another process.
    known: Option<(u32, Process)>,
}

impl PromptCheck {
    /// Whether a UAC prompt is in front of the input desktop. Only on a thread on that desktop.
    pub fn in_front(&mut self) -> bool {
        // SAFETY: plain queries.
        let id = unsafe {
            let window = GetForegroundWindow();
            if window.is_invalid() {
                return false;
            }
            let mut id = 0;
            GetWindowThreadProcessId(window, Some(&mut id));
            id
        };
        if let Some((known, process)) = &self.known
            && *known == id
            && process.running()
        {
            return true;
        }
        self.known = Process::open(id)
            .filter(is_uac_prompt)
            .map(|process| (id, process));
        self.known.is_some()
    }
}

fn is_uac_prompt(process: &Process) -> bool {
    let Some(consent) = system_directory().map(|dir| dir.join("consent.exe")) else {
        return false;
    };
    let own_session = session_of(
        // SAFETY: plain query.
        unsafe { GetCurrentProcessId() },
    );
    process
        .image()
        .is_some_and(|image| same_path(&image, &consent))
        && process
            .identity()
            .is_some_and(|(user, session)| user == SYSTEM && Some(session) == own_session)
        && process.running()
}

fn system_directory() -> Option<PathBuf> {
    let mut buffer = [0u16; 260];
    // SAFETY: the buffer and its length match.
    let length = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
    (length > 0 && length < buffer.len())
        .then(|| PathBuf::from(String::from_utf16_lossy(&buffer[..length])))
}

fn session_of(process: u32) -> Option<u32> {
    let mut session = 0;
    // SAFETY: `session` is a valid place for the result.
    unsafe { ProcessIdToSessionId(process, &mut session) }
        .ok()
        .map(|()| session)
}

fn desktop_name(desktop: HDESK) -> String {
    let mut name = [0u16; 64];
    // SAFETY: the buffer and its size in bytes match; the desktop is open.
    let result = unsafe {
        GetUserObjectInformationW(
            HANDLE(desktop.0),
            UOI_NAME,
            Some(name.as_mut_ptr() as *mut c_void),
            size_of::<[u16; 64]>() as u32,
            None,
        )
    };
    if result.is_err() {
        return String::new();
    }
    let length = name.iter().position(|&c| c == 0).unwrap_or(name.len());
    String::from_utf16_lossy(&name[..length])
}
