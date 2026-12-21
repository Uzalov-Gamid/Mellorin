//! Automatic, local-only safety copies made before a calendar replacement.
//! The caller cannot select a path or overwrite a previous recovery point.
use crate::account::profile_folder;
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;

const MAX_SIZE: usize = 256 * 1024 * 1024;
const FAILURE: &str = "recovery-failed";

fn directory(app: &tauri::AppHandle) -> Result<PathBuf, &'static str> {
    Ok(profile_folder(app)?.join("Recovery"))
}

fn is_copy(name: &str) -> bool {
    let Some((date, suffix)) = name.strip_suffix(".json").and_then(|v| v.split_once('-')) else {
        return false;
    };
    (1..=15).contains(&date.len())
        && date.bytes().all(|v| v.is_ascii_digit())
        && suffix.len() == 16
        && suffix.bytes().all(|v| v.is_ascii_hexdigit())
}

fn invalid() -> io::Error {
    io::Error::other(FAILURE)
}

fn check_folder(dir: &Path) -> io::Result<()> {
    if !dir.symlink_metadata()?.is_dir() {
        return Err(invalid());
    }
    Ok(())
}

fn read_copy(dir: &Path, name: &str) -> io::Result<String> {
    if !is_copy(name) {
        return Err(invalid());
    }
    check_folder(dir)?;
    let path = dir.join(name);
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || meta.len() > MAX_SIZE as u64 {
        return Err(invalid());
    }
    let mut text = String::new();
    File::open(path)?
        .take(MAX_SIZE as u64 + 1)
        .read_to_string(&mut text)?;
    if text.is_empty() || text.len() > MAX_SIZE {
        return Err(invalid());
    }
    Ok(text)
}

fn save_copy(dir: &Path, text: &str) -> io::Result<()> {
    if text.is_empty() || text.len() > MAX_SIZE {
        return Err(invalid());
    }
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    match builder.create(dir) {
        Ok(_) => {
            #[cfg(unix)]
            File::open(dir.parent().ok_or_else(invalid)?)?.sync_all()?;
        }
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => check_folder(dir)?,
        Err(e) => return Err(e),
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| invalid())?
        .as_millis();
    let suffix = getrandom::u64().map_err(|_| invalid())?;
    let name = format!("{now}-{suffix:016x}.json");
    let mut file = NamedTempFile::new_in(dir)?;
    file.write_all(text.as_bytes())?;
    file.as_file().sync_all()?;
    file.persist_noclobber(dir.join(&name))
        .map_err(|e| e.error)?;
    #[cfg(unix)]
    File::open(dir)?.sync_all()?;
    if read_copy(dir, &name)? != text {
        return Err(invalid());
    }
    Ok(())
}

fn list_copies(dir: &Path) -> io::Result<Vec<String>> {
    match check_folder(dir) {
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(vec![]),
        result => result?,
    }
    let mut names = vec![];
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if is_copy(&name) && entry.file_type()?.is_file() {
            names.push(name);
        }
    }
    Ok(names)
}

#[tauri::command]
pub async fn save_safety_copy(app: tauri::AppHandle, text: String) -> Result<(), &'static str> {
    let dir = directory(&app)?;
    tauri::async_runtime::spawn_blocking(move || save_copy(&dir, &text))
        .await
        .map_err(|_| FAILURE)?
        .map_err(|_| FAILURE)
}

#[tauri::command]
pub async fn list_safety_copies(app: tauri::AppHandle) -> Result<Vec<String>, &'static str> {
    let dir = directory(&app)?;
    tauri::async_runtime::spawn_blocking(move || list_copies(&dir))
        .await
        .map_err(|_| FAILURE)?
        .map_err(|_| FAILURE)
}

#[tauri::command]
pub async fn read_safety_copy(app: tauri::AppHandle, name: String) -> Result<String, &'static str> {
    let dir = directory(&app)?;
    tauri::async_runtime::spawn_blocking(move || read_copy(&dir, &name))
        .await
        .map_err(|_| FAILURE)?
        .map_err(|_| FAILURE)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn safety_copies_are_private_verified_and_unique() {
        let folder = tempfile::tempdir().unwrap();
        let dir = folder.path().join("Recovery");
        assert!(list_copies(&dir).unwrap().is_empty());
        save_copy(&dir, "first").unwrap();
        save_copy(&dir, "second").unwrap();
        fs::write(dir.join("unrelated.json"), "ignore").unwrap();
        let names = list_copies(&dir).unwrap();
        assert_eq!(names.len(), 2);
        let mut contents = names
            .iter()
            .map(|name| read_copy(&dir, name).unwrap())
            .collect::<Vec<_>>();
        contents.sort();
        assert_eq!(contents, ["first", "second"]);
        assert!(read_copy(&dir, &format!("../Recovery/{}", names[0])).is_err());
        assert!(read_copy(&dir, "unrelated.json").is_err());
        #[cfg(unix)]
        {
            use std::os::unix::fs::{symlink, PermissionsExt};
            assert_eq!(
                dir.join(&names[0]).metadata().unwrap().permissions().mode() & 0o077,
                0
            );
            let name = "1234567890123-1234567890000000.json";
            symlink(dir.join("unrelated.json"), dir.join(name)).unwrap();
            assert!(read_copy(&dir, name).is_err());
            assert_eq!(list_copies(&dir).unwrap().len(), 2);
            let link = folder.path().join("link");
            symlink(&dir, &link).unwrap();
            assert!(save_copy(&link, "private").is_err());
        }
    }
    #[test]
    fn unavailable_copy_location_reports_failure() {
        let folder = tempfile::tempdir().unwrap();
        let dir = folder.path().join("Recovery");
        fs::write(&dir, "keep").unwrap();
        assert!(save_copy(&dir, "copy").is_err());
        assert_eq!(fs::read_to_string(dir).unwrap(), "keep");
    }
}
