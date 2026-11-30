package com.liuwei.remote_vibecoding_mobile.overlay

import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import java.time.Instant
import kotlin.math.hypot
import kotlin.math.roundToInt

internal enum class SessionOverlaySide {
    LEFT,
    RIGHT,
}

internal data class SessionOverlayPlacement(
    val side: SessionOverlaySide = SessionOverlaySide.RIGHT,
    val verticalFraction: Float = 0.42f,
)

internal object SessionOverlayPolicy {
    const val MAX_CANDIDATES = 12
    const val MAX_VISIBLE_SESSIONS = 6

    fun limitCandidates(
        candidates: List<WidgetOverlaySessionSummary>,
    ): List<WidgetOverlaySessionSummary> {
        return candidates
            .asSequence()
            .filter { it.id.isNotBlank() }
            .take(MAX_CANDIDATES)
            .toList()
    }

    fun snapSide(pointerX: Float, screenWidth: Int): SessionOverlaySide {
        return if (pointerX <= screenWidth / 2f) {
            SessionOverlaySide.LEFT
        } else {
            SessionOverlaySide.RIGHT
        }
    }

    fun normalizeVerticalFraction(value: Float): Float {
        return if (value.isFinite()) value.coerceIn(0f, 1f) else 0.42f
    }

    fun resolveTop(
        verticalFraction: Float,
        screenHeight: Int,
        overlayHeight: Int,
        safeTop: Int,
        safeBottom: Int,
    ): Int {
        val safeAreaTop = safeTop.coerceAtLeast(0)
        val safeAreaBottom = (
            screenHeight.coerceAtLeast(0) - safeBottom.coerceAtLeast(0)
        ).coerceAtLeast(safeAreaTop)
        val safeAreaHeight = safeAreaBottom - safeAreaTop
        val boundedOverlayHeight = overlayHeight.coerceAtLeast(0)
        // 按窗口中心保存纵向位置，切换不同高度的把手与面板时不会跳动。
        val anchoredCenter = safeAreaTop + (
            normalizeVerticalFraction(verticalFraction) * safeAreaHeight
        )
        val rawTop = (anchoredCenter - boundedOverlayHeight / 2f).roundToInt()
        val maxTop = (safeAreaBottom - boundedOverlayHeight).coerceAtLeast(safeAreaTop)
        return rawTop.coerceIn(safeAreaTop, maxTop)
    }

    fun resolveVerticalFraction(
        windowTop: Int,
        windowHeight: Int,
        screenHeight: Int,
        safeTop: Int,
        safeBottom: Int,
    ): Float {
        val safeAreaTop = safeTop.coerceAtLeast(0)
        val safeAreaBottom = (
            screenHeight.coerceAtLeast(0) - safeBottom.coerceAtLeast(0)
        ).coerceAtLeast(safeAreaTop)
        val safeAreaHeight = safeAreaBottom - safeAreaTop
        if (safeAreaHeight == 0) {
            return 0f
        }
        val windowCenter = (
            windowTop + windowHeight.coerceAtLeast(0) / 2f
        ).coerceIn(safeAreaTop.toFloat(), safeAreaBottom.toFloat())
        return normalizeVerticalFraction(
            (windowCenter - safeAreaTop) / safeAreaHeight.toFloat(),
        )
    }

    fun resolveHorizontalPosition(
        side: SessionOverlaySide,
        screenWidth: Int,
        windowWidth: Int,
    ): Int {
        val safeWindowWidth = windowWidth.coerceAtLeast(0)
        val fullRight = (screenWidth.coerceAtLeast(0) - safeWindowWidth).coerceAtLeast(0)
        return when (side) {
            SessionOverlaySide.LEFT -> 0
            SessionOverlaySide.RIGHT -> fullRight
        }
    }

    fun exceedsTouchSlop(deltaX: Float, deltaY: Float, touchSlop: Int): Boolean {
        val threshold = touchSlop.coerceAtLeast(0).toDouble()
        return hypot(deltaX.toDouble(), deltaY.toDouble()) > threshold
    }

    fun shouldRunBackgroundWorker(
        backgroundGuardEnabled: Boolean,
        overlayEnabled: Boolean,
        hasConfig: Boolean,
    ): Boolean {
        return backgroundGuardEnabled || (overlayEnabled && hasConfig)
    }

    fun shouldShowOverlay(
        enabled: Boolean,
        permissionGranted: Boolean,
        appInForeground: Boolean,
        hasCandidates: Boolean,
    ): Boolean {
        return enabled && permissionGranted && !appInForeground && hasCandidates
    }

    fun isNewResultMarker(candidate: String?, seen: String?): Boolean {
        val normalizedCandidate = candidate?.trim().orEmpty()
        val normalizedSeen = seen?.trim().orEmpty()
        if (normalizedCandidate.isEmpty() || normalizedCandidate == normalizedSeen) {
            return false
        }
        if (normalizedSeen.isEmpty()) {
            return true
        }

        val candidateTime = markerTime(normalizedCandidate)
        val seenTime = markerTime(normalizedSeen)
        return when {
            candidateTime != null && seenTime != null -> candidateTime.isAfter(seenTime)
            else -> normalizedCandidate != normalizedSeen
        }
    }

    private fun markerTime(marker: String): Instant? {
        val timestamp = marker.substringAfter(':', missingDelimiterValue = "").trim()
        if (timestamp.isEmpty()) {
            return null
        }
        return runCatching { Instant.parse(timestamp) }.getOrNull()
    }
}
