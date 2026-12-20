//! Who is who: processes and their tokens, paths, and who may change the service's files.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use windows::Win32::Foundation::{
    ERROR_SUCCESS, GENERIC_ALL, GENERIC_WRITE, HANDLE, HLOCAL, LocalFree, WAIT_TIMEOUT,
};
use windows::Win32::Globalization::{CSTR_EQUAL, CompareStringOrdinal};
use windows::Win32::NetworkManagement::NetManagement::{
    LOCALGROUP_MEMBERS_INFO_0, MAX_PREFERRED_LENGTH, NetApiBufferFree, NetLocalGroupGetMembers,
};
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSidToSidW, GetNamedSecurityInfoW, SE_FILE_OBJECT,
};
use windows::Win32::Security::{
    ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, DACL_SECURITY_INFORMATION, GetAce, GetTokenInformation,
    INHERIT_ONLY_ACE, LookupAccountSidW, OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
    SID_NAME_USE, TOKEN_QUERY, TOKEN_USER, TokenSessionId, TokenUser,
};
use windows::Win32::Storage::FileSystem::{
    DELETE, FILE_APPEND_DATA, FILE_DELETE_CHILD, FILE_WRITE_ATTRIBUTES, FILE_WRITE_DATA,
    FILE_WRITE_EA, WRITE_DAC, WRITE_OWNER,
};
use windows::Win32::System::RemoteDesktop::WTSQueryUserToken;
use windows::Win32::System::Threading::{
    OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SYNCHRONIZE, QueryFullProcessImageNameW, WaitForSingleObject,
};
use windows::core::{HSTRING, PCWSTR, PWSTR};

use crate::handle::Owned;

pub const SYSTEM: &str = "S-1-5-18";
const ADMINISTRATORS: &str = "S-1-5-32-544";
const TRUSTED_INSTALLER: &str = "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464";

/// An open process: it cannot be replaced by another one with the same id while this is kept.
pub struct Process(Owned);

