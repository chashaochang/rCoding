package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.view.Gravity
import android.view.View
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary

internal class SessionOverlayViewFactory(
    context: Context,
    private val onInteractionStart: () -> Unit,
    private val onInteractionEnd: () -> Unit,
    private val onDragStart: (rawX: Float, rawY: Float) -> Unit,
    private val onDragMove: (rawX: Float, rawY: Float) -> Unit,
    private val onDragEnd: (rawX: Float, rawY: Float, cancelled: Boolean) -> Unit,
    private val onOutsideTouch: () -> Unit,
    private val onHandleTap: () -> Unit,
    private val onSessionTap: (String, WidgetOverlaySessionSummary) -> Unit,
) {
    private val appContext = context.applicationContext
    private val density = appContext.resources.displayMetrics.density

    fun buildHandleWindow(placement: SessionOverlayPlacement): OverlayWindowView {
        val root = createGestureRoot().apply {
            contentDescription = "展开会话切换条"
            isClickable = true
            isFocusable = true
            setOnClickListener { onHandleTap() }
        }
        val handle = View(appContext).apply {
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            background = createHandleBackground()
            outlineProvider = ViewOutlineProvider.BACKGROUND
            clipToOutline = true
            stateListAnimator = null
            elevation = dp(4).toFloat()
        }
        root.addView(
            handle,
            FrameLayout.LayoutParams(
                dp(HANDLE_VISIBLE_WIDTH_DP),
                dp(HANDLE_VISIBLE_HEIGHT_DP),
                Gravity.CENTER_VERTICAL or if (placement.side == SessionOverlaySide.LEFT) {
                    Gravity.START
                } else {
                    Gravity.END
                },
            ),
        )
        return OverlayWindowView(
            root = root,
            windowWidth = dp(HANDLE_WINDOW_WIDTH_DP),
            windowHeight = dp(HANDLE_WINDOW_HEIGHT_DP),
        )
    }

    fun buildPanelWindow(
        snapshot: SessionOverlayController.OverlaySnapshot,
        unreadSessionIds: Set<String>,
    ): OverlayWindowView {
        val root = createGestureRoot().apply {
            contentDescription = "会话切换面板"
            isClickable = true
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val sessionList = LinearLayout(appContext).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(PANEL_PADDING_VERTICAL_DP), 0, dp(PANEL_PADDING_VERTICAL_DP))
        }
        for (session in snapshot.sessions) {
            sessionList.addView(
                createSessionSlot(
                    namespaceId = snapshot.namespaceId,
                    session = session,
                    unread = unreadSessionIds.contains(session.id),
                ),
                fixedLayout(PANEL_SURFACE_WIDTH_DP, ITEM_EXTENT_DP),
            )
        }
        val surface = ScrollView(appContext).apply {
            background = createPanelBackground()
            outlineProvider = ViewOutlineProvider.BACKGROUND
            clipToOutline = true
            stateListAnimator = null
            elevation = dp(8).toFloat()
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            applyPanelShadow()
            addView(
                sessionList,
                FrameLayout.LayoutParams(
                    dp(PANEL_SURFACE_WIDTH_DP),
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                ),
            )
        }
        root.addView(
            surface,
            FrameLayout.LayoutParams(
                dp(PANEL_SURFACE_WIDTH_DP),
                panelSurfaceHeight(snapshot.sessions.size),
                Gravity.CENTER,
            ),
        )
        return OverlayWindowView(
            root = root,
            windowWidth = panelWindowWidth(),
            windowHeight = panelWindowHeight(snapshot.sessions.size),
        )
    }

    fun panelWindowWidth(): Int {
        return dp(PANEL_SURFACE_WIDTH_DP + SHADOW_MARGIN_DP * 2)
    }

    fun panelWindowHeight(sessionCount: Int): Int {
        return panelSurfaceHeight(sessionCount) + dp(SHADOW_MARGIN_DP * 2)
    }

    private fun createGestureRoot(): SessionOverlayLongPressLayout {
        return SessionOverlayLongPressLayout(
            context = appContext,
            onInteractionStart = onInteractionStart,
            onInteractionEnd = onInteractionEnd,
            onDragStart = onDragStart,
            onDragMove = onDragMove,
            onDragEnd = onDragEnd,
            onOutsideTouch = onOutsideTouch,
        ).apply {
            clipChildren = false
            clipToPadding = false
        }
    }

    private fun createHandleBackground(): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(999).toFloat()
            setColor(
                if (isDarkTheme()) {
                    Color.argb(184, 203, 213, 225)
                } else {
                    Color.argb(168, 71, 85, 105)
                },
            )
        }
    }

    private fun createPanelBackground(): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(PANEL_CORNER_RADIUS_DP).toFloat()
            setColor(
                if (isDarkTheme()) {
                    Color.argb(232, 17, 24, 39)
                } else {
                    Color.argb(238, 248, 250, 252)
                },
            )
        }
    }

    private fun View.applyPanelShadow() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            return
        }
        val dark = isDarkTheme()
        setOutlineAmbientShadowColor(
            if (dark) Color.argb(82, 0, 0, 0) else Color.argb(34, 15, 23, 42),
        )
        setOutlineSpotShadowColor(
            if (dark) Color.argb(122, 0, 0, 0) else Color.argb(58, 15, 23, 42),
        )
    }

    private fun createSessionSlot(
        namespaceId: String,
        session: WidgetOverlaySessionSummary,
        unread: Boolean,
    ): FrameLayout {
        val seedColor = seedColor(session.id)
        val surfaceColor = panelSurfaceColor()
        val tile = FrameLayout(appContext).apply {
            isClickable = true
            isFocusable = true
            contentDescription = session.title.ifBlank { "打开会话" }
            background = createSessionTileBackground(seedColor)
            outlineProvider = ViewOutlineProvider.BACKGROUND
            clipToOutline = true
            setOnClickListener { onSessionTap(namespaceId, session) }
        }
        tile.addView(
            SessionOverlayPixelAvatarView(
                context = appContext,
                seed = session.id,
                status = session.status,
                color = pixelColor(session.status),
            ),
            FrameLayout.LayoutParams(dp(SESSION_AVATAR_SIZE_DP), dp(SESSION_AVATAR_SIZE_DP), Gravity.CENTER),
        )

        if (unread) {
            tile.addView(
                View(appContext).apply {
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.OVAL
                        setColor(Color.rgb(249, 115, 22))
                        setStroke(dp(2), surfaceColor)
                    }
                },
                FrameLayout.LayoutParams(dp(9), dp(9), Gravity.START or Gravity.BOTTOM).apply {
                    marginStart = dp(1)
                    bottomMargin = dp(1)
                },
            )
        }
        tile.addView(
            View(appContext).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(statusColor(session.status))
                    setStroke(dp(2), surfaceColor)
                }
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            },
            FrameLayout.LayoutParams(dp(8), dp(8), Gravity.END or Gravity.BOTTOM).apply {
                marginEnd = dp(1)
                bottomMargin = dp(1)
            },
        )

        return FrameLayout(appContext).apply {
            addView(
                tile,
                FrameLayout.LayoutParams(
                    dp(SESSION_TILE_SIZE_DP),
                    dp(SESSION_TILE_SIZE_DP),
                    Gravity.CENTER,
                ),
            )
        }
    }

    private fun createSessionTileBackground(seedColor: Int): GradientDrawable {
        return GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = dp(SESSION_TILE_CORNER_RADIUS_DP).toFloat()
            setColor(
                if (isDarkTheme()) {
                    Color.argb(72, Color.red(seedColor), Color.green(seedColor), Color.blue(seedColor))
                } else {
                    Color.argb(42, Color.red(seedColor), Color.green(seedColor), Color.blue(seedColor))
                },
            )
        }
    }

    private fun pixelColor(status: String): Int {
        val dark = isDarkTheme()
        // 对齐 AppThemeTokens 的明暗主题状态色，保留原气泡背景和角标语义。
        return when (SessionOverlayPixelPattern.normalize(status)) {
            "starting", "running" -> if (dark) Color.rgb(56, 189, 248) else Color.rgb(37, 99, 235)
            "waiting-approval", "waiting-input", "pending", "cancelled", "interrupted" ->
                if (dark) Color.rgb(245, 158, 11) else Color.rgb(217, 119, 6)
            "failed" -> if (dark) Color.rgb(251, 113, 133) else Color.rgb(220, 38, 38)
            else -> if (dark) Color.rgb(148, 163, 184) else Color.rgb(100, 116, 139)
        }
    }

    private fun seedColor(id: String): Int {
        val colors = intArrayOf(
            Color.rgb(37, 99, 235),
            Color.rgb(8, 145, 178),
            Color.rgb(22, 163, 74),
            Color.rgb(217, 119, 6),
            Color.rgb(220, 38, 38),
            Color.rgb(71, 85, 105),
        )
        return colors[(id.hashCode() and Int.MAX_VALUE) % colors.size]
    }

    private fun statusColor(status: String): Int {
        return when (status) {
            "starting", "running" -> Color.rgb(37, 99, 235)
            "waiting-approval" -> Color.rgb(217, 119, 6)
            "completed" -> Color.rgb(22, 163, 74)
            "failed" -> Color.rgb(220, 38, 38)
            else -> Color.rgb(100, 116, 139)
        }
    }

    private fun fixedLayout(widthDp: Int, heightDp: Int): LinearLayout.LayoutParams {
        return LinearLayout.LayoutParams(dp(widthDp), dp(heightDp))
    }

    private fun panelSurfaceHeight(sessionCount: Int): Int {
        val boundedCount = sessionCount.coerceIn(0, SessionOverlayPolicy.MAX_VISIBLE_SESSIONS)
        return dp(PANEL_PADDING_VERTICAL_DP * 2 + ITEM_EXTENT_DP * boundedCount)
    }

    private fun panelSurfaceColor(): Int {
        return if (isDarkTheme()) {
            Color.rgb(17, 24, 39)
        } else {
            Color.rgb(248, 250, 252)
        }
    }

    private fun isDarkTheme(): Boolean {
        return appContext.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
            Configuration.UI_MODE_NIGHT_YES
    }

    private fun dp(value: Int): Int = (value * density + 0.5f).toInt()

    internal data class OverlayWindowView(
        val root: SessionOverlayLongPressLayout,
        val windowWidth: Int,
        val windowHeight: Int,
    )

    private companion object {
        const val HANDLE_VISIBLE_WIDTH_DP = 7
        const val HANDLE_VISIBLE_HEIGHT_DP = 52
        const val HANDLE_WINDOW_WIDTH_DP = 22
        const val HANDLE_WINDOW_HEIGHT_DP = 64
        const val PANEL_SURFACE_WIDTH_DP = 56
        const val PANEL_CORNER_RADIUS_DP = 24
        const val PANEL_PADDING_VERTICAL_DP = 10
        const val SHADOW_MARGIN_DP = 8
        const val ITEM_EXTENT_DP = 44
        const val SESSION_TILE_SIZE_DP = 40
        const val SESSION_AVATAR_SIZE_DP = 24
        const val SESSION_TILE_CORNER_RADIUS_DP = 12
    }
}
