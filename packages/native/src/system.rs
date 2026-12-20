//! Administrator rights and the places where Windows does not accept our input (ADR-0002).

use napi::bindgen_prelude::AsyncTask;
use napi::{Env, Task};
use napi_derive::napi;

/// "elevated", "available" (the user may confirm a UAC prompt) or "unavailable".
#[napi]
pub fn elevation() -> napi::Result<String> {
    imp::elevation()
        .map(str::to_string)
        .map_err(napi::Error::from_reason)
}

/// "secure-desktop" (UAC prompt, lock screen), "administrator-window" or null.
#[napi]
pub fn input_obstacle() -> Option<String> {
    imp::input_obstacle().map(str::to_string)
}

pub struct RunElevated {
    file: String,
    parameters: String,
}

impl Task for RunElevated {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> napi::Result<bool> {
        imp::run_elevated(&self.file, &self.parameters).map_err(napi::Error::from_reason)
    }

    fn resolve(&mut self, _env: Env, started: bool) -> napi::Result<bool> {
        Ok(started)
    }
}

/// Starts a program as administrator. Waits for the answer to the UAC prompt on another thread;
/// false if the user has refused.
#[napi(ts_return_type = "Promise<boolean>")]
pub fn run_elevated(file: String, parameters: String) -> AsyncTask<RunElevated> {
    AsyncTask::new(RunElevated { file, parameters })
}

pub struct RunElevatedAndWait {
    file: String,
    parameters: String,
}

impl Task for RunElevatedAndWait {
    type Output = Option<u32>;
    type JsValue = Option<u32>;

    fn compute(&mut self) -> napi::Result<Option<u32>> {
        imp::run_elevated_and_wait(&self.file, &self.parameters).map_err(napi::Error::from_reason)
    }

    fn resolve(&mut self, _env: Env, exit_code: Option<u32>) -> napi::Result<Option<u32>> {
        Ok(exit_code)
    }
}

/// Like `run_elevated`, without a window, and waits for the program to end: its exit code, or
/// null if the user has refused.
#[napi(ts_return_type = "Promise<number | null>")]
pub fn run_elevated_and_wait(file: String, parameters: String) -> AsyncTask<RunElevatedAndWait> {
    AsyncTask::new(RunElevatedAndWait { file, parameters })
}

