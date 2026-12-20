//! Installation and removal, started by the app through a UAC prompt. The exit code is the answer.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::thread;
use std::time::{Duration, Instant};

use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::UI::Shell::{FOLDERID_ProgramFiles, KF_FLAG_DEFAULT, SHGetKnownFolderPath};
use windows_service::service::{
    ServiceAccess, ServiceAction, ServiceActionType, ServiceErrorControl, ServiceFailureActions,
    ServiceFailureResetPeriod, ServiceInfo, ServiceStartType, ServiceState, ServiceType,
};
use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};

use crate::SERVICE_NAME;
use crate::service::app_path;

pub const FAILED: u8 = 1;
/// The program is not in Program Files, where only administrators can change it.
pub const NOT_PROTECTED: u8 = 2;
pub const USAGE: u8 = 3;

const STOP_TIMEOUT: Duration = Duration::from_secs(15);

pub fn install() -> ExitCode {
    let Ok(exe) = std::env::current_exe() else {
        return ExitCode::from(FAILED);
    };
    // Windows runs this file as SYSTEM: anybody who could replace it would get these rights.
    if !is_protected(&exe) {
        return ExitCode::from(NOT_PROTECTED);
    }
    match register(exe) {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::from(FAILED),
    }
}

pub fn uninstall() -> ExitCode {
    match unregister() {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::from(FAILED),
    }
}

fn is_protected(exe: &Path) -> bool {
    let Some(program_files) = program_files() else {
        return false;
    };
    let exe = exe.to_string_lossy().to_lowercase();
    let folder = format!(
        "{}\\",
        program_files
            .to_string_lossy()
            .trim_end_matches('\\')
            .to_lowercase()
    );
    exe.starts_with(&folder)
        && !exe.contains("\\..\\")
        && app_path(Path::new(&exe)).is_some_and(|app| app.is_file())
}

fn program_files() -> Option<PathBuf> {
    // SAFETY: the returned string is copied and freed.
    unsafe {
        let path = SHGetKnownFolderPath(&FOLDERID_ProgramFiles, KF_FLAG_DEFAULT, None).ok()?;
        let result = path.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(path.0 as *const _));
        result
    }
}

fn register(exe: PathBuf) -> windows_service::Result<()> {
    let manager = ServiceManager::local_computer(
        None::<&str>,
        ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE,
    )?;
    let info = ServiceInfo {
        name: OsString::from(SERVICE_NAME),
        display_name: OsString::from("RemoteDesk Service"),
        service_type: ServiceType::OWN_PROCESS,
        start_type: ServiceStartType::AutoStart,
        error_control: ServiceErrorControl::Normal,
        executable_path: exe,
        launch_arguments: vec![OsString::from("service")],
        dependencies: vec![],
        account_name: None, // LocalSystem
        account_password: None,
    };
    let access = ServiceAccess::QUERY_STATUS | ServiceAccess::START | ServiceAccess::CHANGE_CONFIG;
    // Installing again repairs the configuration.
    let service = match manager.open_service(SERVICE_NAME, access) {
        Ok(service) => {
            service.change_config(&info)?;
            service
        }
        Err(_) => manager.create_service(&info, access)?,
    };
    service.set_description(
        "Lets the teacher answer Windows prompts and work in administrator windows during a \
         RemoteDesk session that the student has allowed. Does nothing outside such a session.",
    )?;
    service.update_failure_actions(ServiceFailureActions {
        reset_period: ServiceFailureResetPeriod::After(Duration::from_secs(24 * 60 * 60)),
        reboot_msg: None,
        command: None,
        actions: Some(vec![
            ServiceAction {
                action_type: ServiceActionType::Restart,
                delay: Duration::from_secs(5),
            };
            3
        ]),
    })?;
    if service.query_status()?.current_state != ServiceState::Running {
        service.start::<&str>(&[])?;
    }
    Ok(())
}

fn unregister() -> windows_service::Result<()> {
    let manager = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)?;
    let access = ServiceAccess::QUERY_STATUS | ServiceAccess::STOP | ServiceAccess::DELETE;
    let Ok(service) = manager.open_service(SERVICE_NAME, access) else {
        return Ok(()); // not installed
    };
    service.delete()?;
    if service.query_status()?.current_state != ServiceState::Stopped {
        let _ = service.stop();
        let start = Instant::now();
        while service.query_status()?.current_state != ServiceState::Stopped
            && start.elapsed() < STOP_TIMEOUT
        {
            thread::sleep(Duration::from_millis(100));
        }
    }
    Ok(())
}
