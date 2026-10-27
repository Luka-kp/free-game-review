// Android-only helpers written in Kotlin (gen/android/app/src/main/java/com/
// lukakp/freegamereview/FgrPlugin.kt): where the bundled engine lives, and
// handing a downloaded update to the system installer.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Wry};

struct Native(PluginHandle<Wry>);

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("fgr")
        .setup(|app, api| {
            let handle = api.register_android_plugin("com.lukakp.freegamereview", "FgrPlugin")?;
            app.manage(Native(handle));
            Ok(())
        })
        .build()
}

#[derive(Deserialize)]
struct PathResponse {
    path: String,
}

/// The folder Android unpacked the app's native libraries into. It's the one
/// place an app may run a bundled program from (Stockfish ships as libstockfish.so).
pub fn native_lib_dir(app: &AppHandle) -> Option<PathBuf> {
    let native = app.try_state::<Native>()?;
    let res: PathResponse = native.0.run_mobile_plugin("nativeLibDir", ()).ok()?;
    Some(PathBuf::from(res.path))
}

#[derive(Serialize)]
struct InstallArgs {
    path: String,
}

/// Open the system installer for a downloaded APK (asking once for permission
/// to install updates, if needed).
pub fn install_apk(app: &AppHandle, path: &Path) -> Result<(), String> {
    let native = app.try_state::<Native>().ok_or("installer unavailable")?;
    native
        .0
        .run_mobile_plugin::<()>("installApk", InstallArgs { path: path.to_string_lossy().into_owned() })
        .map_err(|e| e.to_string())
}
