//! Handles that close themselves.

use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::Threading::{CreateEventW, SetEvent};

/// A kernel handle owned by this process; closed once, when dropped.
pub struct Owned(pub HANDLE);

// SAFETY: kernel handles belong to the process, not to a thread.
unsafe impl Send for Owned {}
// SAFETY: as above; the functions used with them may be called from any thread.
unsafe impl Sync for Owned {}

impl Drop for Owned {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: opened by us and closed only here.
            let _ = unsafe { CloseHandle(self.0) };
        }
    }
}

/// A manual-reset event.
pub struct Event(pub Owned);

impl Event {
    pub fn new() -> windows::core::Result<Self> {
        // SAFETY: no name and no security attributes: a private, non-inheritable event.
        let handle = unsafe { CreateEventW(None, true, false, None) }?;
        Ok(Self(Owned(handle)))
    }

    pub fn handle(&self) -> HANDLE {
        self.0.0
    }

    pub fn set(&self) {
        // SAFETY: the event is open.
        let _ = unsafe { SetEvent(self.0.0) };
    }
}