/// State of a Windows service: "running", "stopped" (also while it starts or stops) or
/// "not-installed".
#[napi]
pub fn service_state(name: String) -> napi::Result<String> {
    imp::service_state(&name)
        .map(str::to_string)
        .map_err(napi::Error::from_reason)
}

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::mem::size_of;

    use windows::Win32::Foundation::{
        CloseHandle, ERROR_ACCESS_DENIED, ERROR_CANCELLED, ERROR_SERVICE_DOES_NOT_EXIST, HANDLE,
        WIN32_ERROR,
    };
    use windows::Win32::Security::{
        GetTokenInformation, TOKEN_ELEVATION, TOKEN_ELEVATION_TYPE, TOKEN_INFORMATION_CLASS,
        TOKEN_QUERY, TokenElevation, TokenElevationType, TokenElevationTypeLimited,
    };
    use windows::Win32::System::Com::{
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize,
    };
    use windows::Win32::System::Services::{
        CloseServiceHandle, OpenSCManagerW, OpenServiceW, QueryServiceStatus, SC_HANDLE,
        SC_MANAGER_CONNECT, SERVICE_QUERY_STATUS, SERVICE_RUNNING, SERVICE_STATUS,
    };
    use windows::Win32::System::StationsAndDesktops::{
        CloseDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_READOBJECTS, GetUserObjectInformationW,
        OpenInputDesktop, UOI_NAME,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcess, GetExitCodeProcess, INFINITE, OpenProcess, OpenProcessToken,
        PROCESS_QUERY_LIMITED_INFORMATION, WaitForSingleObject,
    };
    use windows::Win32::UI::Shell::{
        SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
        ShellExecuteExW,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId, SHOW_WINDOW_CMD, SW_HIDE, SW_SHOWNORMAL,
    };
    use windows::core::{Error, HSTRING, PCWSTR, w};

    /// Closes the handle in every case.
    struct Handle(HANDLE);

    impl Drop for Handle {
        fn drop(&mut self) {
            // SAFETY: the handle was opened by us and is closed once.
            let _ = unsafe { CloseHandle(self.0) };
        }
    }

    fn is(err: &Error, code: WIN32_ERROR) -> bool {
        err.code() == code.to_hresult()
    }

    /// SAFETY: `T` must be the plain structure that Windows returns for `class`.
    unsafe fn token_information<T: Default>(
        process: HANDLE,
        class: TOKEN_INFORMATION_CLASS,
    ) -> windows::core::Result<T> {
        let mut token = HANDLE::default();
        // SAFETY: `token` is a valid place for the result.
        unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) }?;
        let token = Handle(token);
        let mut value = T::default();
        let mut length = 0;
        // SAFETY: the buffer is a `T` and its size is given.
        unsafe {
            GetTokenInformation(
                token.0,
                class,
                Some(&mut value as *mut T as *mut c_void),
                size_of::<T>() as u32,
                &mut length,
            )
        }?;
        Ok(value)
    }

    fn is_elevated(process: HANDLE) -> windows::core::Result<bool> {
        // SAFETY: TokenElevation returns a TOKEN_ELEVATION.
        let elevation: TOKEN_ELEVATION = unsafe { token_information(process, TokenElevation) }?;
        Ok(elevation.TokenIsElevated != 0)
    }

    pub fn elevation() -> Result<&'static str, String> {
        // SAFETY: a pseudo handle that needs no closing.
        let process = unsafe { GetCurrentProcess() };
        if is_elevated(process).map_err(|err| err.to_string())? {
            return Ok("elevated");
        }
        // SAFETY: TokenElevationType returns a TOKEN_ELEVATION_TYPE.
        let kind: TOKEN_ELEVATION_TYPE = unsafe { token_information(process, TokenElevationType) }
            .map_err(|err| err.to_string())?;
        // Only an administrator has a limited token. Another account would need somebody else's
        // password, and the app would then run with that person's settings and device ID.
        Ok(if kind == TokenElevationTypeLimited {
            "available"
        } else {
            "unavailable"
        })
    }

    pub fn input_obstacle() -> Option<&'static str> {
        if secure_desktop_active() {
            Some("secure-desktop")
        } else if administrator_window_active() {
            Some("administrator-window")
        } else {
            None
        }
    }

    fn secure_desktop_active() -> bool {
        // SAFETY: plain call; the desktop is closed below.
        let opened =
            unsafe { OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS) };
        let desktop = match opened {
            Ok(desktop) => desktop,
            // Only the system may open the desktop of UAC and of the lock screen.
            Err(err) => return is(&err, ERROR_ACCESS_DENIED),
        };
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
        // SAFETY: opened above and not used any more.
        let _ = unsafe { CloseDesktop(desktop) };
        let length = name.iter().position(|&c| c == 0).unwrap_or(name.len());
        result.is_ok() && !String::from_utf16_lossy(&name[..length]).eq_ignore_ascii_case("default")
    }

    /// Whether the active window belongs to an administrator's program while we are not one.
    fn administrator_window_active() -> bool {
        // SAFETY: a pseudo handle that needs no closing.
        if is_elevated(unsafe { GetCurrentProcess() }).unwrap_or(true) {
            return false;
        }
        // SAFETY: plain query.
        let window = unsafe { GetForegroundWindow() };
        if window.0.is_null() {
            return false;
        }
        let mut id = 0;
        // SAFETY: `id` is a valid place for the result.
        unsafe { GetWindowThreadProcessId(window, Some(&mut id)) };
        if id == 0 {
            return false;
        }
        // SAFETY: the handle is closed by `Handle`.
        let elevated = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id) }
            .map(Handle)
            .and_then(|process| is_elevated(process.0));
        match elevated {
            Ok(elevated) => elevated,
            // Programs of the same user can be asked, unless they have more rights.
            Err(err) => is(&err, ERROR_ACCESS_DENIED),
        }
    }

    pub fn run_elevated(file: &str, parameters: &str) -> Result<bool, String> {
        Ok(shell_execute(file, parameters, SW_SHOWNORMAL, false)?.is_some())
    }

    pub fn run_elevated_and_wait(file: &str, parameters: &str) -> Result<Option<u32>, String> {
        let Some(process) = shell_execute(file, parameters, SW_HIDE, true)? else {
            return Ok(None);
        };
        let process = Handle(process);
        let mut code = 0;
        // SAFETY: the process handle is open; `code` is a valid place for the result.
        unsafe {
            WaitForSingleObject(process.0, INFINITE);
            GetExitCodeProcess(process.0, &mut code)
        }
        .map_err(|err| err.to_string())?;
        Ok(Some(code))
    }

    /// "runas": the UAC prompt. None if the user has refused; with `wait`, the process to close.
    fn shell_execute(
        file: &str,
        parameters: &str,
        show: SHOW_WINDOW_CMD,
        wait: bool,
    ) -> Result<Option<HANDLE>, String> {
        let file = HSTRING::from(file);
        let parameters = HSTRING::from(parameters);
        let mut info = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            // The thread has no message loop and the caller reports errors itself.
            fMask: SEE_MASK_NOASYNC
                | SEE_MASK_FLAG_NO_UI
                | if wait { SEE_MASK_NOCLOSEPROCESS } else { 0 },
            lpVerb: w!("runas"),
            lpFile: PCWSTR(file.as_ptr()),
            lpParameters: PCWSTR(parameters.as_ptr()),
            nShow: show.0,
            ..Default::default()
        };
        // SAFETY: `info` is complete and its strings outlive the call; COM is released only if
        // it was initialized here.
        let result = unsafe {
            let com = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
            let result = ShellExecuteExW(&mut info);
            if com.is_ok() {
                CoUninitialize();
            }
            result
        };
        match result {
            Ok(()) if wait && info.hProcess.is_invalid() => Err("No process was started".into()),
            Ok(()) => Ok(Some(info.hProcess)),
            Err(err) if is(&err, ERROR_CANCELLED) => Ok(None),
            Err(err) => Err(err.to_string()),
        }
    }

    /// Closes a service handle in every case.
    struct Service(SC_HANDLE);

    impl Drop for Service {
        fn drop(&mut self) {
            // SAFETY: opened by us and closed once.
            let _ = unsafe { CloseServiceHandle(self.0) };
        }
    }

    pub fn service_state(name: &str) -> Result<&'static str, String> {
        // SAFETY: plain calls; the handles are closed by `Service`.
        let manager = unsafe { OpenSCManagerW(PCWSTR::null(), PCWSTR::null(), SC_MANAGER_CONNECT) }
            .map(Service)
            .map_err(|err| err.to_string())?;
        let service =
            match unsafe { OpenServiceW(manager.0, &HSTRING::from(name), SERVICE_QUERY_STATUS) } {
                Ok(service) => Service(service),
                Err(err) if is(&err, ERROR_SERVICE_DOES_NOT_EXIST) => return Ok("not-installed"),
                Err(err) => return Err(err.to_string()),
            };
        let mut status = SERVICE_STATUS::default();
        // SAFETY: `status` is a valid place for the result.
        unsafe { QueryServiceStatus(service.0, &mut status) }.map_err(|err| err.to_string())?;
        Ok(if status.dwCurrentState == SERVICE_RUNNING {
            "running"
        } else {
            "stopped"
        })
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn elevation() -> Result<&'static str, String> {
        Ok("unavailable")
    }

    pub fn input_obstacle() -> Option<&'static str> {
        None
    }

    pub fn run_elevated(_file: &str, _parameters: &str) -> Result<bool, String> {
        Err("Only Windows has administrator prompts".into())
    }

    pub fn run_elevated_and_wait(_file: &str, _parameters: &str) -> Result<Option<u32>, String> {
        Err("Only Windows has administrator prompts".into())
    }

    pub fn service_state(_name: &str) -> Result<&'static str, String> {
        Ok("not-installed")
    }
}