impl Process {
    pub fn open(id: u32) -> Option<Self> {
        // SAFETY: the handle is closed by `Owned`.
        let handle = unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                false,
                id,
            )
        }
        .ok()?;
        Some(Self(Owned(handle)))
    }

    pub fn running(&self) -> bool {
        // SAFETY: the handle is open.
        unsafe { WaitForSingleObject(self.0.0, 0) == WAIT_TIMEOUT }
    }

    pub fn image(&self) -> Option<PathBuf> {
        let mut path = vec![0u16; 32_768];
        let mut length = path.len() as u32;
        // SAFETY: the buffer and its length in characters match.
        unsafe {
            QueryFullProcessImageNameW(
                self.0.0,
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

    /// The account and the session of the process.
    pub fn identity(&self) -> Option<(String, u32)> {
        let mut token = HANDLE::default();
        // SAFETY: the token is closed by `Owned`.
        unsafe { OpenProcessToken(self.0.0, TOKEN_QUERY, &mut token) }.ok()?;
        let token = Owned(token);
        Some((token_user(&token)?, token_session(&token)?))
    }
}

/// The account of the person in a session (the user of its explorer, not elevated).
pub fn session_user(session: u32) -> Option<String> {
    let mut token = HANDLE::default();
    // SAFETY: the token is closed by `Owned`.
    unsafe { WTSQueryUserToken(session, &mut token) }.ok()?;
    token_user(&Owned(token))
}

fn token_user(token: &Owned) -> Option<String> {
    // TOKEN_USER and the SID after it; u64 for the alignment.
    let mut buffer = [0u64; 64];
    let mut length = 0;
    // SAFETY: the buffer and its size in bytes match; the SID points into it.
    unsafe {
        GetTokenInformation(
            token.0,
            TokenUser,
            Some(buffer.as_mut_ptr().cast()),
            size_of_val(&buffer) as u32,
            &mut length,
        )
        .ok()?;
        sid_string((*buffer.as_ptr().cast::<TOKEN_USER>()).User.Sid)
    }
}

fn token_session(token: &Owned) -> Option<u32> {
    let mut session = 0u32;
    let mut length = 0;
    // SAFETY: the buffer and its size match.
    unsafe {
        GetTokenInformation(
            token.0,
            TokenSessionId,
            Some((&mut session as *mut u32).cast()),
            size_of::<u32>() as u32,
            &mut length,
        )
    }
    .ok()?;
    Some(session)
}

fn sid_string(sid: PSID) -> Option<String> {
    let mut text = PWSTR::null();
    // SAFETY: the SID is valid; the string is copied and freed.
    unsafe {
        ConvertSidToStringSidW(sid, &mut text).ok()?;
        let result = text.to_string().ok();
        let _ = LocalFree(Some(HLOCAL(text.0.cast())));
        result
    }
}

/// The same file name, as Windows compares them (without regard to case).
pub fn same_path(a: &Path, b: &Path) -> bool {
    let a: Vec<u16> = a.as_os_str().encode_wide_vec();
    let b: Vec<u16> = b.as_os_str().encode_wide_vec();
    // SAFETY: plain comparison of two buffers.
    unsafe { CompareStringOrdinal(&a, &b, true) == CSTR_EQUAL }
}

trait EncodeWide {
    fn encode_wide_vec(&self) -> Vec<u16>;
}

impl EncodeWide for std::ffi::OsStr {
    fn encode_wide_vec(&self) -> Vec<u16> {
        use std::os::windows::ffi::OsStrExt;
        self.encode_wide().collect()
    }
}

/// Rights that let somebody replace a file, put another one next to it, or give themselves these.
const CHANGE: u32 = FILE_WRITE_DATA.0
    | FILE_APPEND_DATA.0
    | FILE_WRITE_EA.0
    | FILE_WRITE_ATTRIBUTES.0
    | FILE_DELETE_CHILD.0
    | DELETE.0
    | WRITE_DAC.0
    | WRITE_OWNER.0
    | GENERIC_WRITE.0
    | GENERIC_ALL.0;
const ACCESS_ALLOWED_ACE_TYPE: u8 = 0;
const ACCESS_DENIED_ACE_TYPE: u8 = 1;

/**
 * Whether only administrators can change these files and folders: their owners are, and nobody
 * else has a right to change them. Program Files is like that, but a program may have created a
 * folder in it that everybody can change. Anything unusual counts as "no".
 */
pub fn only_administrators_can_change(paths: &[PathBuf]) -> bool {
    let Some(trusted) = administrators() else {
        return false;
    };
    paths.iter().all(|path| protected(path, &trusted))
}

/// SYSTEM, TrustedInstaller, the Administrators group and its direct members.
fn administrators() -> Option<HashSet<String>> {
    let mut trusted: HashSet<String> = [SYSTEM, ADMINISTRATORS, TRUSTED_INSTALLER]
        .map(String::from)
        .into();
    let group = account_name(ADMINISTRATORS)?; // the name depends on the language of Windows
    let mut buffer: *mut u8 = std::ptr::null_mut();
    let (mut read, mut total) = (0u32, 0u32);
    // SAFETY: the buffer is freed below; entries are read within `read`.
    unsafe {
        let status = NetLocalGroupGetMembers(
            PCWSTR::null(),
            &HSTRING::from(group),
            0,
            &mut buffer,
            MAX_PREFERRED_LENGTH,
            &mut read,
            &mut total,
            None,
        );
        if status != 0 {
            if !buffer.is_null() {
                NetApiBufferFree(Some(buffer.cast()));
            }
            return None;
        }
        let members =
            std::slice::from_raw_parts(buffer.cast::<LOCALGROUP_MEMBERS_INFO_0>(), read as usize);
        trusted.extend(members.iter().filter_map(|m| sid_string(m.lgrmi0_sid)));
        NetApiBufferFree(Some(buffer.cast()));
    }
    Some(trusted)
}

fn account_name(sid: &str) -> Option<String> {
    let mut binary = PSID::default();
    // SAFETY: the SID is freed below; the buffers and their lengths match.
    unsafe {
        ConvertStringSidToSidW(&HSTRING::from(sid), &mut binary).ok()?;
        let mut name = [0u16; 256];
        let mut domain = [0u16; 256];
        let (mut name_length, mut domain_length) = (name.len() as u32, domain.len() as u32);
        let mut kind = SID_NAME_USE::default();
        let result = LookupAccountSidW(
            PCWSTR::null(),
            binary,
            Some(PWSTR(name.as_mut_ptr())),
            &mut name_length,
            Some(PWSTR(domain.as_mut_ptr())),
            &mut domain_length,
            &mut kind,
        );
        let _ = LocalFree(Some(HLOCAL(binary.0)));
        result.ok()?;
        Some(String::from_utf16_lossy(&name[..name_length as usize]))
    }
}

fn protected(path: &Path, trusted: &HashSet<String>) -> bool {
    let mut owner = PSID::default();
    let mut dacl: *mut ACL = std::ptr::null_mut();
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: owner and DACL point into the descriptor, which is freed at the end.
    unsafe {
        let status = GetNamedSecurityInfoW(
            &HSTRING::from(path.as_os_str()),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            Some(&mut owner),
            None,
            Some(&mut dacl),
            None,
            &mut descriptor,
        );
        if status != ERROR_SUCCESS {
            return false;
        }
        let result = !dacl.is_null() // no DACL: everybody may do everything
            && sid_string(owner).is_some_and(|owner| trusted.contains(&owner))
            && (0..u32::from((*dacl).AceCount)).all(|i| {
                let mut ace = std::ptr::null_mut();
                if GetAce(dacl, i, &mut ace).is_err() {
                    return false;
                }
                let header = &*ace.cast::<ACE_HEADER>();
                if header.AceFlags & INHERIT_ONLY_ACE.0 as u8 != 0 {
                    return true; // only for what is created inside later
                }
                match header.AceType {
                    ACCESS_DENIED_ACE_TYPE => true,
                    ACCESS_ALLOWED_ACE_TYPE => {
                        let allowed = &*ace.cast::<ACCESS_ALLOWED_ACE>();
                        let sid = PSID((&allowed.SidStart as *const u32).cast_mut().cast());
                        allowed.Mask & CHANGE == 0
                            || sid_string(sid).is_some_and(|sid| trusted.contains(&sid))
                    }
                    _ => false, // conditional and object entries are not expected here
                }
            });
        let _ = LocalFree(Some(HLOCAL(descriptor.0)));
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_paths_like_windows() {
        assert!(same_path(
            Path::new(r"c:\program files\remotedesk\REMOTEDESK.EXE"),
            Path::new(r"C:\Program Files\RemoteDesk\RemoteDesk.exe")
        ));
        // The Kelvin sign is not a K for the file system.
        assert!(!same_path(
            Path::new("C:\\\u{212A}.exe"),
            Path::new(r"C:\k.exe")
        ));
    }

    #[test]
    fn system_files_are_protected_and_temporary_ones_are_not() {
        let windows = PathBuf::from(std::env::var("SystemRoot").unwrap());
        assert!(only_administrators_can_change(&[windows.join("System32")]));

        let folder = std::env::temp_dir().join(format!("rd-acl-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        // Users may change it, like a folder some programs make in Program Files.
        let granted = std::process::Command::new("icacls")
            .arg(&folder)
            .args(["/grant", "*S-1-5-32-545:(M)"])
            .output()
            .unwrap();
        assert!(granted.status.success());
        assert!(!only_administrators_can_change(std::slice::from_ref(
            &folder
        )));
        std::fs::remove_dir_all(folder).unwrap();
    }
}
