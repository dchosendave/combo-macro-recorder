use serde::Serialize;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ComboFileEntry {
    pub name: String,
    pub path: String,
}

/// Combo files are small JSON documents; anything larger is not a combo and
/// must not be pulled into memory (or into the WebView) wholesale.
const MAX_COMBO_BYTES: u64 = 4 * 1024 * 1024;
/// Jitbit macros are plain text; long recordings stay far below this.
const MAX_JITBIT_BYTES: u64 = 8 * 1024 * 1024;

/// Defense in depth for the file commands: the WebView may only touch
/// absolute paths with an expected extension, so a compromised or buggy
/// frontend cannot read or overwrite arbitrary files such as executables,
/// configuration, or relative paths resolved against the working directory.
fn checked_path<'a>(path: &'a str, extensions: &[&str], kind: &str) -> Result<&'a Path, String> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err(format!("{kind} path must be absolute"));
    }
    let allowed = path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| extensions.iter().any(|allowed| ext.eq_ignore_ascii_case(allowed)));
    if !allowed {
        return Err(format!("{kind} files must use the .{} extension", extensions.join(" or .")));
    }
    Ok(path)
}

fn combo_path(path: &str) -> Result<&Path, String> {
    checked_path(path, &["json"], "Combo")
}

/// Reads at most `limit` bytes, rejecting larger files before allocating.
fn read_limited(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let metadata = fs::metadata(path).map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("Path is not a file".into());
    }
    if metadata.len() > limit {
        return Err(format!("File is too large ({} KB limit)", limit / 1024));
    }
    fs::read(path).map_err(|error| error.to_string())
}

fn read_text_limited(path: &Path, limit: u64) -> Result<String, String> {
    String::from_utf8(read_limited(path, limit)?).map_err(|_| "File is not valid UTF-8 text".to_string())
}

fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(".bak");
    PathBuf::from(name)
}

fn temp_path(path: &Path, label: &str, attempt: u8) -> Result<PathBuf, String> {
    let parent = path
        .parent()
        .ok_or_else(|| "File has no parent directory".to_string())?;
    let name = path
        .file_name()
        .ok_or_else(|| "File has no name".to_string())?
        .to_string_lossy();
    Ok(parent.join(format!(
        ".{name}.{}.{label}.{attempt}.tmp",
        std::process::id()
    )))
}

