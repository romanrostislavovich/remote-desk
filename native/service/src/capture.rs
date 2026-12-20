//! Pictures of the desktop the calling thread is on. GDI is slow but works on the secure desktop,
//! which is a few still pictures a second.

use std::ffi::c_void;
use std::mem::size_of;
use std::ptr::null_mut;

use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CAPTUREBLT, CreateCompatibleDC, CreateDIBSection,
    DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC, HALFTONE, ReleaseDC, SRCCOPY, SelectObject,
    SetStretchBltMode, StretchBlt,
};

use crate::protocol::Rect;

/// Longest side of a picture: the app scales it to the monitor anyway.
pub const MAX_SIDE: i32 = 1920;

/// The size of the picture of `rect`: the same proportions, no side longer than `MAX_SIDE`.
pub fn picture_size(rect: &Rect) -> (i32, i32) {
    let (width, height) = (i64::from(rect.width.max(1)), i64::from(rect.height.max(1)));
    let longest = width.max(height);
    let max = i64::from(MAX_SIDE);
    if longest <= max {
        return (width as i32, height as i32);
    }
    let scale = |side: i64| ((side * max + longest / 2) / longest).max(1) as i32;
    (scale(width), scale(height))
}

/// BGRA rows from the top, alpha set. `rect` is in virtual-desktop pixels.
pub fn capture(rect: &Rect) -> windows::core::Result<(u32, u32, Vec<u8>)> {
    let (width, height) = picture_size(rect);
    // SAFETY: every object is released below in the reverse order; the bitmap memory belongs to
    // the DIB section and is copied before it is deleted.
    unsafe {
        let screen = GetDC(None);
        if screen.is_invalid() {
            return Err(windows::core::Error::from_thread());
        }
        let memory = CreateCompatibleDC(Some(screen));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height, // rows from the top
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut c_void = null_mut();
        let result = CreateDIBSection(Some(screen), &info, DIB_RGB_COLORS, &mut bits, None, 0)
            .and_then(|bitmap| {
                let previous = SelectObject(memory, bitmap.into());
                SetStretchBltMode(memory, HALFTONE);
                let copied = StretchBlt(
                    memory,
                    0,
                    0,
                    width,
                    height,
                    Some(screen),
                    rect.x,
                    rect.y,
                    rect.width,
                    rect.height,
                    SRCCOPY | CAPTUREBLT,
                )
                .as_bool();
                let pixels = if copied && !bits.is_null() {
                    let length = width as usize * height as usize * 4;
                    let mut pixels = std::slice::from_raw_parts(bits as *const u8, length).to_vec();
                    // GDI leaves the alpha at zero, which would be a transparent picture.
                    for alpha in pixels.iter_mut().skip(3).step_by(4) {
                        *alpha = 255;
                    }
                    Ok(pixels)
                } else {
                    Err(windows::core::Error::from_thread())
                };
                SelectObject(memory, previous);
                let _ = DeleteObject(bitmap.into());
                pixels
            });
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
        Ok((width as u32, height as u32, result?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(width: i32, height: i32) -> Rect {
        Rect {
            x: 0,
            y: 0,
            width,
            height,
        }
    }

    #[test]
    fn keeps_small_pictures() {
        assert_eq!(picture_size(&rect(1920, 1080)), (1920, 1080));
        assert_eq!(picture_size(&rect(1280, 1024)), (1280, 1024));
    }

    #[test]
    fn scales_large_pictures_down() {
        assert_eq!(picture_size(&rect(3840, 2160)), (1920, 1080));
        assert_eq!(picture_size(&rect(2160, 3840)), (1080, 1920));
        assert_eq!(picture_size(&rect(5120, 1440)), (1920, 540));
    }

    /// CI runs on a desktop of its own: there is something to see.
    #[test]
    fn captures_the_screen() {
        let (width, height, pixels) = capture(&rect(64, 48)).unwrap();
        assert_eq!((width, height), (64, 48));
        assert_eq!(pixels.len(), 64 * 48 * 4);
        assert!(pixels.iter().skip(3).step_by(4).all(|&alpha| alpha == 255));
    }
}
