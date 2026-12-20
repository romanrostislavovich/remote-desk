//! The service: waits for the app on the pipe, checks it, and connects it to a helper started in
//! the student's session. One app at a time; the helper lives exactly as long as the connection.

use std::ffi::OsString;
use std::fs::File;
use std::io::{Read, Write};
use std::os::windows::io::FromRawHandle;
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use windows::Win32::Foundation::{
    HANDLE, HANDLE_FLAG_INHERIT, HANDLE_FLAGS, SetHandleInformation, WAIT_OBJECT_0,
};
use windows::Win32::Security::{
    CreateRestrictedToken, DISABLE_MAX_PRIVILEGE, DuplicateTokenEx, SECURITY_ATTRIBUTES,
    SecurityImpersonation, SetTokenInformation, TOKEN_ADJUST_DEFAULT, TOKEN_ADJUST_SESSIONID,
    TOKEN_ALL_ACCESS, TOKEN_ASSIGN_PRIMARY, TOKEN_DUPLICATE, TOKEN_QUERY, TokenPrimary,
    TokenSessionId,
};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_ACTIVE_PROCESS,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject,
};
use windows::Win32::System::Pipes::CreatePipe;
use windows::Win32::System::RemoteDesktop::WTSGetActiveConsoleSessionId;
use windows::Win32::System::Threading::{
    CREATE_NO_WINDOW, CREATE_SUSPENDED, CreateProcessAsUserW, GetCurrentProcess, OpenProcessToken,
    PROCESS_INFORMATION, ResumeThread, STARTF_USESTDHANDLES, STARTUPINFOW, TerminateProcess,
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
use crate::install::is_protected;
use crate::pipe::PipeServer;
use crate::security::{Process, same_path, session_user};

/// The helper releases what is pressed and quits when the app is gone; this is how long it has.
const HELPER_EXIT_MS: u32 = 3000;

define_windows_service!(ffi_service_main, service_main);

pub fn run() -> windows_service::Result<()> {
    service_dispatcher::start(SERVICE_NAME, ffi_service_main)
}

fn service_main(_arguments: Vec<OsString>) {
    // Somebody may have changed who can change the files since the installation.
    if !std::env::current_exe().is_ok_and(|exe| is_protected(&exe)) {
        return; // Windows reports that the service has stopped
    }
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
/// next to the service, run by the person at this computer in their session.
fn allowed_session(pipe: &PipeServer) -> Option<u32> {
    // SAFETY: plain query.
    let console = unsafe { WTSGetActiveConsoleSessionId() };
    if pipe.client_session_id().ok()? != console {
        return None;
    }
    // Kept open for all the checks, so its id cannot pass to another process meanwhile.
    let process = Process::open(pipe.client_process_id().ok()?)?;
    let (user, session) = process.identity()?;
    let expected = app_path(&std::env::current_exe().ok()?)?;
    let allowed = session == console
        && session_user(console).is_some_and(|person| person == user)
        && process
            .image()
            .is_some_and(|image| same_path(&image, &expected))
        && process.running();
    allowed.then_some(console)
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

struct Helper {
    process: Owned,
    /// Ends the helper when closed; it may not start other programs.
    _job: Owned,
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
        _job,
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
        if WaitForSingleObject(process.0, HELPER_EXIT_MS) != WAIT_OBJECT_0 {
            let _ = TerminateProcess(process.0, 1);
        }
    }
}

/// A copy of this program in the student's session, as SYSTEM without its privileges: it needs
/// none to reach the secure desktop, to type and to take pictures. Connected by two anonymous
/// pipes, in a job that ends it and lets it start nothing.
fn start_helper(session: u32) -> windows::core::Result<Helper> {
    // SAFETY: every handle is owned by `Owned` and closed; the strings outlive the calls.
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(GetCurrentProcess(), TOKEN_ALL_ACCESS, &mut token)?;
        let token = Owned(token);
        let mut restricted = HANDLE::default();
        CreateRestrictedToken(
            token.0,
            DISABLE_MAX_PRIVILEGE,
            None,
            None,
            None,
            &mut restricted,
        )?;
        let restricted = Owned(restricted);
        let mut primary = HANDLE::default();
        DuplicateTokenEx(
            restricted.0,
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
            // Not the protocol's pipe: a panic message there would break the stream.
            hStdError: HANDLE(ptr::null_mut()),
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
            CREATE_NO_WINDOW | CREATE_SUSPENDED,
            None,
            None,
            &startup,
            &mut started,
        )?;
        let (process, thread) = (Owned(started.hProcess), Owned(started.hThread));
        let job = match helper_job().and_then(|job| {
            AssignProcessToJobObject(job.0, process.0)?;
            Ok(job)
        }) {
            Ok(job) => job,
            Err(err) => {
                let _ = TerminateProcess(process.0, 1);
                return Err(err);
            }
        };
        ResumeThread(thread.0);
        drop(thread);
        // The helper has its own copies now; without ours, its exit ends our reading.
        drop((child_input, child_output));
        Ok(Helper {
            process,
            _job: job,
            input: File::from_raw_handle(into_raw(input)),
            output: File::from_raw_handle(into_raw(output)),
        })
    }
}

fn helper_job() -> windows::core::Result<Owned> {
    // SAFETY: the job is closed by `Owned`; the limits are a valid structure of their size.
    unsafe {
        let job = Owned(CreateJobObjectW(None, None)?);
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
        limits.BasicLimitInformation.ActiveProcessLimit = 1;
        SetInformationJobObject(
            job.0,
            JobObjectExtendedLimitInformation,
            (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )?;
        Ok(job)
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
    }
}
