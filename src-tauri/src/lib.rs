mod engine;
mod net;
mod store;
mod update;
#[cfg(target_os = "android")]
mod mobile;

use tauri::Manager;

/// A game link the app was opened with (from the browser button), waiting for
/// the UI to ask for it. Later links arrive as an `open-url` event.
#[derive(Default)]
struct LaunchUrl(std::sync::Mutex<Option<String>>);

#[tauri::command]
fn take_launch_url(state: tauri::State<'_, LaunchUrl>) -> Option<String> {
    state.0.lock().unwrap().take()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = rustls::crypto::ring::default_provider().install_default();

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();

    // Opening a second copy (e.g. from the browser button) focuses this one
    // instead. Not in dev builds, which would otherwise hand over to an
    // installed copy that's already open.
    #[cfg(all(desktop, not(debug_assertions)))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }));
    }
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_deep_link::init())
            .plugin(tauri_plugin_updater::Builder::new().build());
    }
    #[cfg(target_os = "android")]
    {
        builder = builder.plugin(mobile::init());
    }

    builder
        .manage(engine::Engines::default())
        .manage(update::Pending::default())
        .manage(LaunchUrl::default())
        .setup(|app| {
            #[cfg(debug_assertions)]
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_title("Free Game Review (test version)");
            }
            let data = app.path().app_data_dir()?;
            app.manage(store::Store::open(data));
            app.manage(net::Http::new(&app.package_info().version.to_string()));

            #[cfg(desktop)]
            {
                use tauri::Emitter;
                use tauri_plugin_deep_link::DeepLinkExt;
                // The installer registers freegamereview:// links; dev builds do it at runtime.
                #[cfg(debug_assertions)]
                let _ = app.deep_link().register_all();
                let first = app.deep_link().get_current().ok().flatten().and_then(|urls| urls.first().cloned());
                *app.state::<LaunchUrl>().0.lock().unwrap() = first.map(|u| u.to_string());
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        let _ = handle.emit("open-url", url.to_string());
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            take_launch_url,
            engine::engine_info,
            engine::engine_batch,
            engine::engine_batch_cancel,
            engine::engine_live,
            engine::engine_live_stop,
            store::store_load,
            store::store_set,
            store::cache_get,
            store::cache_set,
            net::chesscom_get,
            update::update_supported,
            update::update_check,
            update::update_install,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Free Game Review");
}
