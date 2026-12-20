//! The named pipe on which the service waits for the app. Opened for overlapped I/O: reading and
//! writing from two threads would otherwise wait for each other.

use std::io;
use std::mem::size_of;

use windows::Win32::Foundation::{
    ERROR_IO_PENDING, ERROR_PIPE_CONNECTED, HLOCAL, LocalFree, WAIT_OBJECT_0,
};
use windows::Win32::Security::Authorization::{
    ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows::Win32::Security::{PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES};
use windows::Win32::Storage::FileSystem::{
    FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, PIPE_ACCESS_DUPLEX, ReadFile, WriteFile,
};
use windows::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
use windows::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, GetNamedPipeClientProcessId,
    GetNamedPipeClientSessionId, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE,
    PIPE_WAIT,
};
use windows::Win32::System::Threading::{INFINITE, WaitForMultipleObjects};
use windows::core::{HSTRING, w};

use crate::handle::{Event, Owned};

pub const PIPE_NAME: &str = r"\\.\pipe\RemoteDeskService";

const BUFFER_SIZE: u32 = 1 << 20;

pub struct PipeServer {
    handle: Owned,
}

impl PipeServer {
    /// Fails if somebody else has created a pipe with this name first.
    pub fn create() -> windows::core::Result<Self> {
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        // The system has full access; users who are logged on at this computer may connect. Who
        // actually may use the service is checked for every connection (see `service.rs`).
        // SAFETY: a constant, valid SDDL string; the descriptor is freed below.
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                w!("D:P(A;;GA;;;SY)(A;;GRGW;;;IU)"),
                SDDL_REVISION_1,
                &mut descriptor,
                None,
            )
        }?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: descriptor.0,
            bInheritHandle: false.into(),
        };
        // One instance only, and it must be the first: nobody can put a pipe of their own in front
        // of the service or next to it.
        // SAFETY: the attributes and the name outlive the call.
        let handle = unsafe {
            CreateNamedPipeW(
                &HSTRING::from(PIPE_NAME),
                PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE | FILE_FLAG_OVERLAPPED,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                1,
                BUFFER_SIZE,
                BUFFER_SIZE,
                0,
                Some(&attributes),
            )
        };
        let error = windows::core::Error::from_thread();
        // SAFETY: allocated by the conversion above and not used any more.
        unsafe { LocalFree(Some(HLOCAL(descriptor.0))) };
        if handle.is_invalid() {
            return Err(error);
        }
        Ok(Self {
            handle: Owned(handle),
        })
    }

    /// Waits for the app. False if `stop` was set first.
    pub fn accept(&self, stop: &Event) -> windows::core::Result<bool> {
        let done = Event::new()?;
        let mut overlapped = OVERLAPPED {
            hEvent: done.handle(),
            ..Default::default()
        };
        // SAFETY: `overlapped` and its event live until the operation has ended below.
        match unsafe { ConnectNamedPipe(self.handle.0, Some(&mut overlapped)) } {
            Ok(()) => return Ok(true),
            Err(err) if err.code() == ERROR_PIPE_CONNECTED.to_hresult() => return Ok(true),
            Err(err) if err.code() == ERROR_IO_PENDING.to_hresult() => {}
            Err(err) => return Err(err),
        }
        // SAFETY: both events are open.
        let woken =
            unsafe { WaitForMultipleObjects(&[done.handle(), stop.handle()], false, INFINITE) };
        if woken != WAIT_OBJECT_0 {
            // SAFETY: the operation was started above with this `overlapped`.
            let _ = unsafe { CancelIoEx(self.handle.0, Some(&overlapped)) };
        }
        let mut transferred = 0;
        // SAFETY: waits until the operation has ended, so `overlapped` may go away after it.
        let result =
            unsafe { GetOverlappedResult(self.handle.0, &overlapped, &mut transferred, true) };
        Ok(woken == WAIT_OBJECT_0 && result.is_ok())
    }

    /// Ends the connection; reading and writing on other threads fail then.
    pub fn disconnect(&self) {
        // SAFETY: the pipe is open.
        let _ = unsafe { DisconnectNamedPipe(self.handle.0) };
    }

    pub fn client_process_id(&self) -> windows::core::Result<u32> {
        let mut id = 0;
        // SAFETY: `id` is a valid place for the result.
        unsafe { GetNamedPipeClientProcessId(self.handle.0, &mut id) }?;
        Ok(id)
    }

    /// The session the client connected from: known to the pipe itself, not looked up by id.
    pub fn client_session_id(&self) -> windows::core::Result<u32> {
        let mut id = 0;
        // SAFETY: `id` is a valid place for the result.
        unsafe { GetNamedPipeClientSessionId(self.handle.0, &mut id) }?;
        Ok(id)
    }

    pub fn read(&self, buffer: &mut [u8]) -> io::Result<usize> {
        self.transfer(|overlapped| {
            // SAFETY: the buffer and `overlapped` live until `transfer` has waited for the end.
            unsafe { ReadFile(self.handle.0, Some(buffer), None, Some(overlapped)) }
        })
    }

    pub fn write_all(&self, mut data: &[u8]) -> io::Result<()> {
        while !data.is_empty() {
            let written = self.transfer(|overlapped| {
                // SAFETY: as in `read`.
                unsafe { WriteFile(self.handle.0, Some(data), None, Some(overlapped)) }
            })?;
            if written == 0 {
                return Err(io::ErrorKind::WriteZero.into());
            }
            data = &data[written..];
        }
        Ok(())
    }

    /// Starts an operation and waits for its end. Zero bytes read is the end of the stream.
    fn transfer(
        &self,
        start: impl FnOnce(*mut OVERLAPPED) -> windows::core::Result<()>,
    ) -> io::Result<usize> {
        let done = Event::new()?;
        let mut overlapped = OVERLAPPED {
            hEvent: done.handle(),
            ..Default::default()
        };
        match start(&mut overlapped) {
            Ok(()) => {}
            Err(err) if err.code() == ERROR_IO_PENDING.to_hresult() => {}
            Err(err) => return Err(err.into()),
        }
        let mut transferred = 0;
        // SAFETY: waits for the end of the operation that uses `overlapped`.
        unsafe { GetOverlappedResult(self.handle.0, &overlapped, &mut transferred, true) }?;
        Ok(transferred as usize)
    }
}
