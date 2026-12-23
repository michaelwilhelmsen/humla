//! Humla's one sound, a quiet one. macOS lists the files of an app only once
//! per login, and so misses a sound that came with an update; in the user's
//! own folder it finds a new one at once.

use std::path::Path;

/// System Settings lists it by this name among the alert sounds.
const NAME: &str = "Humla.aiff";

/// Puts the sound where macOS looks, and names it. None if that fails, since
/// macOS plays its own, louder one for a name it doesn't find.
pub(super) fn ready() -> Option<&'static str> {
    let folder = dirs::home_dir()?.join("Library/Sounds");
    put(&folder).inspect_err(|e| eprintln!("[notifications] no sound: {e}")).ok()?;
    Some(NAME)
}

fn put(folder: &Path) -> std::io::Result<()> {
    let file = folder.join(NAME);
    if file.exists() {
        return Ok(());
    }
    std::fs::create_dir_all(folder)?;
    std::fs::write(&file, include_bytes!("../../resources/humla-chime.aiff")).inspect_err(|_| {
        // One cut short would never be written again.
        let _ = std::fs::remove_file(&file);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sound_is_put_in_a_folder_that_need_not_be_there() {
        let home = tempfile::tempdir().unwrap();
        let folder = home.path().join("Library/Sounds");
        put(&folder).unwrap();
        let sound = std::fs::read(folder.join(NAME)).unwrap();
        assert_eq!((&sound[..4], &sound[8..12]), (&b"FORM"[..], &b"AIFF"[..]));
    }

    #[test]
    fn a_file_of_the_users_is_never_written_over() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join(NAME), "their own").unwrap();
        put(folder.path()).unwrap();
        assert_eq!(std::fs::read(folder.path().join(NAME)).unwrap(), b"their own");
    }

    #[test]
    fn a_folder_that_cant_be_made_is_an_error() {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(home.path().join("Library"), "").unwrap();
        assert!(put(&home.path().join("Library/Sounds")).is_err());
    }
}
