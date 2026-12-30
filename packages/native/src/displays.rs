use napi_derive::napi;

/// A physical monitor, in virtual-desktop coordinates (physical pixels).
#[napi(object)]
#[derive(Debug, Clone)]
pub struct DisplayInfo {
    /// Stable-for-session identifier (OS device name on Windows).
    pub id: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    /// 1.0 = 96 DPI on Windows.
    pub scale_factor: f64,
    pub primary: bool,
    /// Index in `EnumDisplayDevices`: the GDI capture of Chromium names its sources by it.
    pub capture_index: Option<u32>,
}

/// Enumerates connected monitors.
#[napi]
pub fn get_displays() -> napi::Result<Vec<DisplayInfo>> {
    imp::get_displays().map_err(napi::Error::from_reason)
}

#[cfg(windows)]
mod imp {
    use super::DisplayInfo;
    use windows::Win32::Foundation::{LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{
        DISPLAY_DEVICEW, EnumDisplayDevicesW, EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR,
        MONITORINFO, MONITORINFOEXW,
    };
    use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
    use windows::core::{BOOL, PCWSTR};

    const MONITORINFOF_PRIMARY: u32 = 1;

    unsafe extern "system" fn collect(
        monitor: HMONITOR,
        _hdc: HDC,
        _rect: *mut RECT,
        data: LPARAM,
    ) -> BOOL {
        // SAFETY: `data` is the `&mut Vec<HMONITOR>` passed by `get_displays` below.
        let monitors = unsafe { &mut *(data.0 as *mut Vec<HMONITOR>) };
        monitors.push(monitor);
        BOOL(1)
    }

    /// Names of the display devices (`\\.\DISPLAY1`), in the order of their indexes.
    fn device_names() -> Vec<[u16; 32]> {
        let mut names = Vec::new();
        loop {
            let mut device = DISPLAY_DEVICEW {
                cb: std::mem::size_of::<DISPLAY_DEVICEW>() as u32,
                ..Default::default()
            };
            // SAFETY: `device` is a properly sized DISPLAY_DEVICEW.
            let ok =
                unsafe { EnumDisplayDevicesW(PCWSTR::null(), names.len() as u32, &mut device, 0) };
            if !ok.as_bool() {
                return names;
            }
            names.push(device.DeviceName);
        }
    }

    pub fn get_displays() -> Result<Vec<DisplayInfo>, String> {
        let mut monitors: Vec<HMONITOR> = Vec::new();
        // SAFETY: the callback only writes to `monitors`, which outlives the call.
        let ok = unsafe {
            EnumDisplayMonitors(
                None,
                None,
                Some(collect),
                LPARAM(&mut monitors as *mut Vec<HMONITOR> as isize),
            )
        };
        if !ok.as_bool() {
            return Err("EnumDisplayMonitors failed".into());
        }

        let devices = device_names();
        let mut result = Vec::with_capacity(monitors.len());
        for monitor in monitors {
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            // SAFETY: `info` is a properly sized MONITORINFOEXW.
            let ok = unsafe {
                GetMonitorInfoW(
                    monitor,
                    &mut info as *mut MONITORINFOEXW as *mut MONITORINFO,
                )
            };
            if !ok.as_bool() {
                continue;
            }

            let (mut dpi_x, mut dpi_y) = (96u32, 96u32);
            // SAFETY: plain out-parameters; on failure we keep 96 DPI.
            let _ = unsafe { GetDpiForMonitor(monitor, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) };

            let r = info.monitorInfo.rcMonitor;
            let name_len = info
                .szDevice
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(info.szDevice.len());
            let name = &info.szDevice[..name_len];
            let index = devices
                .iter()
                .position(|device| device[..name_len] == *name && device.get(name_len) == Some(&0));
            result.push(DisplayInfo {
                id: String::from_utf16_lossy(name),
                x: r.left,
                y: r.top,
                width: (r.right - r.left).max(0) as u32,
                height: (r.bottom - r.top).max(0) as u32,
                scale_factor: f64::from(dpi_x) / 96.0,
                primary: info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0,
                capture_index: index.map(|i| i as u32),
            });
        }
        Ok(result)
    }
}

#[cfg(not(windows))]
mod imp {
    use super::DisplayInfo;

    // macOS implementation (CGGetActiveDisplayList) lands in phase 2/3.
    pub fn get_displays() -> Result<Vec<DisplayInfo>, String> {
        Ok(Vec::new())
    }
}
