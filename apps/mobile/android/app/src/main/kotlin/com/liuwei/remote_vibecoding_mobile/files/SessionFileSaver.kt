package com.liuwei.remote_vibecoding_mobile.files

import android.app.Activity
import android.content.Intent
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.net.URLConnection
import java.util.concurrent.Executors

class SessionFileSaver(private val activity: Activity) {
    private val requestCode = 42132
    private val executor = Executors.newSingleThreadExecutor()
    private var pendingResult: MethodChannel.Result? = null
    private var sourceFile: File? = null

    fun save(call: MethodCall, result: MethodChannel.Result) {
        if (pendingResult != null) {
            result.error("save_busy", "请先完成当前文件保存。", null)
            return
        }
        val file = try { File(call.argument<String>("path") ?: "").canonicalFile } catch (_: Exception) { null }
        // Flutter 的 Directory.systemTemp 在 Android 上可使用 code_cache，属于应用私有临时目录。
        val roots = listOfNotNull(activity.cacheDir, activity.codeCacheDir, activity.externalCacheDir, activity.filesDir)
        if (file == null || !file.isFile || roots.none { file.path.startsWith(it.canonicalPath + File.separator) }) {
            result.error("invalid_path", "下载文件不可用。", null)
            return
        }
        val name = (call.argument<String>("fileName") ?: file.name)
            .replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").ifBlank { "download" }
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = URLConnection.guessContentTypeFromName(name) ?: "application/octet-stream"
            putExtra(Intent.EXTRA_TITLE, name)
        }
        pendingResult = result
        sourceFile = file
        try {
            activity.startActivityForResult(intent, requestCode)
        } catch (error: Exception) {
            finish(error = error)
        }
    }

    fun onActivityResult(code: Int, resultCode: Int, data: Intent?) {
        if (code != requestCode || pendingResult == null) return
        val target = data?.data
        val source = sourceFile
        if (resultCode != Activity.RESULT_OK || target == null || source == null) {
            finish(saved = false)
            return
        }
        // 系统目录可能是云盘；在独立线程按 64KiB 复制，避免主线程卡顿和大文件字节数组。
        executor.execute {
            try {
                activity.contentResolver.openOutputStream(target, "wt").use { output ->
                    requireNotNull(output) { "无法打开保存位置。" }
                    source.inputStream().use { input -> input.copyTo(output, 64 * 1024) }
                }
                activity.runOnUiThread { finish(saved = true) }
            } catch (error: Exception) {
                // 复制失败时尽量删除系统创建的残缺文档，不留下看似成功的文件。
                try { android.provider.DocumentsContract.deleteDocument(activity.contentResolver, target) } catch (_: Exception) {}
                activity.runOnUiThread { finish(error = error) }
            }
        }
    }

    private fun finish(saved: Boolean = false, error: Exception? = null) {
        val result = pendingResult ?: return
        pendingResult = null
        sourceFile = null
        if (error == null) result.success(saved)
        else result.error("save_failed", error.message ?: "保存文件失败。", null)
    }

    fun dispose() {
        finish(saved = false)
        executor.shutdown()
    }
}
