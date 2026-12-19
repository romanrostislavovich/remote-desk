//! RemoteDesk native addon: display enumeration now, input injection in phase 2.

mod displays;

use napi_derive::napi;

/// Version of the native addon, used to verify that the binary is loaded.
#[napi]
pub fn native_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

pub use displays::{DisplayInfo, get_displays};
