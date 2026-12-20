//! The service: waits for the app on the pipe, checks it, and connects it to a helper started in
//! the student's session. One app at a time; the helper lives exactly as long as the connection.

use std::ffi::OsString;
use std::fs::File;
use std::io::{Read, Write};
use std::os::windows::io::FromRawHandle;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use windows::Win32::Foundation::{HANDLE, HANDLE_FLAG_INHERIT, HANDLE_FLAGS, SetHandleInformation};
use windows::Win32::Security::{
    DuplicateTokenEx, SECURITY_ATTRIBUTES, SecurityImpersonation, SetTokenInformation,
    TOKEN_ADJUST_DEFAULT, TOKEN_ADJUST_SESSIONID, TOKEN_ASSIGN_PRIMARY, TOKEN_DUPLICATE,
    TOKEN_QUERY, TokenPrimary, TokenSessionId,
};
use windows::Win32::System::Pipes::CreatePipe;
use windows::Win32::System::RemoteDesktop::{ProcessIdToSessionId, WTSGetActiveConsoleSessionId};
use windows::Win32::System::Threading::{
    CREATE_NO_WINDOW, CreateProcessAsUserW, GetCurrentProcess, OpenProcess, OpenProcessToken,
    PROCESS_INFORMATION, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    QueryFullProcessImageNameW, STARTF_USESTDHANDLES, STARTUPINFOW, TerminateProcess,
    WaitForSingleObject,
};
use windows::core::{HSTRING, PWSTR};
use windows_service::service::{
    ServiceControl, ServiceControlAccept, ServiceExitCode, ServiceState, ServiceStatus, ServiceType,
};
use windows_service::service_control_handler::{self, ServiceControlHandlerResult};
use windows_service::{define_windows_service, service_dispatcher};

use crate::SERVICE_NAME;
use crate::handle::{Event, Owned};
use crate::pipe::PipeServer;

/// The helper releases what is pressed and quits when the app is gone; this is how long it has.
const HELPER_EXIT_MS: u32 = 3000;

define_windows_service!(ffi_service_main, service_main);

pub fn run() -> windows_service::Result<()> {
    service_dispatcher::start(SERVICE_NAME, ffi_service_main)
}

fn service_main(_arguments: Vec<OsString>) {
    let (Ok(stop), Ok(pipe)) = (Event::new(), PipeServer::create()) else {
        return; // Windows reports that the service has stopped
    };
    let stop = Arc::new(stop);
    let pipe = Arc::new(pipe);
    let (handler_stop, handler_pipe) = (Arc::clone(&stop), Arc::clone(&pipe));
    let status = service_control_handler::register(SERVICE_NAME, move |control| match control {
        ServiceControl::Stop | ServiceControl::Shutdown => {
            handler_stop.set();
            // Ends a session the usual way: the helper releases the keys and quits.
            handler_pipe.disconnect();
            ServiceControlHandlerResult::NoError
        }
        ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
        _ => ServiceControlHandlerResult::NotImplemented,
    });
    let Ok(status) = status else {
        return;
    };
    let report = |state, controls| {
        let _ = status.set_service_status(ServiceStatus {
            service_type: ServiceType::OWN_PROCESS,
            current_state: state,
            controls_accepted: controls,
            exit_code: ServiceExitCode::Win32(0),
            checkpoint: 0,
            wait_hint: Duration::from_secs(5),
            process_id: None,
        });
    };
    report(
        ServiceState::Running,
        ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN,
    );
    while let Ok(true) = pipe.accept(&stop) {
        if let Some(session) = allowed_session(&pipe) {
            serve(&pipe, session);
        }
        pipe.disconnect();
    }
    report(ServiceState::Stopped, ServiceControlAccept::empty());
}

/// The session of the app on the other end, if it may use the service: the RemoteDesk installed
/// next to the service, in the session of the person at this computer.
fn allowed_session(pipe: &PipeServer) -> Option<u32> {
    let id = pipe.client_process_id().ok()?;
    let mut session = 0;
    // SAFETY: `session` is a valid place for the result.
    unsafe { ProcessIdToSessionId(id, &mut session) }.ok()?;
    // SAFETY: plain query.
    if session != unsafe { WTSGetActiveConsoleSessionId() } {
        return None;
    }
    let image = process_image(id)?;
    let expected = app_path(&std::env::current_exe().ok()?)?;
    same_path(&image, &expected).then_some(session)
}

/// `RemoteDesk.exe` for `<app>\resources\service\remote-desk-service.exe`.
pub fn app_path(service: &Path) -> Option<PathBuf> {
    Some(
        service
            .parent()? // service
            .parent()? // resources
            .parent()? // the app
            .join("RemoteDesk.exe"),
    )
}

pub fn same_path(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

pub fn process_image(id: u32) -> Option<PathBuf> {
    // SAFETY: the handle is closed by `Owned`.
    let process = Owned(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id) }.ok()?);
    let mut path = vec![0u16; 32_768];
    let mut length = path.len() as u32;
    // SAFETY: the buffer and its length in characters match.
    unsafe {
        QueryFullProcessImageNameW(
            process.0,
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &mut length,
        )
    }
    .ok()?;
    Some(PathBuf::from(String::from_utf16_lossy(
        &path[..length as usize],
    )))
}

