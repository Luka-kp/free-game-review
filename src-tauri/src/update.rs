// Private auto-updates. New versions are published to a private GitHub repo
// (see scripts/release.mjs): its latest.json says which version is newest and
// where the Windows installer and Android APK are. The app reads it with a
// read-only key that can only see that one repo.
//
// Windows: Tauri's updater downloads the signed installer, installs it and
// restarts. Android: the APK is downloaded and checked here, then handed to
// the system installer (Android always asks the user to confirm).

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

pub const REPO: &str = "Luka-kp/free-game-review-updates";
const TOKEN: Option<&str> = option_env!("FGR_UPDATE_TOKEN");

fn manifest_url() -> String {
    // FGR_UPDATE_URL points a test build at a local stand-in server instead.
    match option_env!("FGR_UPDATE_URL") {
        Some(url) => url.to_string(),
        None => format!("https://raw.githubusercontent.com/{REPO}/main/latest.json"),
    }
}

#[derive(Serialize, Clone)]
pub struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Default)]
pub struct Pending(std::sync::Mutex<Option<PendingUpdate>>);

#[cfg(desktop)]
type PendingUpdate = tauri_plugin_updater::Update;
#[cfg(mobile)]
type PendingUpdate = android::ApkUpdate;

/// Whether this build can update itself (release builds made with the key).
#[tauri::command]
pub fn update_supported() -> bool {
    TOKEN.is_some()
}

#[tauri::command]
pub async fn update_check(app: AppHandle, pending: State<'_, Pending>) -> Result<Option<UpdateInfo>, String> {
    let Some(token) = TOKEN else { return Ok(None) };
    let found = check(&app, token).await.map_err(|e| {
        log::warn!("update check failed: {e}");
        "Couldn't check for updates. Check your internet connection.".to_string()
    })?;
    let info = found.as_ref().map(|(info, _)| info.clone());
    *pending.0.lock().unwrap() = found.map(|(_, update)| update);
    Ok(info)
}

/// Download and install the update found by `update_check`.
#[tauri::command]
pub async fn update_install(
    app: AppHandle,
    pending: State<'_, Pending>,
    on_progress: Channel<Progress>,
) -> Result<(), String> {
    let update = pending.0.lock().unwrap().take().ok_or("No update to install.")?;
    install(&app, update, on_progress).await.map_err(|e| {
        log::error!("update failed: {e}");
        format!("The update didn't install: {e}")
    })
}

// --- Windows / desktop -------------------------------------------------------

#[cfg(desktop)]
async fn check(app: &AppHandle, token: &str) -> Result<Option<(UpdateInfo, PendingUpdate)>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let updater = app
        .updater_builder()
        .endpoints(vec![manifest_url().parse().map_err(|e| format!("{e}"))?])
        .and_then(|b| b.header("Authorization", format!("token {token}")))
        .and_then(|b| b.timeout(std::time::Duration::from_secs(300)).build())
        .map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|u| (UpdateInfo { version: u.version.clone(), notes: u.body.clone() }, u)))
}

#[cfg(desktop)]
async fn install(app: &AppHandle, update: PendingUpdate, on_progress: Channel<Progress>) -> Result<(), String> {
    let mut downloaded = 0u64;
    let mut last = std::time::Instant::now();
    update
        .download_and_install(
            |chunk, total| {
                downloaded += chunk as u64;
                if last.elapsed().as_millis() >= 100 {
                    last = std::time::Instant::now();
                    let _ = on_progress.send(Progress { downloaded, total });
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    // On Windows the installer has already closed the app by now; elsewhere, restart into it.
    app.restart();
}

// --- Android -----------------------------------------------------------------

#[cfg(mobile)]
async fn check(app: &AppHandle, token: &str) -> Result<Option<(UpdateInfo, PendingUpdate)>, String> {
    android::check(app, token).await
}

#[cfg(mobile)]
async fn install(app: &AppHandle, update: PendingUpdate, on_progress: Channel<Progress>) -> Result<(), String> {
    android::install(app, update, on_progress).await
}

#[cfg(mobile)]
mod android {
    use super::*;
    use crate::net::Http;
    use futures_util::StreamExt;
    use serde::Deserialize;
    use sha2::{Digest, Sha256};
    use tauri::Manager;
    use tokio::io::AsyncWriteExt;

    #[derive(Deserialize)]
    struct Manifest {
        version: String,
        notes: Option<String>,
        platforms: std::collections::HashMap<String, Platform>,
    }

    #[derive(Deserialize)]
    struct Platform {
        url: String,
        sha256: Option<String>,
    }

    pub struct ApkUpdate {
        url: String,
        sha256: String,
    }

    fn get(app: &AppHandle, url: &str, token: &str) -> reqwest::RequestBuilder {
        app.state::<Http>()
            .client
            .get(url)
            .header("Authorization", format!("token {token}"))
    }

    pub async fn check(app: &AppHandle, token: &str) -> Result<Option<(UpdateInfo, ApkUpdate)>, String> {
        let res = get(app, &manifest_url(), token)
            .timeout(std::time::Duration::from_secs(30))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("update manifest: HTTP {}", res.status()));
        }
        let text = res.text().await.map_err(|e| e.to_string())?;
        let manifest: Manifest = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let current = app.package_info().version.clone();
        let latest = semver::Version::parse(&manifest.version).map_err(|e| e.to_string())?;
        let Some(apk) = manifest.platforms.get("android") else { return Ok(None) };
        if latest <= current {
            return Ok(None);
        }
        let update = ApkUpdate { url: apk.url.clone(), sha256: apk.sha256.clone().unwrap_or_default() };
        Ok(Some((UpdateInfo { version: manifest.version, notes: manifest.notes }, update)))
    }

    fn sha256_hex(bytes: &[u8]) -> String {
        Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
    }

    pub async fn install(app: &AppHandle, update: ApkUpdate, on_progress: Channel<Progress>) -> Result<(), String> {
        let token = TOKEN.ok_or("updates are off")?;
        let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("updates");
        tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
        let path = dir.join("update.apk");

        // Already downloaded (e.g. the installer was closed without installing)?
        if !update.sha256.is_empty() {
            if let Ok(bytes) = tokio::fs::read(&path).await {
                if sha256_hex(&bytes).eq_ignore_ascii_case(&update.sha256) {
                    return crate::mobile::install_apk(app, &path);
                }
            }
        }

        let res = get(app, &update.url, token)
            .header("Accept", "application/octet-stream")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("download failed: HTTP {}", res.status()));
        }
        let total = res.content_length();
        let mut file = tokio::fs::File::create(&path).await.map_err(|e| e.to_string())?;
        let mut hasher = Sha256::new();
        let mut downloaded = 0u64;
        let mut last = std::time::Instant::now();
        let mut stream = res.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| format!("download interrupted: {e}"))?;
            hasher.update(&chunk);
            file.write_all(&chunk).await.map_err(|e| e.to_string())?;
            downloaded += chunk.len() as u64;
            if last.elapsed().as_millis() >= 100 {
                last = std::time::Instant::now();
                let _ = on_progress.send(Progress { downloaded, total });
            }
        }
        file.flush().await.map_err(|e| e.to_string())?;
        drop(file);
        let _ = on_progress.send(Progress { downloaded, total });

        let digest: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if !update.sha256.is_empty() && !digest.eq_ignore_ascii_case(&update.sha256) {
            let _ = tokio::fs::remove_file(&path).await;
            return Err("the download was damaged. Try again.".into());
        }
        crate::mobile::install_apk(app, &path)
    }
}
