//! RemoteDesk native addon: display enumeration, input injection, administrator rights and the
//! state of the RemoteDesk service.

mod displays;
mod inject;
mod input;
mod keymap;
mod system;

use napi_derive::napi;

/// Version of the native addon, used to verify that the binary is loaded.
#[napi]
pub fn native_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

pub use displays::{DisplayInfo, get_displays};
pub use input::{key, pointer_button, pointer_move, wheel};
pub use system::{elevation, input_obstacle, run_elevated, run_elevated_and_wait, service_state};
