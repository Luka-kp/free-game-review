package com.lukakp.freegamereview

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

// Android helpers for the Rust side (src-tauri/src/mobile.rs).
@TauriPlugin
class FgrPlugin(private val activity: Activity) : Plugin(activity) {
  private var pendingApk: String? = null

  /** Where Android unpacked the app's native libraries, including libstockfish.so. */
  @Command
  fun nativeLibDir(invoke: Invoke) {
    invoke.resolve(JSObject().put("path", activity.applicationInfo.nativeLibraryDir))
  }

  /** Open the system installer for a downloaded update. The first time, Android
   *  asks the user to allow this app to install updates. */
  @Command
  fun installApk(invoke: Invoke) {
    val path = invoke.getArgs().getString("path")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
      pendingApk = path
      val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
      startActivityForResult(invoke, intent, "installPermissionResult")
      return
    }
    launchInstaller(invoke, path)
  }

  @ActivityCallback
  fun installPermissionResult(invoke: Invoke, result: ActivityResult) {
    val path = pendingApk
    pendingApk = null
    if (path == null || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls())) {
      invoke.reject("Allow Free Game Review to install updates, then tap Update again.")
      return
    }
    launchInstaller(invoke, path)
  }

  private fun launchInstaller(invoke: Invoke, path: String) {
    try {
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", File(path))
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      activity.startActivity(intent)
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject("Couldn't open the installer: ${e.message}")
    }
  }
}