fn create_temp(path: &Path, label: &str) -> Result<(PathBuf, File), String> {
    for attempt in 0..10 {
        let temp = temp_path(path, label, attempt)?;
        match OpenOptions::new().write(true).create_new(true).open(&temp) {
            Ok(file) => return Ok((temp, file)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("Could not create a temporary save file".into())
}

#[cfg(windows)]
fn replace_file(source: &Path, destination: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };

    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let destination: Vec<u16> = destination
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    let ok = unsafe {
        MoveFileExW(
            source.as_ptr(),
            destination.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok == 0 {
        Err(std::io::Error::last_os_error().to_string())
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn replace_file(source: &Path, destination: &Path) -> Result<(), String> {
    fs::rename(source, destination).map_err(|error| error.to_string())
}

fn write_replacement(path: &Path, content: &[u8], label: &str) -> Result<(), String> {
    let (temp, mut file) = create_temp(path, label)?;
    let result = (|| {
        file.write_all(content).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
        drop(file);
        replace_file(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// Atomically writes combo JSON. Before replacing an existing file, its
/// previous contents are durably copied to a sibling `.bak` recovery file.
#[tauri::command]
pub fn save_file(path: String, content: String) -> Result<(), String> {
    let path = combo_path(&path)?;
    if content.len() as u64 > MAX_COMBO_BYTES {
        return Err("Combo is too large to save".into());
    }
    if path.is_dir() {
        return Err("Path is a directory".into());
    }
    if path.exists() {
        let previous = fs::read(path).map_err(|error| error.to_string())?;
        write_replacement(&backup_path(path), &previous, "backup")?;
    }
    write_replacement(path, content.as_bytes(), "save")
}

/// Reads a file's raw text (used for loading combo JSON files).
#[tauri::command]
pub fn read_file(path: String) -> Result<String, String> {
    read_text_limited(combo_path(&path)?, MAX_COMBO_BYTES)
}

/// Cheap change marker for a combo file (modification time + size), read
/// from metadata only. The hotkey cache compares it on every press so an
/// external edit or replacement is picked up without re-reading unchanged files.
#[tauri::command]
pub fn combo_file_stamp(path: String) -> Result<String, String> {
    let metadata = fs::metadata(combo_path(&path)?).map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("Path is not a file".into());
    }
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |since| since.as_nanos());
    Ok(format!("{modified}:{}", metadata.len()))
}

#[tauri::command]
pub fn read_backup_file(path: String) -> Result<String, String> {
    read_text_limited(&backup_path(combo_path(&path)?), MAX_COMBO_BYTES)
}

#[tauri::command]
pub fn restore_backup_file(path: String) -> Result<(), String> {
    let path = combo_path(&path)?;
    let content = read_limited(&backup_path(path), MAX_COMBO_BYTES)?;
    write_replacement(path, &content, "restore")
}

/// Reads a Jitbit `.mcr` file as text. Jitbit exports are usually UTF-8, but
/// older ones may be UTF-16 with a BOM — both are decoded and any BOM is
/// stripped. Other encodings fail with a clear error.
#[tauri::command]
pub fn read_jitbit_file(path: String) -> Result<String, String> {
    let path = checked_path(&path, &["mcr", "txt"], "Jitbit macro")?;
    let bytes = read_limited(path, MAX_JITBIT_BYTES)?;
    decode_text(&bytes).ok_or_else(|| "File is not valid UTF-8 or UTF-16 text".to_string())
}

fn decode_text(bytes: &[u8]) -> Option<String> {
    if (bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF])) && bytes.len() % 2 != 0 {
        return None;
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        // UTF-16 LE with BOM
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16(&units).ok();
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        // UTF-16 BE with BOM
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16(&units).ok();
    }
    let text = std::str::from_utf8(bytes).ok()?;
    Some(text.strip_prefix('\u{FEFF}').unwrap_or(text).to_string())
}

/// Lists `.json` files in a directory, case-insensitive sorted. Used by the
/// Hotkeys tab's combo-file picker.
#[tauri::command]
pub fn list_combo_files(path: String) -> Result<Vec<ComboFileEntry>, String> {
    let dir = std::path::Path::new(&path);
    if !dir.is_absolute() {
        return Err("Directory path must be absolute".into());
    }
    if !dir.is_dir() {
        return Err("Directory does not exist".into());
    }

    let mut entries = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let entry_path = entry.path();
        if entry_path.is_file() && entry_path.extension().is_some_and(|e| e.eq_ignore_ascii_case("json")) {
            if let Some(name) = entry_path.file_name().and_then(|n| n.to_str()) {
                entries.push(ComboFileEntry {
                    name: name.to_string(),
                    path: entry_path.to_string_lossy().into_owned(),
                });
            }
        }
    }

    entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn rejects_odd_utf16_and_lists_uppercase_extensions_but_not_directories() {
        assert!(decode_text(&[0xff, 0xfe, 0x41]).is_none());
        assert!(decode_text(&[0xfe, 0xff, 0x41]).is_none());
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("directory.json")).unwrap();
        fs::write(dir.path().join("combo.JSON"), "{}").unwrap();
        let entries = list_combo_files(dir.path().to_string_lossy().into_owned()).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "combo.JSON");
    }

    #[test]
    fn combo_file_stamp_changes_when_the_file_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("combo.json").to_string_lossy().into_owned();
        assert!(combo_file_stamp(path.clone()).is_err(), "missing files have no stamp");
        fs::write(&path, "{}").unwrap();
        let first = combo_file_stamp(path.clone()).unwrap();
        assert_eq!(combo_file_stamp(path.clone()).unwrap(), first, "unchanged files keep their stamp");
        fs::write(&path, r#"{"version":4}"#).unwrap();
        assert_ne!(combo_file_stamp(path.clone()).unwrap(), first, "a size change always changes the stamp");
        assert!(combo_file_stamp(dir.path().join("x.exe").to_string_lossy().into_owned()).is_err());
    }

    #[test]
    fn save_then_read_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("combo.json").to_string_lossy().into_owned();

        save_file(path.clone(), r#"{"version":3}"#.into()).unwrap();
        assert_eq!(read_file(path).unwrap(), r#"{"version":3}"#);
    }

    #[test]
    fn second_save_keeps_the_previous_contents_as_a_backup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("combo.json").to_string_lossy().into_owned();
        save_file(path.clone(), "first".into()).unwrap();
        save_file(path.clone(), "second".into()).unwrap();
        assert_eq!(read_file(path.clone()).unwrap(), "second");
        assert_eq!(read_backup_file(path).unwrap(), "first");
    }

    #[test]
    fn restore_keeps_the_good_backup_available() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("combo.json").to_string_lossy().into_owned();
        save_file(path.clone(), "good".into()).unwrap();
        save_file(path.clone(), "new".into()).unwrap();
        fs::write(&path, "damaged").unwrap();
        restore_backup_file(path.clone()).unwrap();
        assert_eq!(read_file(path.clone()).unwrap(), "good");
        assert_eq!(read_backup_file(path).unwrap(), "good");
    }

    #[test]
    fn rejects_relative_paths_and_unexpected_extensions() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("game.exe");
        fs::write(&exe, "binary").unwrap();
        let exe = exe.to_string_lossy().into_owned();
        assert!(read_file(exe.clone()).unwrap_err().contains(".json"));
        assert!(save_file(exe.clone(), "{}".into()).is_err());
        assert_eq!(fs::read_to_string(&exe).unwrap(), "binary", "a rejected save must not touch the file");
        assert!(read_jitbit_file(exe).is_err());
        assert!(read_file("combo.json".into()).unwrap_err().contains("absolute"));
        assert!(list_combo_files(".".into()).is_err());
        let upper = dir.path().join("COMBO.JSON").to_string_lossy().into_owned();
        save_file(upper.clone(), "{}".into()).unwrap();
        assert_eq!(read_file(upper).unwrap(), "{}");
        let txt = dir.path().join("macro.txt").to_string_lossy().into_owned();
        fs::write(&txt, "DELAY : 5").unwrap();
        assert_eq!(read_jitbit_file(txt).unwrap(), "DELAY : 5");
    }

    #[test]
    fn oversized_files_are_rejected_before_reading() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("huge.json");
        let file = File::create(&path).unwrap();
        file.set_len(MAX_COMBO_BYTES + 1).unwrap();
        let path = path.to_string_lossy().into_owned();
        assert!(read_file(path.clone()).unwrap_err().contains("too large"));
        let content = "x".repeat(MAX_COMBO_BYTES as usize + 1);
        let other = dir.path().join("other.json").to_string_lossy().into_owned();
        assert!(save_file(other, content).is_err());
    }

    #[test]
    fn read_missing_file_errors() {
        let err = read_file("Z:\\definitely\\not\\here.json".into()).unwrap_err();
        assert!(!err.is_empty());
    }

    #[test]
    fn read_jitbit_file_decodes_utf8_and_utf16_with_bom() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("combo.mcr").to_string_lossy().into_owned();

        std::fs::write(&path, "Keyboard : D1 : KeyDown\n").unwrap();
        assert_eq!(
            read_jitbit_file(path.clone()).unwrap(),
            "Keyboard : D1 : KeyDown\n"
        );

        // UTF-8 with BOM
        std::fs::write(&path, "\u{FEFF}Keyboard : D1 : KeyDown\n").unwrap();
        assert_eq!(
            read_jitbit_file(path.clone()).unwrap(),
            "Keyboard : D1 : KeyDown\n"
        );

        // UTF-16 LE with BOM
        let mut bytes = vec![0xFF, 0xFE];
        for unit in "DELAY : 50\n".encode_utf16() {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        std::fs::write(&path, &bytes).unwrap();
        assert_eq!(read_jitbit_file(path).unwrap(), "DELAY : 50\n");
    }

    #[test]
    fn read_jitbit_file_rejects_invalid_encodings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("binary.mcr").to_string_lossy().into_owned();
        // Invalid UTF-8 and no UTF-16 BOM.
        std::fs::write(&path, [0xFF, 0x00, 0xFE, 0x41]).unwrap();
        assert!(read_jitbit_file(path).is_err());
    }

    #[test]
    fn list_returns_only_json_sorted_case_insensitively() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["comboB.json", "comboA.json", "notes.txt", "sub/comboC.json"] {
            let path = dir.path().join(name);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).unwrap();
            }
            fs::write(path, "{}").unwrap();
        }

        let entries = list_combo_files(dir.path().to_string_lossy().into_owned()).unwrap();
        let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["comboA.json", "comboB.json"]);
    }

    #[test]
    fn list_missing_directory_errors() {
        assert!(list_combo_files("Z:\\not\\a\\dir".into()).is_err());
    }

    #[test]
    fn list_empty_directory_returns_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let entries = list_combo_files(dir.path().to_string_lossy().into_owned()).unwrap();
        assert!(entries.is_empty());
    }

    #[test]
    fn read_jitbit_file_missing_file_errors() {
        let err = read_jitbit_file("Z:\\definitely\\not\\here.mcr".into()).unwrap_err();
        assert!(!err.is_empty());
    }

    #[test]
    fn read_jitbit_file_decodes_utf16_be_bom() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("combo.mcr").to_string_lossy().into_owned();

        let mut bytes = vec![0xFE, 0xFF];
        for unit in "DELAY : 50\n".encode_utf16() {
            bytes.extend_from_slice(&unit.to_be_bytes());
        }
        std::fs::write(&path, &bytes).unwrap();
        assert_eq!(read_jitbit_file(path).unwrap(), "DELAY : 50\n");
    }

    #[test]
    fn save_file_to_nonexistent_parent_errors() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir
            .path()
            .join("no-such-subdir")
            .join("combo.json")
            .to_string_lossy()
            .into_owned();
        assert!(save_file(path, "{}".into()).is_err());
    }

    #[test]
    fn read_and_save_on_directory_paths_error() {
        let dir = tempfile::tempdir().unwrap();
        let dir_path = dir.path().to_string_lossy().into_owned();

        assert!(
            read_file(dir_path.clone()).is_err(),
            "reading a directory must fail"
        );
        assert!(
            save_file(dir_path, "{}".into()).is_err(),
            "writing over a directory must fail"
        );
    }

    #[test]
    fn list_combo_files_on_a_file_path_errors() {
        let dir = tempfile::tempdir().unwrap();
        let file_path = dir.path().join("combo.json").to_string_lossy().into_owned();
        std::fs::write(&file_path, "{}").unwrap();

        assert!(list_combo_files(file_path).is_err());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn list_combo_files_skips_non_utf8_filenames() {
        use std::os::windows::ffi::OsStringExt;

        let dir = tempfile::tempdir().unwrap();
        // A lone UTF-16 surrogate makes the name non-UTF-8; it must be skipped
        // without panicking.
        let weird: std::ffi::OsString = std::ffi::OsString::from_wide(&[
            0x0063, 0x006F, 0x006D, 0x0062, 0x006F, 0xD800, 0x002E, 0x006A, 0x0073, 0x006F, 0x006E,
        ]); // "combo\u{D800}.json"
        std::fs::write(dir.path().join(weird), "{}").unwrap();
        std::fs::write(dir.path().join("good.json"), "{}").unwrap();

        let entries = list_combo_files(dir.path().to_string_lossy().into_owned()).unwrap();
        let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["good.json"]);
    }
}
