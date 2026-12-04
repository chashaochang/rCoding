package com.liuwei.remote_vibecoding_mobile.background

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Color
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.IBinder
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.liuwei.remote_vibecoding_mobile.MainActivity
import com.liuwei.remote_vibecoding_mobile.R
import com.liuwei.remote_vibecoding_mobile.notifications.XiaomiFocusNotifier
import com.liuwei.remote_vibecoding_mobile.overlay.SessionOverlayController
import com.liuwei.remote_vibecoding_mobile.overlay.SessionOverlayPolicy
import com.liuwei.remote_vibecoding_mobile.overlay.SessionOverlayPreferences
import com.liuwei.remote_vibecoding_mobile.widget.ConsecutiveFailurePolicy
import com.liuwei.remote_vibecoding_mobile.widget.RcodexWidgetProvider
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummaryClient
import com.liuwei.remote_vibecoding_mobile.widget.WidgetSummaryException
import com.liuwei.remote_vibecoding_mobile.widget.widgetConfigIdentity
import com.liuwei.remote_vibecoding_mobile.widget.widgetNamespaceId
import java.util.concurrent.atomic.AtomicBoolean

class BackgroundGuardService : Service() {
    private val active = AtomicBoolean(false)
    private var worker: Thread? = null
    private var previousSnapshot: GuardSnapshot? = null
    private var activeConfigIdentity: String? = null
    private val failurePolicy = ConsecutiveFailurePolicy()
    private val alertedKeys = linkedSetOf<String>()
    private lateinit var sessionOverlayController: SessionOverlayController
    private lateinit var sessionOverlayPreferences: SessionOverlayPreferences

    override fun onCreate() {
        super.onCreate()
        ensureChannels()
        sessionOverlayController = SessionOverlayController(applicationContext)
        sessionOverlayPreferences = SessionOverlayPreferences(applicationContext)
        sessionOverlayController.setAppInForeground(appInForeground)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        sessionOverlayController.setAppInForeground(appInForeground)
        return if (reconcileRuntime()) START_STICKY else START_NOT_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (::sessionOverlayController.isInitialized) {
            sessionOverlayController.onConfigurationChanged()
        }
    }

    override fun onDestroy() {
        stopWorker()
        sessionOverlayController.destroy()
        isRunning = false
        super.onDestroy()
    }

    private fun reconcileRuntime(): Boolean {
        val hasConfig = WidgetSummaryClient(applicationContext).loadAuthConfig() != null
        val backgroundGuardEnabled = isBackgroundGuardEnabled(applicationContext)
        val overlayEnabled = overlayRuntimeEnabled(applicationContext)
        if (!SessionOverlayPolicy.shouldRunBackgroundWorker(
                backgroundGuardEnabled = backgroundGuardEnabled,
                overlayEnabled = overlayEnabled,
                hasConfig = hasConfig,
            )
        ) {
            stopRuntime()
            return false
        }

        startRuntime(backgroundGuardEnabled, overlayEnabled)
        return true
    }

    private fun startRuntime(backgroundGuardEnabled: Boolean, overlayEnabled: Boolean) {
        isRunning = true
        startAsForeground(
            buildOngoingNotification(
                title = initialRuntimeTitle(backgroundGuardEnabled, overlayEnabled),
                text = "正在读取 Gateway 状态",
                subText = initialRuntimeDetail(backgroundGuardEnabled, overlayEnabled),
            ),
        )
        if (active.compareAndSet(false, true)) {
            worker = Thread({ runLoop() }, "rcoding-background-guard").apply {
                isDaemon = true
                start()
            }
        }
    }

