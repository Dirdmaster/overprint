//! The small filesystem portion needed by sidecar persistence on each host OS.
use std::{
    fs::{File, OpenOptions},
    io,
    path::{Path, PathBuf},
};
pub(super) fn canonicalize(p: &Path) -> io::Result<PathBuf> {
    let canonical = std::fs::canonicalize(p)?;
    #[cfg(windows)]
    let canonical = windows_path(canonical);
    Ok(canonical)
}
// Match Backplane's public Windows path spelling before containment comparisons.
#[cfg(any(windows, test))]
fn windows_path(canonical: PathBuf) -> PathBuf {
    let spelling = canonical.to_string_lossy();
    if let Some(rest) = spelling.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}").into()
    } else if let Some(rest) = spelling.strip_prefix(r"\\?\") {
        rest.into()
    } else {
        canonical
    }
}
#[cfg(unix)]
pub(super) const O_NOFOLLOW: i32 = libc::O_NOFOLLOW;
#[cfg(unix)]
pub(super) const O_NONBLOCK: i32 = libc::O_NONBLOCK;
#[cfg(windows)]
pub(super) const O_NOFOLLOW: i32 = 0x00200000;
#[cfg(windows)]
pub(super) const O_NONBLOCK: i32 = 0;
#[cfg(not(any(unix, windows)))]
pub(super) const O_NOFOLLOW: i32 = 0;
#[cfg(not(any(unix, windows)))]
pub(super) const O_NONBLOCK: i32 = 0;
pub(super) trait OpenOptionsExt {
    fn custom_flags(&mut self, flags: i32) -> &mut Self;
    fn mode(&mut self, mode: u32) -> &mut Self;
}
impl OpenOptionsExt for OpenOptions {
    fn custom_flags(&mut self, flags: i32) -> &mut Self {
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::custom_flags(self, flags);
        #[cfg(windows)]
        std::os::windows::fs::OpenOptionsExt::custom_flags(self, flags as u32);
        #[cfg(not(any(unix, windows)))]
        let _ = flags;
        self
    }
    fn mode(&mut self, mode: u32) -> &mut Self {
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(self, mode);
        #[cfg(not(unix))]
        let _ = mode;
        self
    }
}
#[cfg(not(windows))]
pub(super) fn rename(from: &Path, to: &Path) -> io::Result<()> {
    std::fs::rename(from, to)
}
#[cfg(windows)]
pub(super) fn rename(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };
    let a: Vec<u16> = from.as_os_str().encode_wide().chain(Some(0)).collect();
    let b: Vec<u16> = to.as_os_str().encode_wide().chain(Some(0)).collect();
    if unsafe {
        MoveFileExW(
            a.as_ptr(),
            b.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    } != 0
    {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}
pub(super) fn sync_dir(path: &Path) -> io::Result<()> {
    File::open(path)?.sync_all()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_paths_match_the_host_root_for_local_and_unc_projects() {
        assert_eq!(windows_path(PathBuf::from(r"\\?\C:\boards\board.kicad_pcb")), PathBuf::from(r"C:\boards\board.kicad_pcb"));
        assert_eq!(windows_path(PathBuf::from(r"\\?\UNC\server\share\board.kicad_pcb")), PathBuf::from(r"\\server\share\board.kicad_pcb"));
        assert_eq!(windows_path(PathBuf::from(r"C:\boards\board.kicad_pcb")), PathBuf::from(r"C:\boards\board.kicad_pcb"));
    }
}
