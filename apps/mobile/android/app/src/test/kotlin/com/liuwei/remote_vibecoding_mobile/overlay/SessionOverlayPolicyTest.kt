package com.liuwei.remote_vibecoding_mobile.overlay

import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionOverlayPolicyTest {
    @Test
    fun `candidate list is bounded and ignores blank ids`() {
        val candidates = listOf(
            session(id = ""),
            *Array(14) { index -> session(id = "session-$index") },
        )

        val bounded = SessionOverlayPolicy.limitCandidates(candidates)

        assertEquals(12, bounded.size)
        assertEquals("session-0", bounded.first().id)
        assertEquals("session-11", bounded.last().id)
        assertEquals(6, SessionOverlayPolicy.MAX_VISIBLE_SESSIONS)
    }

    @Test
    fun `placement values stay inside screen bounds`() {
        assertEquals(
            SessionOverlaySide.LEFT,
            SessionOverlayPolicy.snapSide(pointerX = 120f, screenWidth = 360),
        )
        assertEquals(
            SessionOverlaySide.RIGHT,
            SessionOverlayPolicy.snapSide(pointerX = 240f, screenWidth = 360),
        )
        assertEquals(0f, SessionOverlayPolicy.normalizeVerticalFraction(-1f))
        assertEquals(1f, SessionOverlayPolicy.normalizeVerticalFraction(2f))
        assertEquals(
            380,
            SessionOverlayPolicy.resolveTop(
                verticalFraction = 1f,
                screenHeight = 720,
                overlayHeight = 300,
                safeTop = 24,
                safeBottom = 40,
            ),
        )
    }

    @Test
    fun `different window heights keep the same vertical center anchor`() {
        val handleTop = SessionOverlayPolicy.resolveTop(
            verticalFraction = 0.5f,
            screenHeight = 800,
            overlayHeight = 64,
            safeTop = 24,
            safeBottom = 40,
        )
        val panelTop = SessionOverlayPolicy.resolveTop(
            verticalFraction = 0.5f,
            screenHeight = 800,
            overlayHeight = 284,
            safeTop = 24,
            safeBottom = 40,
        )

        assertEquals(handleTop + 32, panelTop + 142)
    }

    @Test
    fun `dragged window top converts back to center fraction`() {
        val top = SessionOverlayPolicy.resolveTop(
            verticalFraction = 0.42f,
            screenHeight = 800,
            overlayHeight = 284,
            safeTop = 24,
            safeBottom = 40,
        )

        val fraction = SessionOverlayPolicy.resolveVerticalFraction(
            windowTop = top,
            windowHeight = 284,
            screenHeight = 800,
            safeTop = 24,
            safeBottom = 40,
        )

        assertEquals(0.42f, fraction, 0.002f)
    }

    @Test
    fun `horizontal placement keeps the whole window on its edge`() {
        assertEquals(
            0,
            SessionOverlayPolicy.resolveHorizontalPosition(
                side = SessionOverlaySide.LEFT,
                screenWidth = 360,
                windowWidth = 58,
            ),
        )
        assertEquals(
            302,
            SessionOverlayPolicy.resolveHorizontalPosition(
                side = SessionOverlaySide.RIGHT,
                screenWidth = 360,
                windowWidth = 58,
            ),
        )
    }

    @Test
    fun `touch slop separates tap from drag`() {
        assertFalse(SessionOverlayPolicy.exceedsTouchSlop(3f, 4f, 8))
        assertTrue(SessionOverlayPolicy.exceedsTouchSlop(6f, 7f, 8))
    }

    @Test
    fun `only a newer result marker becomes unread`() {
        assertTrue(
            SessionOverlayPolicy.isNewResultMarker(
                candidate = "completed:2026-07-28T12:00:00.000Z",
                seen = "completed:2026-07-28T11:00:00.000Z",
            ),
        )
        assertFalse(
            SessionOverlayPolicy.isNewResultMarker(
                candidate = "completed:2026-07-28T10:00:00.000Z",
                seen = "completed:2026-07-28T11:00:00.000Z",
            ),
        )
        assertFalse(
            SessionOverlayPolicy.isNewResultMarker(
                candidate = "completed:2026-07-28T11:00:00.000Z",
                seen = "completed:2026-07-28T11:00:00.000Z",
            ),
        )
    }

    @Test
    fun `background worker reasons stay independent`() {
        assertTrue(
            SessionOverlayPolicy.shouldRunBackgroundWorker(
                backgroundGuardEnabled = true,
                overlayEnabled = false,
                hasConfig = false,
            ),
        )
        assertTrue(
            SessionOverlayPolicy.shouldRunBackgroundWorker(
                backgroundGuardEnabled = false,
                overlayEnabled = true,
                hasConfig = true,
            ),
        )
        assertFalse(
            SessionOverlayPolicy.shouldRunBackgroundWorker(
                backgroundGuardEnabled = false,
                overlayEnabled = true,
                hasConfig = false,
            ),
        )
        assertFalse(
            SessionOverlayPolicy.shouldRunBackgroundWorker(
                backgroundGuardEnabled = false,
                overlayEnabled = false,
                hasConfig = true,
            ),
        )
    }

    @Test
    fun `overlay is hidden while app is foreground or permission is missing`() {
        assertTrue(
            SessionOverlayPolicy.shouldShowOverlay(
                enabled = true,
                permissionGranted = true,
                appInForeground = false,
                hasCandidates = true,
            ),
        )
        assertFalse(
            SessionOverlayPolicy.shouldShowOverlay(
                enabled = true,
                permissionGranted = true,
                appInForeground = true,
                hasCandidates = true,
            ),
        )
        assertFalse(
            SessionOverlayPolicy.shouldShowOverlay(
                enabled = true,
                permissionGranted = false,
                appInForeground = false,
                hasCandidates = true,
            ),
        )
    }

    private fun session(id: String) = WidgetOverlaySessionSummary(
        id = id,
        title = "任务 $id",
        status = "completed",
        lastActivityAt = "2026-07-28T11:00:00.000Z",
        resultMarker = "completed:2026-07-28T11:00:00.000Z",
    )
}
