//! RemoteDesk native addon: display enumeration and input injection.

mod displays;
mod input;
mod keymap;

use napi_derive::napi;

/// Version of the native addon, used to verify that the binary is loaded.
#[napi]
pub fn native_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

pub use displays::{DisplayInfo, get_displays};
pub use input::{key, pointer_button, pointer_move, wheel};
