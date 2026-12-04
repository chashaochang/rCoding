package com.liuwei.remote_vibecoding_mobile

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import com.liuwei.remote_vibecoding_mobile.background.BackgroundGuardService
import com.liuwei.remote_vibecoding_mobile.gallery.ImageGallerySaver
import com.liuwei.remote_vibecoding_mobile.files.SessionFileSaver
import com.liuwei.remote_vibecoding_mobile.notifications.XiaomiFocusNotifier
import com.liuwei.remote_vibecoding_mobile.overlay.SessionOverlayActivityBridge
import com.liuwei.remote_vibecoding_mobile.widget.RcodexWidgetProvider
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File

class MainActivity : FlutterActivity() {
    private val soundChannelName = "rcoding/sound_cue"
    private val widgetChannelName = "rcoding/widget"
    private val backgroundGuardChannelName = "rcoding/background_guard"
    private val appUpdateChannelName = "rcoding/app_update"
    private val imageGalleryChannelName = "rcoding/image_gallery"
    private val notificationChannelId = "rcodex_status_alerts"
    private val silentNotificationChannelId = "rcodex_status_cards"
    private val notificationPermissionRequestCode = 42130
    private var pendingPermissionResult: MethodChannel.Result? = null
    private var imageGallerySaver: ImageGallerySaver? = null
    private var sessionFileSaver: SessionFileSaver? = null
    private lateinit var sessionOverlayBridge: SessionOverlayActivityBridge

    override fun onCreate(savedInstanceState: Bundle?) {
        // FlutterActivity 会在 super.onCreate() 内同步回调 configureFlutterEngine。
        sessionOverlayBridge = SessionOverlayActivityBridge(this)
        super.onCreate(savedInstanceState)
        enableTransparentSystemBars()
        sessionOverlayBridge.captureOpenRequest(intent, notifyFlutter = false)
    }

    private fun enableTransparentSystemBars() {
        // 开启窗口级 Edge-to-Edge 并关闭系统强制导航条遮罩，保证底部手势横条透明融合。
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            @Suppress("DEPRECATION")
            window.navigationBarDividerColor = Color.TRANSPARENT
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isStatusBarContrastEnforced = false
            window.isNavigationBarContrastEnforced = false
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        sessionOverlayBridge.captureOpenRequest(intent, notifyFlutter = true)
    }

    override fun onResume() {
        super.onResume()
        sessionOverlayBridge.reconcilePermissionOnResume()
    }

    override fun onStart() {
        super.onStart()
        BackgroundGuardService.setAppInForeground(applicationContext, true)
    }

    override fun onStop() {
        BackgroundGuardService.setAppInForeground(applicationContext, false)
        super.onStop()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        ensureNotificationChannel()
        imageGallerySaver = ImageGallerySaver(this)
        sessionFileSaver = SessionFileSaver(this)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "rcoding/session_file").setMethodCallHandler { call, result ->
            when (call.method) {
                "saveFile" -> sessionFileSaver?.save(call, result)
                    ?: result.error("save_failed", "保存文件失败。", null)
                else -> result.notImplemented()
            }
        }

