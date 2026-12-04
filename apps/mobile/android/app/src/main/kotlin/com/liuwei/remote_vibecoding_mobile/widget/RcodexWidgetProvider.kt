package com.liuwei.remote_vibecoding_mobile.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.widget.RemoteViews
import com.liuwei.remote_vibecoding_mobile.MainActivity
import com.liuwei.remote_vibecoding_mobile.R
import java.time.Duration
import java.time.Instant

class RcodexWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        updateWidgets(context, appWidgetManager, appWidgetIds)
    }

    companion object {
        private val brandPrimary = Color.rgb(39, 103, 241)
        private val brandHighlight = Color.rgb(55, 117, 255)
        private val brandDeep = Color.rgb(17, 80, 207)
        private val brandNavy = Color.rgb(37, 59, 91)
        private val brandInk = Color.rgb(8, 21, 42)
        private val brandPrimarySoft = Color.rgb(234, 241, 255)
        private val brandAccentSoft = Color.rgb(232, 238, 247)
        private val warningColor = Color.rgb(217, 119, 6)
        private val dangerColor = Color.rgb(220, 38, 38)
        private val refreshPolicy = SingleFlightRefreshPolicy()

        fun requestRefresh(context: Context) {
            val appWidgetManager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, RcodexWidgetProvider::class.java)
            val widgetIds = appWidgetManager.getAppWidgetIds(component)
            if (widgetIds.isNotEmpty()) {
                updateWidgets(context, appWidgetManager, widgetIds)
            }
        }

        /** 后台守候已经拿到并缓存了新摘要时，只重绘缓存，避免再次发起同一网络请求。 */
        fun renderCached(context: Context) {
            val appWidgetManager = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, RcodexWidgetProvider::class.java)
            val widgetIds = appWidgetManager.getAppWidgetIds(component)
            if (widgetIds.isEmpty()) {
                return
            }
            val client = WidgetSummaryClient(context.applicationContext)
            val config = client.loadAuthConfig()
            val cached = config?.let(client::loadCachedSummary)
            val presentation = chooseInitialPresentation(config != null, cached != null)
            updateInitialViews(
                context,
                appWidgetManager,
                widgetIds,
                presentation,
                cached,
            )
        }

        private fun updateWidgets(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetIds: IntArray,
        ) {
            val client = WidgetSummaryClient(context.applicationContext)
            val config = client.loadAuthConfig()
            val cached = config?.let(client::loadCachedSummary)
            val presentation = chooseInitialPresentation(config != null, cached != null)
            updateInitialViews(
                context,
                appWidgetManager,
                appWidgetIds,
                presentation,
                cached,
            )
            if (config == null || !refreshPolicy.requestRefresh()) {
                return
            }
            val requestIdentity = widgetConfigIdentity(config)

            // AppWidgetProvider 回调在主线程，网络请求必须放到后台线程，避免系统判定桌面组件 ANR。
            Thread {
                var refreshCurrentConfig = false
                try {
                    val buildViews: (Int) -> RemoteViews = try {
                        val summary = client.fetchSummary(config)
                        val summaryBuilder: (Int) -> RemoteViews = { layoutId: Int ->
                            summaryViews(context, summary, layoutId)
                        }
                        summaryBuilder
                    } catch (error: WidgetSummaryException) {
                        if (error.message == "unauthorized") {
                            { layoutId: Int -> signedOutViews(context, layoutId) }
                        } else {
                            { layoutId: Int -> cachedOrOfflineViews(context, client, config, layoutId) }
                        }
                    } catch (_: Exception) {
                        { layoutId: Int -> cachedOrOfflineViews(context, client, config, layoutId) }
                    }

                    val currentConfig = client.loadAuthConfig()
                    if (currentConfig == null || widgetConfigIdentity(currentConfig) != requestIdentity) {
                        // namespace 已切换，旧请求只能更新自己的缓存，不能覆盖当前空间桌面状态。
                        refreshCurrentConfig = true
                    } else {
                        for (widgetId in appWidgetIds) {
                            appWidgetManager.updateAppWidget(
                                widgetId,
                                buildViews(layoutForWidget(appWidgetManager, widgetId)),
                            )
                        }
                    }
                } finally {
                    val hasPendingRefresh = refreshPolicy.completeRefresh()
                    if (refreshCurrentConfig || hasPendingRefresh) {
                        requestRefresh(context.applicationContext)
                    }
                }
            }.start()
        }

        private fun updateInitialViews(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetIds: IntArray,
            presentation: WidgetInitialPresentation,
            cached: WidgetCachedSummary?,
        ) {
            for (widgetId in appWidgetIds) {
                val layoutId = layoutForWidget(appWidgetManager, widgetId)
                val views = when (presentation) {
                    WidgetInitialPresentation.SIGNED_OUT -> signedOutViews(context, layoutId)
                    WidgetInitialPresentation.CACHED -> summaryViews(
                        context,
                        requireNotNull(cached).summary,
                        layoutId,
                        cached.savedAtMillis,
                    )
                    WidgetInitialPresentation.INITIALIZING -> loadingViews(context, layoutId)
                }
                appWidgetManager.updateAppWidget(widgetId, views)
            }
        }

        private fun layoutForWidget(appWidgetManager: AppWidgetManager, widgetId: Int): Int {
            val options = appWidgetManager.getAppWidgetOptions(widgetId)
            val minHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)
            val maxHeight = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
            // 2 行桌面小组件的可用高度很低，完整布局会把 token / 计数裁掉；低高度优先展示核心状态。
            return if ((minHeight in 1..140) || (maxHeight in 1..150)) {
                R.layout.rcoding_widget_compact
            } else {
                R.layout.rcoding_widget
            }
        }

        private fun cachedOrOfflineViews(
            context: Context,
            client: WidgetSummaryClient,
            config: WidgetAuthConfig,
            layoutId: Int,
        ): RemoteViews {
            val cached = client.loadCachedSummary(config)
            return if (cached == null) {
                offlineViews(context, layoutId)
            } else {
                summaryViews(context, cached.summary, layoutId, cached.savedAtMillis)
            }
        }

        private fun loadingViews(context: Context, layoutId: Int): RemoteViews {
            return baseViews(context, layoutId).apply {
                setTextViewText(R.id.widget_status, "刷新中")
                setTextViewText(R.id.widget_title, "正在同步 rCoding")
                setTextViewText(R.id.widget_subtitle, "读取网关状态...")
                setTextViewText(R.id.widget_meta, "请稍候")
                setTextViewText(R.id.widget_counts, "")
                setImageViewBitmap(R.id.widget_mascot, mascotBitmap("loading"))
                setImageViewBitmap(R.id.widget_chart, chartBitmap(emptyList(), "loading"))
            }
        }

        private fun signedOutViews(context: Context, layoutId: Int): RemoteViews {
            return baseViews(context, layoutId).apply {
                setTextViewText(R.id.widget_status, "未登录")
                setTextColor(R.id.widget_status, Color.rgb(180, 35, 24))
                setTextViewText(R.id.widget_title, "需要登录")
                setTextViewText(R.id.widget_subtitle, "打开 App 连接你的 Gateway")
                setTextViewText(R.id.widget_meta, "点按进入 rCoding")
                setTextViewText(R.id.widget_counts, "授权 0 · 执行 0")
                setImageViewBitmap(R.id.widget_mascot, mascotBitmap("blocked"))
                setImageViewBitmap(R.id.widget_chart, chartBitmap(emptyList(), "blocked"))
            }
        }

        private fun offlineViews(context: Context, layoutId: Int): RemoteViews {
            return baseViews(context, layoutId).apply {
                setTextViewText(R.id.widget_status, "离线")
                setTextColor(R.id.widget_status, Color.rgb(180, 35, 24))
                setTextViewText(R.id.widget_title, "网关不可达")
                setTextViewText(R.id.widget_subtitle, "检查网络、CF Tunnel 或 Gateway 服务")
                setTextViewText(R.id.widget_meta, "点按打开 App 诊断")
                setTextViewText(R.id.widget_counts, "状态未知")
                setImageViewBitmap(R.id.widget_mascot, mascotBitmap("blocked"))
                setImageViewBitmap(R.id.widget_chart, chartBitmap(emptyList(), "blocked"))
            }
        }

        private fun summaryViews(
            context: Context,
            summary: WidgetSummary,
            layoutId: Int,
            staleSavedAtMillis: Long? = null,
        ): RemoteViews {
            val session = summary.primarySession
            return baseViews(context, layoutId).apply {
                val pendingTotal = summary.counts.waitingApproval + summary.counts.pendingInput
                // 桌面首屏只表达下一步动作，不把完整会话列表塞进 RemoteViews。
                val status = when {
                    pendingTotal > 0 -> "待处理 $pendingTotal"
                    summary.counts.running > 0 -> "执行中"
                    session != null -> session.statusLabel
                    else -> "空闲"
                }
                setTextViewText(R.id.widget_status, status)
                setTextColor(R.id.widget_status, statusColor(status))
                val state = widgetState(status)
                setTextViewText(R.id.widget_title, session?.title?.takeIf { it.isNotBlank() } ?: "暂无任务")
                setTextViewText(
                    R.id.widget_subtitle,
                    session?.activitySummary?.takeIf { it.isNotBlank() }
                        ?: session?.pendingSummary?.takeIf { it.isNotBlank() }
                        ?: session?.workspaceName?.takeIf { it.isNotBlank() }
                        ?: "打开 App 创建新的 coding 会话",
                )
                setTextViewText(R.id.widget_meta, metaText(summary, session, staleSavedAtMillis))
                setTextViewText(
                    R.id.widget_counts,
                    "授权 ${summary.counts.waitingApproval} · 输入 ${summary.counts.pendingInput} · 执行 ${summary.counts.running}",
                )
                setImageViewBitmap(R.id.widget_mascot, mascotBitmap(state))
                setImageViewBitmap(R.id.widget_chart, chartBitmap(summary.tokenTrend.points, state))
            }
        }

        private fun baseViews(context: Context, layoutId: Int): RemoteViews {
            val intent = MainActivity.openAppIntent(context)
            val pendingIntent = PendingIntent.getActivity(
                context,
                0,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            return RemoteViews(context.packageName, layoutId).apply {
                setOnClickPendingIntent(R.id.widget_root, pendingIntent)
            }
        }

        private fun metaText(
            summary: WidgetSummary,
            session: WidgetSessionSummary?,
            staleSavedAtMillis: Long?,
        ): String {
            val staleText = staleSavedAtMillis?.let { "上次同步 ${relativeLocalTime(it)}" }
            if (summary.tokenTrend.totalTokens > 0) {
                return "总 ${formatTokens(summary.tokenTrend.totalTokens)} · 7日 ${formatTokens(summary.tokenTrend.sevenDayTokens)} · 今日 ${formatTokens(summary.tokenTrend.todayTokens)}"
            }
            val usage = session?.tokenUsage
            if (usage != null && usage.totalTokens > 0) {
                if (staleText != null) {
                    return "当前 ${formatTokens(usage.totalTokens)} · $staleText"
                }
                return "当前 ${formatTokens(usage.totalTokens)} · 本轮 ${formatTokens(usage.lastTokens)} · ${relativeTime(session.lastActivityAt)}"
            }
            if (staleText != null) {
                return "$staleText · 自动重试中"
            }
            if (summary.tokenTrend.todayTokens > 0) {
                return "今日 ${formatTokens(summary.tokenTrend.todayTokens)} · 峰值 ${formatTokens(summary.tokenTrend.peakHourlyTokens)}/h"
            }
            return "更新 ${relativeTime(summary.timestamp)}"
        }

        private fun formatTokens(value: Long): String {
            return when {
                value >= 1_000_000 -> String.format("%.1fM", value / 1_000_000.0)
                value >= 1_000 -> String.format("%.1fK", value / 1_000.0)
                else -> value.toString()
            }
        }

        private fun relativeLocalTime(savedAtMillis: Long): String {
            val minutes = Duration.between(
                Instant.ofEpochMilli(savedAtMillis),
                Instant.now(),
            ).toMinutes().coerceAtLeast(0)
            return when {
                minutes < 1 -> "刚刚"
                minutes < 60 -> "${minutes}分钟前"
                minutes < 24 * 60 -> "${minutes / 60}小时前"
                else -> "${minutes / (24 * 60)}天前"
            }
        }

        private fun relativeTime(isoTime: String): String {
            val instant = runCatching { Instant.parse(isoTime) }.getOrNull() ?: return "刚刚"
            val minutes = Duration.between(instant, Instant.now()).toMinutes().coerceAtLeast(0)
            return when {
                minutes < 1 -> "刚刚"
                minutes < 60 -> "${minutes}分钟前"
                minutes < 24 * 60 -> "${minutes / 60}小时前"
                else -> "${minutes / (24 * 60)}天前"
            }
        }

        private fun statusColor(status: String): Int {
            return when {
                status.startsWith("待处理") -> warningColor
                status == "执行中" -> brandPrimary
                status == "执行失败" || status == "离线" || status == "未登录" -> dangerColor
                else -> brandNavy
            }
        }

        private fun widgetState(status: String): String {
            return when {
                status.startsWith("待处理") -> "waiting"
                status == "执行中" -> "working"
                status == "执行失败" || status == "离线" || status == "未登录" -> "blocked"
                else -> "idle"
            }
        }

        private fun mascotBitmap(state: String): Bitmap {
            val size = 152
            val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            val center = size / 2f
            val palette = when (state) {
                "working" -> intArrayOf(brandPrimarySoft, brandHighlight, brandPrimary)
                "waiting" -> intArrayOf(Color.rgb(255, 242, 204), Color.rgb(255, 198, 90), Color.rgb(183, 107, 0))
                "blocked" -> intArrayOf(Color.rgb(255, 232, 229), Color.rgb(255, 156, 143), Color.rgb(180, 35, 24))
                else -> intArrayOf(Color.rgb(246, 248, 252), Color.rgb(191, 211, 255), brandNavy)
            }

            paint.shader = RadialGradient(center, center, 68f, palette[1], Color.TRANSPARENT, Shader.TileMode.CLAMP)
            paint.alpha = if (state == "idle") 70 else 105
            canvas.drawCircle(center, center, 68f, paint)

            paint.alpha = 255
            paint.shader = LinearGradient(34f, 24f, 112f, 124f, palette, null, Shader.TileMode.CLAMP)
            canvas.drawOval(34f, 34f, 118f, 122f, paint)

            paint.shader = null
            paint.color = Color.argb(42, Color.red(brandNavy), Color.green(brandNavy), Color.blue(brandNavy))
            canvas.drawOval(50f, 112f, 110f, 126f, paint)

            paint.color = brandInk
            canvas.drawCircle(62f, 75f, 5.8f, paint)
            canvas.drawCircle(92f, 75f, 5.8f, paint)
            paint.strokeWidth = 5f
            paint.style = Paint.Style.STROKE
            paint.strokeCap = Paint.Cap.ROUND
            canvas.drawArc(64f, 78f, 92f, 100f, 12f, 156f, false, paint)
            paint.style = Paint.Style.FILL

            val badgeColor = when (state) {
                "working" -> brandAccentSoft
                "waiting" -> Color.rgb(255, 247, 237)
                "blocked" -> Color.rgb(255, 208, 204)
                else -> brandPrimarySoft
            }
            paint.color = badgeColor
            canvas.drawCircle(110f, 42f, 17f, paint)
            paint.color = when (state) {
                "waiting" -> warningColor
                "blocked" -> dangerColor
                else -> brandDeep
            }
            paint.textAlign = Paint.Align.CENTER
            paint.textSize = 22f
            paint.isFakeBoldText = true
            val mark = when (state) {
                "working" -> "⚡"
                "waiting" -> "!"
                "blocked" -> "×"
                else -> "•"
            }
            canvas.drawText(mark, 110f, 50f, paint)
            paint.isFakeBoldText = false
            paint.textAlign = Paint.Align.LEFT
            return bitmap
        }

        private fun chartBitmap(points: List<WidgetTokenPoint>, state: String): Bitmap {
            val width = 520
            val height = 84
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            val lineColor = when (state) {
                "waiting" -> warningColor
                "working" -> brandPrimary
                "blocked" -> dangerColor
                else -> brandNavy
            }
            val values = points.map { it.tokens }.takeLast(12)
            if (values.size < 2 || values.maxOrNull() == 0L) {
                paint.color = Color.argb(42, Color.red(lineColor), Color.green(lineColor), Color.blue(lineColor))
                paint.strokeWidth = 4f
                canvas.drawLine(12f, height * 0.62f, width - 12f, height * 0.62f, paint)
                return bitmap
            }

            val max = values.maxOrNull()?.coerceAtLeast(1L) ?: 1L
            val step = (width - 24f) / (values.size - 1)
            val path = Path()
            values.forEachIndexed { index, value ->
                val x = 12f + step * index
                val y = 12f + (height - 24f) * (1f - value.toFloat() / max.toFloat())
                if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }

            val fill = Path(path)
            fill.lineTo(width - 12f, height - 8f)
            fill.lineTo(12f, height - 8f)
            fill.close()
            paint.style = Paint.Style.FILL
            paint.color = Color.argb(34, Color.red(lineColor), Color.green(lineColor), Color.blue(lineColor))
            canvas.drawPath(fill, paint)

            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 5f
            paint.strokeCap = Paint.Cap.ROUND
            paint.strokeJoin = Paint.Join.ROUND
            paint.color = Color.argb(130, Color.red(lineColor), Color.green(lineColor), Color.blue(lineColor))
            canvas.drawPath(path, paint)
            paint.style = Paint.Style.FILL
            return bitmap
        }
    }
}