    private fun stopRuntime() {
        stopWorker()
        sessionOverlayController.clear()
        isRunning = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    private fun stopWorker() {
        active.set(false)
        worker?.interrupt()
        worker = null
    }

    private fun runLoop() {
        val client = WidgetSummaryClient(applicationContext)
        while (active.get()) {
            val delayMs = try {
                syncOnce(client)
            } catch (_: InterruptedException) {
                return
            } catch (_: Exception) {
                if (failurePolicy.recordFailure()) {
                    updateUnstableNotification()
                }
                IDLE_DELAY_MS
            }
            sleepInterruptibly(delayMs)
        }
    }

    private fun syncOnce(client: WidgetSummaryClient): Long {
        val config = client.loadAuthConfig()
        if (config == null) {
            sessionOverlayController.clear()
            if (!isBackgroundGuardEnabled(applicationContext)) {
                active.set(false)
                stopSelf()
                return IDLE_DELAY_MS
            }
            updateOngoingNotification("rCoding 需要登录", "打开 App 连接你的 Gateway", "后台守候等待登录态")
            previousSnapshot = null
            activeConfigIdentity = null
            failurePolicy.reset()
            return IDLE_DELAY_MS
        }
        val configIdentity = widgetConfigIdentity(config)
        if (activeConfigIdentity != configIdentity) {
            // namespace 切换后不能沿用旧空间的通知快照或失败次数。
            activeConfigIdentity = configIdentity
            previousSnapshot = null
            sessionOverlayController.clear()
            failurePolicy.reset()
        }

        val summary = try {
            client.fetchSummary(config)
        } catch (error: WidgetSummaryException) {
            if (error.message == "unauthorized") {
                updateOngoingNotification("rCoding 登录已失效", "打开 App 重新连接 Gateway", "后台守候暂停提醒")
                previousSnapshot = null
                sessionOverlayController.clear()
                failurePolicy.reset()
                return IDLE_DELAY_MS
            }
            throw error
        }

        val snapshot = GuardSnapshot.fromSummary(summary)
        failurePolicy.recordSuccess()
        // 摘要已经由 WidgetSummaryClient 写入缓存，只重绘桌面，避免重复请求同一接口。
        RcodexWidgetProvider.renderCached(applicationContext)
        sessionOverlayController.update(
            namespaceId = widgetNamespaceId(config),
            sessions = summary.overlaySessions,
        )
        updateRuntimeNotification(snapshot)
        if (isBackgroundGuardEnabled(applicationContext)) {
            maybeAlert(previousSnapshot, snapshot)
        }
        previousSnapshot = snapshot
        return if (snapshot.hasActiveWork) ACTIVE_DELAY_MS else IDLE_DELAY_MS
    }

    private fun updateUnstableNotification() {
        val lastTitle = previousSnapshot?.primaryTitle?.takeIf { it.isNotBlank() }
            ?: "正在重试 Gateway"
        val backgroundGuardEnabled = isBackgroundGuardEnabled(applicationContext)
        updateOngoingNotification(
            title = if (backgroundGuardEnabled) {
                "rCoding 连接不稳定"
            } else {
                "rCoding 会话悬浮正在重试"
            },
            text = lastTitle,
            subText = if (backgroundGuardEnabled) {
                "暂时无法同步，后台会自动重试"
            } else {
                "暂时无法同步，恢复连接后会更新会话"
            },
        )
    }

    private fun maybeAlert(previous: GuardSnapshot?, current: GuardSnapshot) {
        if (previous == null) {
            return
        }

        if (shouldDismissPendingAlert(previous.pendingTotal, current.pendingTotal)) {
            dismissPendingAlert(applicationContext)
            MainActivity.dismissAllPendingActionNotifications(applicationContext)
        }

        if (previous.pendingTotal <= 0 && current.pendingTotal > 0) {
            notifyAlert(
                key = "pending:${current.primarySessionId}:${current.pendingTotal}",
                cueType = "approvalRequested",
                title = "rCoding 需要你确认",
                body = current.pendingSummary.ifBlank { "有新的授权或输入请求等待处理" },
            )
        }

        if (previous.primarySessionId == current.primarySessionId &&
            previous.isRunningLike &&
            current.statusLabel == "已完成"
        ) {
            notifyAlert(
                key = "completed:${current.primarySessionId}:${current.timestamp}",
                cueType = "sessionCompleted",
                title = "rCoding 已完成",
                body = current.primaryTitle.ifBlank { "当前任务已经处理完成" },
            )
        }

        if (previous.primarySessionId == current.primarySessionId &&
            previous.isRunningLike &&
            current.statusLabel == "执行失败"
        ) {
            notifyAlert(
                key = "failed:${current.primarySessionId}:${current.timestamp}",
                cueType = "sessionFailed",
                title = "rCoding 执行失败",
                body = current.primaryTitle.ifBlank { "当前任务执行失败，请打开 App 查看" },
            )
        }
    }

    private fun notifyAlert(key: String, cueType: String, title: String, body: String) {
        if (!alertedKeys.add(key)) {
            return
        }
        while (alertedKeys.size > 24) {
            alertedKeys.remove(alertedKeys.first())
        }

        playDefaultNotificationCue(cueType)
        val notification = buildAlertNotification(cueType, title, body)
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(alertNotificationId(cueType), notification)
    }

    private fun alertNotificationId(cueType: String): Int {
        return when (cueType) {
            "sessionCompleted" -> COMPLETED_ALERT_NOTIFICATION_ID
            "sessionFailed" -> FAILED_ALERT_NOTIFICATION_ID
            else -> PENDING_ALERT_NOTIFICATION_ID
        }
    }

    private fun startAsForeground(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(ONGOING_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(ONGOING_NOTIFICATION_ID, notification)
        }
    }

    private fun updateOngoingNotification(title: String, text: String, subText: String) {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(ONGOING_NOTIFICATION_ID, buildOngoingNotification(title, text, subText))
    }

    private fun buildOngoingNotification(title: String, text: String, subText: String): Notification {
        val builder = notificationBuilder(ONGOING_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_rcoding)
            .setColor(Color.rgb(37, 99, 235))
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText("$text\n$subText"))
            .setContentIntent(openAppIntent())
            .setOngoing(true)
            .setShowWhen(true)

        @Suppress("DEPRECATION")
        builder.setSound(null)
        return builder.build()
    }