        // 统一由原生侧处理系统通知音和通知权限，避免 Flutter SystemSound 受 ROM 和媒体音量影响。
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, soundChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "playCue" -> {
                    val cueType = call.argument<String>("type") ?: "approvalRequested"
                    playCue(cueType)
                    result.success(true)
                }
                "showCueNotification" -> {
                    val cueType = call.argument<String>("type") ?: "approvalRequested"
                    val title = call.argument<String>("title") ?: defaultNotificationTitle(cueType)
                    val body = call.argument<String>("body") ?: defaultNotificationBody(cueType)
                    val allowIsland = call.argument<Boolean>("island") == true
                    val islandType = call.argument<String>("islandType") ?: cueType
                    val notificationKey = call.argument<String>("notificationKey")
                    val shown = showCueNotification(cueType, title, body, allowIsland, islandType, notificationKey)
                    result.success(shown)
                }
                "cancelCueNotification" -> {
                    val cueType = call.argument<String>("type") ?: "approvalRequested"
                    val notificationKey = call.argument<String>("notificationKey")
                    cancelCueNotification(cueType, notificationKey)
                    result.success(true)
                }
                "ensureNotificationPermission" -> requestNotificationPermission(result)
                "getNotificationPermissionStatus" -> result.success(notificationPermissionStatus())
                "getXiaomiFocusDiagnostics" -> result.success(XiaomiFocusNotifier.diagnostics(this))
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, widgetChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "refreshWidgets" -> {
                    RcodexWidgetProvider.requestRefresh(applicationContext)
                    result.success(true)
                }
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, backgroundGuardChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "getStatus" -> result.success(BackgroundGuardService.status(applicationContext))
                "start" -> {
                    BackgroundGuardService.start(applicationContext)
                    result.success(BackgroundGuardService.status(applicationContext))
                }
                "stop" -> {
                    BackgroundGuardService.stop(applicationContext)
                    result.success(BackgroundGuardService.status(applicationContext))
                }
                else -> result.notImplemented()
            }
        }

        sessionOverlayBridge.configure(flutterEngine)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, appUpdateChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "getApkCacheDirectory" -> result.success(apkCacheDirectory().absolutePath)
                "canRequestPackageInstalls" -> result.success(canRequestPackageInstalls())
                "openInstallPermissionSettings" -> {
                    openInstallPermissionSettings()
                    result.success(true)
                }
                "installApk" -> {
                    val path = call.argument<String>("path")
                    installApk(path, result)
                }
                else -> result.notImplemented()
            }
        }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, imageGalleryChannelName).setMethodCallHandler { call, result ->
            when (call.method) {
                "getSaveCacheDirectory" -> imageGallerySaver?.getSaveCacheDirectory(result)
                    ?: result.error("cache_directory_unavailable", "Image gallery saver is unavailable.", null)
                "saveImage" -> imageGallerySaver?.save(call, result)
                    ?: result.error("save_failed", "Image gallery saver is unavailable.", null)
                else -> result.notImplemented()
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        sessionFileSaver?.onActivityResult(requestCode, resultCode, data)
    }

    override fun onDestroy() {
        sessionFileSaver?.dispose()
        super.onDestroy()
    }

    private fun apkCacheDirectory(): File {
        val directory = File(cacheDir, "updates")
        if (!directory.exists()) {
            directory.mkdirs()
        }
        return directory
    }

    private fun canRequestPackageInstalls(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            packageManager.canRequestPackageInstalls()
    }

    private fun openInstallPermissionSettings() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
            data = Uri.parse("package:$packageName")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        startActivity(intent)
    }

    private fun installApk(path: String?, result: MethodChannel.Result) {
        if (!canRequestPackageInstalls()) {
            result.error(
                "install_permission_required",
                "Install permission is required.",
                null,
            )
            return
        }

        if (path.isNullOrBlank()) {
            result.error("apk_path_missing", "APK path is missing.", null)
            return
        }

        val apkFile = File(path)
        if (!apkFile.exists() || !apkFile.isFile) {
            result.error("apk_not_found", "APK file was not found.", null)
            return
        }

        val shareable = try {
            isShareableAppFile(apkFile)
        } catch (error: Exception) {
            false
        }
        if (!shareable) {
            result.error("apk_path_forbidden", "APK file is outside app storage.", null)
            return
        }

        try {
            val apkUri = FileProvider.getUriForFile(
                this,
                "$packageName.fileprovider",
                apkFile,
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
            result.success(true)
        } catch (error: ActivityNotFoundException) {
            result.error("installer_not_found", "No installer can open this APK.", null)
        } catch (error: Exception) {
            result.error("install_failed", error.message ?: "Failed to open installer.", null)
        }
    }

    private fun isShareableAppFile(file: File): Boolean {
        val canonicalFile = file.canonicalFile
        val allowedRoots = listOfNotNull(cacheDir, externalCacheDir, filesDir).map { it.canonicalFile }
        return allowedRoots.any { root ->
            canonicalFile.path == root.path || canonicalFile.path.startsWith(root.path + File.separator)
        }
    }

    private fun playCue(cueType: String) {
        val ringtone = RingtoneManager.getRingtone(applicationContext, defaultNotificationSoundUri())
        if (ringtone != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                ringtone.audioAttributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            }
            ringtone.play()
        }
        vibrateForCue(cueType)
    }

    private fun vibrateForCue(cueType: String) {
        val vibrator = defaultVibrator() ?: return
        if (!vibrator.hasVibrator()) return

        val pattern = vibrationPattern(cueType)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
            return
        }

        @Suppress("DEPRECATION")
        vibrator.vibrate(pattern, -1)
    }

    private fun vibrationPattern(cueType: String): LongArray {
        return when (cueType) {
            "sessionCompleted" -> longArrayOf(0, 120)
            "sessionFailed" -> longArrayOf(0, 140, 90, 180)
            else -> longArrayOf(0, 110, 70, 130)
        }
    }

    private fun defaultVibrator(): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    private fun showCueNotification(
        cueType: String,
        title: String,
        body: String,
        allowIsland: Boolean,
        islandType: String,
        notificationKey: String?,
    ): Boolean {
        ensureNotificationChannel()
        // 试听能响说明系统 Ringtone 通道可靠；事件提醒也先主动播放一次，
        // 不再完全依赖通知渠道声音，避免国产 ROM、同 ID 通知覆盖或渠道静音导致完成事件无声。
        playCue(cueType)
        if (!hasNotificationPermission()) {
            return false
        }

        val intent = openAppIntent(this)
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or immutablePendingIntentFlag(),
        )

        val notificationId = notificationId(cueType, notificationKey)
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ensureSilentNotificationChannel()
            Notification.Builder(this, silentNotificationChannelId)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
                .setPriority(Notification.PRIORITY_HIGH)
        }
            .setSmallIcon(R.drawable.ic_stat_rcoding)
            .setColor(Color.rgb(37, 99, 235))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(pendingIntent)
            .setAutoCancel(true)
            .setShowWhen(true)

        @Suppress("DEPRECATION")
        builder.setSound(null)

        val notification = builder.build().let {
            if (allowIsland) {
                XiaomiFocusNotifier.decorate(
                    this,
                    it,
                    islandType,
                    title,
                    body,
                    notificationKey,
                )
            } else {
                it
            }
        }
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(notificationId, notification)
        if (cueType == "approvalRequested" && !notificationKey.isNullOrBlank()) {
            registerPendingNotificationId(notificationId)
        }
        return true
    }

    private fun cancelCueNotification(cueType: String, notificationKey: String?) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val notificationId = notificationId(cueType, notificationKey)
        manager.cancel(notificationId)
        unregisterPendingNotificationId(notificationId)
        if (cueType == "approvalRequested" && !notificationKey.isNullOrBlank()) {
            // 兼容升级前使用的固定待授权通知 ID，首次对账即可清掉历史残留。
            manager.cancel(LEGACY_PENDING_NOTIFICATION_ID)
        }
    }

    private fun notificationId(cueType: String, notificationKey: String?): Int {
        return when (cueType) {
            "sessionCompleted" -> 42132
            "sessionFailed" -> 42133
            else -> notificationKey?.let {
                PENDING_NOTIFICATION_ID_BASE + (it.hashCode() and 0x3FFF)
            } ?: LEGACY_PENDING_NOTIFICATION_ID
        }
    }

    private fun registerPendingNotificationId(notificationId: Int) {
        val preferences = getSharedPreferences(PENDING_NOTIFICATION_PREFS, Context.MODE_PRIVATE)
        val ids = preferences.getStringSet(PENDING_NOTIFICATION_IDS_KEY, emptySet())
            .orEmpty()
            .toMutableSet()
        ids.add(notificationId.toString())
        preferences.edit().putStringSet(PENDING_NOTIFICATION_IDS_KEY, ids).apply()
    }

    private fun unregisterPendingNotificationId(notificationId: Int) {
        val preferences = getSharedPreferences(PENDING_NOTIFICATION_PREFS, Context.MODE_PRIVATE)
        val ids = preferences.getStringSet(PENDING_NOTIFICATION_IDS_KEY, emptySet())
            .orEmpty()
            .toMutableSet()
        if (!ids.remove(notificationId.toString())) {
            return
        }
        preferences.edit().putStringSet(PENDING_NOTIFICATION_IDS_KEY, ids).apply()
    }

    private fun requestNotificationPermission(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || hasNotificationPermission()) {
            result.success(notificationPermissionStatus())
            return
        }

        pendingPermissionResult?.success(notificationPermissionStatus())
        pendingPermissionResult = result
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), notificationPermissionRequestCode)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (imageGallerySaver?.onRequestPermissionsResult(requestCode, grantResults) == true) {
            return
        }
        if (requestCode == notificationPermissionRequestCode) {
            pendingPermissionResult?.success(notificationPermissionStatus())
            pendingPermissionResult = null
        }
    }

    private fun notificationPermissionStatus(): Map<String, Any> {
        return mapOf(
            "required" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU),
            "granted" to hasNotificationPermission(),
        )
    }

    private fun hasNotificationPermission(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(notificationChannelId) != null) return

        val channel = NotificationChannel(
            notificationChannelId,
            "rCoding 状态提醒",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "授权申请、任务完成和失败时使用系统通知音提醒"
            setSound(
                defaultNotificationSoundUri(),
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            enableVibration(true)
        }
        manager.createNotificationChannel(channel)
    }

    private fun ensureSilentNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(silentNotificationChannelId) != null) return

        val channel = NotificationChannel(
            silentNotificationChannelId,
            "rCoding 状态卡片",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "展示授权申请、任务完成和失败状态；声音由系统通知音主动播放"
            setSound(null, null)
            enableVibration(false)
        }
        manager.createNotificationChannel(channel)
    }

    private fun defaultNotificationSoundUri() =
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

    private fun immutablePendingIntentFlag(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    }

    private fun defaultNotificationTitle(cueType: String): String {
        return when (cueType) {
            "sessionCompleted" -> "rCoding 已完成"
            "sessionFailed" -> "rCoding 执行失败"
            else -> "rCoding 需要授权"
        }
    }

    private fun defaultNotificationBody(cueType: String): String {
        return when (cueType) {
            "sessionCompleted" -> "当前会话已经处理完成"
            "sessionFailed" -> "当前会话执行失败，请打开 App 查看"
            else -> "有新的授权请求等待处理"
        }
    }

    companion object {
        private const val LEGACY_PENDING_NOTIFICATION_ID = 42131
        private const val PENDING_NOTIFICATION_ID_BASE = 44000
        private const val PENDING_NOTIFICATION_PREFS = "rcodex_pending_notifications"
        private const val PENDING_NOTIFICATION_IDS_KEY = "notification_ids"
        const val EXTRA_OPEN_NAMESPACE_ID = "rcodex.open_namespace_id"
        const val EXTRA_OPEN_SESSION_ID = "rcodex.open_session_id"
        const val EXTRA_OPEN_RESULT_MARKER = "rcodex.open_result_marker"
        const val EXTRA_OPEN_REQUEST_ID = "rcodex.open_request_id"

        fun openAppIntent(context: Context): Intent {
            return Intent(context, MainActivity::class.java).apply {
                // 通知和小组件本身已经由系统通过 PendingIntent 启动 Activity，
                // 这里不加 NEW_TASK，避免后台入口在最近任务里创建第二个 rCoding。
                flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
        }

        fun dismissAllPendingActionNotifications(context: Context) {
            val appContext = context.applicationContext
            val manager = appContext
                .getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val preferences = appContext.getSharedPreferences(
                PENDING_NOTIFICATION_PREFS,
                Context.MODE_PRIVATE,
            )
            preferences.getStringSet(PENDING_NOTIFICATION_IDS_KEY, emptySet())
                .orEmpty()
                .mapNotNull(String::toIntOrNull)
                .forEach(manager::cancel)
            manager.cancel(LEGACY_PENDING_NOTIFICATION_ID)
            preferences.edit().remove(PENDING_NOTIFICATION_IDS_KEY).apply()
        }

        fun openSessionIntent(
            context: Context,
            namespaceId: String,
            sessionId: String,
            resultMarker: String?,
        ): Intent {
            return openAppIntent(context).apply {
                putExtra(EXTRA_OPEN_REQUEST_ID, SystemClock.elapsedRealtimeNanos().toString())
                putExtra(EXTRA_OPEN_NAMESPACE_ID, namespaceId)
                putExtra(EXTRA_OPEN_SESSION_ID, sessionId)
                resultMarker?.takeIf(String::isNotBlank)?.let {
                    putExtra(EXTRA_OPEN_RESULT_MARKER, it)
                }
            }
        }
    }
}
