package com.liuwei.remote_vibecoding_mobile.overlay

import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionOverlayPreferencesTest {
    @Test
    fun `first summary becomes baseline and later result is unread`() {
        val preferences = SessionOverlayPreferences(InMemoryOverlayPreferenceStore())
        val baseline = listOf(session("s1", "completed:2026-07-28T10:00:00.000Z"))

        assertTrue(preferences.unreadSessionIds("space-a", baseline).isEmpty())

        val updated = listOf(session("s1", "completed:2026-07-28T11:00:00.000Z"))
        assertEquals(setOf("s1"), preferences.unreadSessionIds("space-a", updated))

        preferences.markSeen("space-a", "s1", updated.single().resultMarker.orEmpty())
        assertTrue(preferences.unreadSessionIds("space-a", updated).isEmpty())
    }

    @Test
    fun `seen results are isolated by namespace and capped`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)

        preferences.unreadSessionIds("space-a", emptyList())
        preferences.unreadSessionIds("space-b", emptyList())
        repeat(30) { index ->
            preferences.markSeen(
                namespaceId = "space-a",
                sessionId = "session-$index",
                resultMarker = "completed:2026-07-28T${index.toString().padStart(2, '0')}:00:00.000Z",
            )
        }

        assertEquals(24, preferences.seenResultCount("space-a"))
        assertEquals(0, preferences.seenResultCount("space-b"))
    }

    @Test
    fun `overlay toggle and placement persist independently`() {
        val store = InMemoryOverlayPreferenceStore()
        val preferences = SessionOverlayPreferences(store)

        assertFalse(preferences.isEnabled())
        preferences.setEnabled(true)
        preferences.savePlacement(
            SessionOverlayPlacement(
                side = SessionOverlaySide.LEFT,
                verticalFraction = 0.72f,
            ),
        )

        val restored = SessionOverlayPreferences(store)
        assertTrue(restored.isEnabled())
        assertEquals(SessionOverlaySide.LEFT, restored.loadPlacement().side)
        assertEquals(0.72f, restored.loadPlacement().verticalFraction)
    }

    private fun session(id: String, marker: String) = WidgetOverlaySessionSummary(
        id = id,
        title = "任务 $id",
        status = "completed",
        lastActivityAt = marker.substringAfter(':'),
        resultMarker = marker,
    )
}

private class InMemoryOverlayPreferenceStore : SessionOverlayPreferenceStore {
    private val values = linkedMapOf<String, Any>()

    override fun getBoolean(key: String, defaultValue: Boolean): Boolean {
        return values[key] as? Boolean ?: defaultValue
    }

    override fun getString(key: String): String? = values[key] as? String

    override fun putBoolean(key: String, value: Boolean) {
        values[key] = value
    }

    override fun putString(key: String, value: String) {
        values[key] = value
    }

    override fun remove(key: String) {
        values.remove(key)
    }
}
