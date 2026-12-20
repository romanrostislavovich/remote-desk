//! Mouse and keyboard injection. Consent and session state are checked by the caller
//! (`apps/desktop/main`): this module does exactly what it is told.

use napi_derive::napi;

use crate::inject::imp;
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