struct Helper {
    process: Owned,
    input: File,
    output: File,
}

/// Connects the app to a new helper until one of them goes away.
fn serve(pipe: &PipeServer, session: u32) {
    let Ok(helper) = start_helper(session) else {
        return;
    };
    let Helper {
        process,
        mut input,
        mut output,
    } = helper;
    thread::scope(|scope| {
        scope.spawn(move || {
            let mut buffer = [0u8; 4096];
            while let Ok(read) = pipe.read(&mut buffer) {
                if read == 0 || input.write_all(&buffer[..read]).is_err() {
                    break;
                }
            }
            drop(input); // the end of the commands: the helper releases the keys and quits
        });
        let mut buffer = vec![0u8; 1 << 16];
        while let Ok(read) = output.read(&mut buffer) {
            if read == 0 || pipe.write_all(&buffer[..read]).is_err() {
                break;
            }
        }
        pipe.disconnect(); // the reading thread ends
    });
    // SAFETY: the process handle is open.
    unsafe {
        if WaitForSingleObject(process.0, HELPER_EXIT_MS)
            != windows::Win32::Foundation::WAIT_OBJECT_0
        {
            let _ = TerminateProcess(process.0, 1);
        }
    }
}

/// A copy of this program in the student's session, as SYSTEM, connected by two anonymous pipes.
fn start_helper(session: u32) -> windows::core::Result<Helper> {
    // SAFETY: every handle is owned by `Owned` and closed; the strings outlive the calls.
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_DUPLICATE | TOKEN_QUERY,
            &mut token,
        )?;
        let token = Owned(token);
        let mut primary = HANDLE::default();
        DuplicateTokenEx(
            token.0,
            TOKEN_ASSIGN_PRIMARY
                | TOKEN_DUPLICATE
                | TOKEN_QUERY
                | TOKEN_ADJUST_DEFAULT
                | TOKEN_ADJUST_SESSIONID,
            None,
            SecurityImpersonation,
            TokenPrimary,
            &mut primary,
        )?;
        let primary = Owned(primary);
        SetTokenInformation(
            primary.0,
            TokenSessionId,
            &session as *const u32 as *const _,
            size_of::<u32>() as u32,
        )?;

        // Only the helper's ends are inheritable; the service has no other inheritable handles.
        let inheritable = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: std::ptr::null_mut(),
            bInheritHandle: true.into(),
        };
        let (mut child_input, mut input) = (HANDLE::default(), HANDLE::default());
        CreatePipe(&mut child_input, &mut input, Some(&inheritable), 0)?;
        let (child_input, input) = (Owned(child_input), Owned(input));
        let (mut output, mut child_output) = (HANDLE::default(), HANDLE::default());
        CreatePipe(&mut output, &mut child_output, Some(&inheritable), 1 << 20)?;
        let (output, child_output) = (Owned(output), Owned(child_output));
        SetHandleInformation(input.0, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0))?;
        SetHandleInformation(output.0, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0))?;

        let exe = std::env::current_exe()?;
        let mut command: Vec<u16> = format!("\"{}\" helper", exe.display())
            .encode_utf16()
            .chain([0])
            .collect();
        let mut desktop: Vec<u16> = "winsta0\\default".encode_utf16().chain([0]).collect();
        let startup = STARTUPINFOW {
            cb: size_of::<STARTUPINFOW>() as u32,
            lpDesktop: PWSTR(desktop.as_mut_ptr()),
            dwFlags: STARTF_USESTDHANDLES,
            hStdInput: child_input.0,
            hStdOutput: child_output.0,
            hStdError: child_output.0,
            ..Default::default()
        };
        let mut started = PROCESS_INFORMATION::default();
        CreateProcessAsUserW(
            Some(primary.0),
            &HSTRING::from(exe.as_os_str()),
            Some(PWSTR(command.as_mut_ptr())),
            None,
            None,
            true,
            CREATE_NO_WINDOW,
            None,
            None,
            &startup,
            &mut started,
        )?;
        drop(Owned(started.hThread));
        // The helper has its own copies now; without ours, its exit ends our reading.
        drop((child_input, child_output));
        Ok(Helper {
            process: Owned(started.hProcess),
            input: File::from_raw_handle(into_raw(input)),
            output: File::from_raw_handle(into_raw(output)),
        })
    }
}

fn into_raw(handle: Owned) -> std::os::windows::io::RawHandle {
    let raw = handle.0.0;
    std::mem::forget(handle);
    raw
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_app_is_next_to_the_resources() {
        let service =
            Path::new(r"C:\Program Files\RemoteDesk\resources\service\remote-desk-service.exe");
        assert_eq!(
            app_path(service).unwrap(),
            Path::new(r"C:\Program Files\RemoteDesk\RemoteDesk.exe")
        );
        assert!(same_path(
            Path::new(r"c:\program files\remotedesk\REMOTEDESK.EXE"),
            &app_path(service).unwrap()
        ));
        assert!(!same_path(
            Path::new(r"C:\Users\student\RemoteDesk.exe"),
            &app_path(service).unwrap()
        ));
    }
}