    private fun buildAlertNotification(cueType: String, title: String, body: String): Notification {
        val builder = notificationBuilder(ALERT_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_rcoding)
            .setColor(Color.rgb(37, 99, 235))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(openAppIntent())
            .setAutoCancel(true)
            .setShowWhen(true)

        @Suppress("DEPRECATION")
        builder.setSound(null)
        return XiaomiFocusNotifier.decorate(this, builder.build(), cueType, title, body)
    }

    private fun notificationBuilder(channelId: String): Notification.Builder {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, channelId)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this).setPriority(Notification.PRIORITY_HIGH)
        }
    }

    private fun openAppIntent(): PendingIntent {
        val intent = MainActivity.openAppIntent(this)
        return PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or immutablePendingIntentFlag(),
        )
    }

    private fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return

        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (manager.getNotificationChannel(ONGOING_CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                ONGOING_CHANNEL_ID,
                getString(R.string.rcoding_background_guard_channel),
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                description = "后台守候运行时展示的常驻状态卡片"
                setSound(null, null)
                enableVibration(false)
            }
            manager.createNotificationChannel(channel)
        }

        if (manager.getNotificationChannel(ALERT_CHANNEL_ID) == null) {
            val channel = NotificationChannel(
                ALERT_CHANNEL_ID,
                getString(R.string.rcoding_background_alert_channel),
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "后台守候发现授权、完成或失败时展示状态；声音由系统通知音主动播放"
                setSound(null, null)
                enableVibration(true)
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun ongoingTitle(snapshot: GuardSnapshot): String {
        return when {
            snapshot.pendingTotal > 0 -> "rCoding 等待你确认"
            snapshot.runningCount > 0 -> "rCoding 正在守候任务"
            else -> "rCoding 后台守候中"
        }
    }

    private fun updateRuntimeNotification(snapshot: GuardSnapshot) {
        val backgroundGuardEnabled = isBackgroundGuardEnabled(applicationContext)
        val overlayEnabled = sessionOverlayPreferences.isEnabled() &&
            SessionOverlayController.hasOverlayPermission(applicationContext)
        updateOngoingNotification(
            title = if (backgroundGuardEnabled) {
                ongoingTitle(snapshot)
            } else {
                "rCoding 会话悬浮运行中"
            },
            text = snapshot.primaryTitle.ifBlank { "暂无近期会话" },
            subText = if (backgroundGuardEnabled) {
                notificationDetail(snapshot).let { detail ->
                    if (overlayEnabled) "$detail\n会话悬浮已开启" else detail
                }
            } else {
                "离开 rCoding 后可快速打开近期会话"
            },
        )
    }

    private fun initialRuntimeTitle(
        backgroundGuardEnabled: Boolean,
        overlayEnabled: Boolean,
    ): String {
        return when {
            backgroundGuardEnabled && overlayEnabled -> "rCoding 正在守候任务"
            backgroundGuardEnabled -> "rCoding 正在守候任务"
            else -> "rCoding 会话悬浮运行中"
        }
    }

    private fun initialRuntimeDetail(
        backgroundGuardEnabled: Boolean,
        overlayEnabled: Boolean,
    ): String {
        return when {
            backgroundGuardEnabled && overlayEnabled -> "后台守候与会话悬浮已开启"
            backgroundGuardEnabled -> "后台守候已开启"
            else -> "离开 rCoding 后显示会话切换浮窗"
        }
    }

    private fun notificationDetail(snapshot: GuardSnapshot): String {
        val statusLine = "执行中 ${snapshot.runningCount} · 待处理 ${snapshot.pendingTotal}"
        return snapshot.activitySummary
            .ifBlank { statusLine }
            .let { "$it\n$statusLine" }
    }

    private fun sleepInterruptibly(delayMs: Long) {
        try {
            Thread.sleep(delayMs)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }

    private fun defaultNotificationSoundUri() =
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

    private fun playDefaultNotificationCue(cueType: String) {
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

        val pattern = when (cueType) {
            "sessionCompleted" -> longArrayOf(0, 120)
            "sessionFailed" -> longArrayOf(0, 140, 90, 180)
            else -> longArrayOf(0, 110, 70, 130)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
            return
        }

        @Suppress("DEPRECATION")
        vibrator.vibrate(pattern, -1)
    }

    private fun defaultVibrator(): Vibrator? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
    }

    private fun immutablePendingIntentFlag(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    }

    companion object {
        const val ACTION_START = "com.liuwei.remote_vibecoding_mobile.background.START"
        const val ACTION_STOP = "com.liuwei.remote_vibecoding_mobile.background.STOP"
        private const val ONGOING_CHANNEL_ID = "rcodex_background_guard_v2"
        private const val ALERT_CHANNEL_ID = "rcodex_background_alerts"
        private const val ONGOING_NOTIFICATION_ID = 42140
        private const val PENDING_ALERT_NOTIFICATION_ID = 42141
        private const val COMPLETED_ALERT_NOTIFICATION_ID = 42142
        private const val FAILED_ALERT_NOTIFICATION_ID = 42143
        private const val ACTIVE_DELAY_MS = 15_000L
        private const val IDLE_DELAY_MS = 60_000L

        @Volatile
        private var isRunning = false

        @Volatile
        private var appInForeground = false

        fun start(context: Context) {
            persistEnabled(context, true)
            reconcileRuntime(context)
        }

        fun recoverIfEnabled(context: Context) {
            reconcileRuntime(context)
        }

        fun refreshRuntime(context: Context) {
            reconcileRuntime(context)
        }

        fun setAppInForeground(context: Context, inForeground: Boolean) {
            appInForeground = inForeground
            if (isRunning || !inForeground) {
                reconcileRuntime(context)
            }
        }

        fun isServiceRunning(): Boolean = isRunning

        fun isAppInForeground(): Boolean = appInForeground

        fun dismissPendingAlert(context: Context) {
            val manager = context.applicationContext
                .getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.cancel(PENDING_ALERT_NOTIFICATION_ID)
        }

        private fun reconcileRuntime(context: Context) {
            val appContext = context.applicationContext
            val hasConfig = WidgetSummaryClient(appContext).loadAuthConfig() != null
            val backgroundGuardEnabled = isBackgroundGuardEnabled(appContext)
            val overlayEnabled = overlayRuntimeEnabled(appContext)
            val shouldRun = SessionOverlayPolicy.shouldRunBackgroundWorker(
                backgroundGuardEnabled = backgroundGuardEnabled,
                overlayEnabled = overlayEnabled,
                hasConfig = hasConfig,
            )
            if (shouldRun) {
                startServiceIntent(appContext)
            } else if (isRunning) {
                appContext.stopService(Intent(appContext, BackgroundGuardService::class.java))
                isRunning = false
            }
        }

        private fun startServiceIntent(context: Context): Boolean {
            val intent = Intent(context, BackgroundGuardService::class.java).apply {
                action = ACTION_START
            }
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
                isRunning = true
                true
            } catch (_: Exception) {
                isRunning = false
                false
            }
        }

        fun stop(context: Context) {
            persistEnabled(context, false)
            reconcileRuntime(context)
        }

        fun status(context: Context): Map<String, Any> {
            val enabled = isBackgroundGuardEnabled(context)
            val hasConfig = WidgetSummaryClient(context.applicationContext).loadAuthConfig() != null
            if (enabled && !isRunning) {
                reconcileRuntime(context)
            }
            val message = when {
                !hasConfig -> "未连接 Gateway，登录后可开启后台守候。"
                enabled && isRunning -> "后台守候运行中，锁屏后会继续同步任务状态。"
                enabled -> "后台守候已开启，服务将在需要时恢复。"
                else -> "未开启。开启后通知栏会常驻 rCoding 状态卡。"
            }
            return mapOf(
                "supported" to true,
                "enabled" to enabled,
                "running" to (enabled && isRunning),
                "message" to message,
            )
        }

        internal fun isBackgroundGuardEnabled(context: Context): Boolean {
            return context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
                .getBoolean("flutter.background_guard_enabled", false)
        }

        internal fun overlayRuntimeEnabled(context: Context): Boolean {
            val preferences = SessionOverlayPreferences(context.applicationContext)
            if (!preferences.isEnabled()) {
                return false
            }
            if (!SessionOverlayController.hasOverlayPermission(context)) {
                preferences.setEnabled(false)
                return false
            }
            return true
        }

        private fun persistEnabled(context: Context, enabled: Boolean) {
            context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
                .edit()
                .putBoolean("flutter.background_guard_enabled", enabled)
                .apply()
        }
    }
}

private data class GuardSnapshot(
    val primarySessionId: String,
    val primaryTitle: String,
    val statusLabel: String,
    val activitySummary: String,
    val pendingSummary: String,
    val pendingTotal: Int,
    val runningCount: Int,
    val timestamp: String,
) {
    val hasActiveWork: Boolean
        get() = pendingTotal > 0 || runningCount > 0

    val isRunningLike: Boolean
        get() = statusLabel == "准备执行" || statusLabel == "执行中" || statusLabel == "等待授权"

    companion object {
        fun fromSummary(summary: WidgetSummary): GuardSnapshot {
            val session = summary.primarySession
            return GuardSnapshot(
                primarySessionId = session?.id.orEmpty(),
                primaryTitle = session?.title.orEmpty(),
                statusLabel = session?.statusLabel.orEmpty(),
                activitySummary = session?.activitySummary.orEmpty(),
                pendingSummary = session?.pendingSummary.orEmpty(),
                pendingTotal = summary.counts.waitingApproval + summary.counts.pendingInput,
                runningCount = summary.counts.running,
                timestamp = summary.timestamp,
            )
        }
    }
}
