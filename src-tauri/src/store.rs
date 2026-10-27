// What the app remembers between runs, kept in the app's data folder (which
// survives updates): small settings in settings.json, and analysed games in
// cache/ so reopening a review is instant.

use serde_json::{Map, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::State;

const MAX_CACHED: usize = 200;

pub struct Store {
    dir: PathBuf,
    settings: Mutex<Map<String, Value>>,
}

impl Store {
    pub fn open(dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(dir.join("cache"));
        let settings = fs::read_to_string(dir.join("settings.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Store { dir, settings: Mutex::new(settings) }
    }

    fn cache_file(&self, key: &str) -> PathBuf {
        let name: String = key
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' })
            .collect();
        self.dir.join("cache").join(format!("{name}.json"))
    }
}

/// Write via a temp file so a crash mid-write never leaves a broken file.
fn write_atomic(path: &Path, contents: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, contents)?;
    fs::rename(tmp, path)
}

fn prune(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut files: Vec<_> = entries
        .flatten()
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    if files.len() <= MAX_CACHED {
        return;
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, path) in files.into_iter().skip(MAX_CACHED) {
        let _ = fs::remove_file(path);
    }
}

#[tauri::command]
pub fn store_load(state: State<'_, Store>) -> Map<String, Value> {
    state.settings.lock().unwrap().clone()
}

/// Set a setting; `null` removes it.
#[tauri::command]
pub fn store_set(state: State<'_, Store>, key: String, value: Value) -> Result<(), String> {
    let mut settings = state.settings.lock().unwrap();
    if value.is_null() {
        settings.remove(&key);
    } else {
        settings.insert(key, value);
    }
    let json = serde_json::to_string_pretty(&*settings).map_err(|e| e.to_string())?;
    write_atomic(&state.dir.join("settings.json"), &json).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn cache_get(state: State<'_, Store>, key: String) -> Option<Value> {
    let text = fs::read_to_string(state.cache_file(&key)).ok()?;
    serde_json::from_str(&text).ok()
}

#[tauri::command]
pub fn cache_set(state: State<'_, Store>, key: String, value: Value) -> Result<(), String> {
    let path = state.cache_file(&key);
    write_atomic(&path, &value.to_string()).map_err(|e| e.to_string())?;
    prune(&state.dir.join("cache"));
    Ok(())
}
