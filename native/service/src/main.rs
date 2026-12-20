//! RemoteDesk Service (ADR-0002, stage 2): lets the teacher answer UAC prompts and work in
//! administrator windows. One program in four roles, chosen by the first argument:
//!
//! - `install`, `uninstall`: started by the app through a UAC prompt;
//! - `service`: started by Windows as LocalSystem. Waits on a named pipe for the app installed next
//!   to it and does nothing else;
//! - `helper`: started by the service in the student's session, also as SYSTEM, while the app is
//!   connected. It follows the desktop that gets the input (a UAC prompt has its own), applies the
//!   teacher's input there and sends pictures of that desktop.
//!
//! Consent is the app's job: it connects only during a session in which the student has allowed
//! control, and the helper ends as soon as the app disconnects.
#![cfg_attr(windows, windows_subsystem = "windows")]

mod protocol;

#[cfg(windows)]
mod capture;
#[cfg(windows)]
mod desktop;
#[cfg(windows)]
mod handle;
#[cfg(windows)]
mod helper;
#[cfg(windows)]
#[path = "../../../packages/native/src/inject.rs"]
mod inject;
#[cfg(windows)]
mod install;
#[cfg(windows)]
#[path = "../../../packages/native/src/keymap.rs"]
mod keymap;
#[cfg(windows)]
mod pipe;
#[cfg(windows)]
mod security;
#[cfg(windows)]
mod service;

/// Name of the service in Windows.
pub const SERVICE_NAME: &str = "RemoteDeskService";

#[cfg(windows)]
fn main() -> std::process::ExitCode {
    use std::process::ExitCode;

    match std::env::args().nth(1).as_deref() {
        Some("install") => install::install(),
        Some("uninstall") => install::uninstall(),
        Some("service") => match service::run() {
            Ok(()) => ExitCode::SUCCESS,
            Err(_) => ExitCode::FAILURE,
        },
        Some("helper") => helper::run(),
        _ => ExitCode::from(install::USAGE),
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("RemoteDesk Service is only for Windows");
    std::process::exit(1);
}
