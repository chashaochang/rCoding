package com.liuwei.remote_vibecoding_mobile.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetRefreshPolicyTest {
    private val primary = "https://code.example.com"
    private val lan = "http://192.168.1.10:8787"

    @Test
    fun `cached summary is rendered before background refresh`() {
        assertEquals(
            WidgetInitialPresentation.CACHED,
            chooseInitialPresentation(hasConfig = true, hasCache = true),
        )
        assertEquals(
            WidgetInitialPresentation.INITIALIZING,
            chooseInitialPresentation(hasConfig = true, hasCache = false),
        )
        assertEquals(
            WidgetInitialPresentation.SIGNED_OUT,
            chooseInitialPresentation(hasConfig = false, hasCache = true),
        )
    }

    @Test
    fun `single flight coalesces refreshes while request is running`() {
        val policy = SingleFlightRefreshPolicy()

        assertTrue(policy.requestRefresh())
        assertFalse(policy.requestRefresh())
        assertFalse(policy.requestRefresh())
        assertTrue(policy.completeRefresh())

        assertTrue(policy.requestRefresh())
        assertFalse(policy.completeRefresh())
    }

    @Test
    fun `three consecutive failures are required before unstable state`() {
        val policy = ConsecutiveFailurePolicy(threshold = 3)

        assertFalse(policy.recordFailure())
        assertFalse(policy.recordFailure())
        assertTrue(policy.recordFailure())
        assertTrue(policy.recordFailure())

        policy.recordSuccess()
        assertFalse(policy.recordFailure())
        policy.reset()
        assertFalse(policy.recordFailure())
    }

    @Test
    fun `auto lan candidates retry primary and remove duplicates`() {
        assertEquals(
            listOf(lan, primary),
            widgetSummaryCandidates(
                config(connectionMode = CONNECTION_MODE_AUTO_LAN),
                lanReachable = true,
            ),
        )
        assertEquals(
            listOf(primary),
            widgetSummaryCandidates(
                config(connectionMode = CONNECTION_MODE_AUTO_LAN),
                lanReachable = false,
            ),
        )
        assertEquals(
            listOf(primary),
            widgetSummaryCandidates(
                config(
                    connectionMode = CONNECTION_MODE_AUTO_LAN,
                    lanBaseUrl = primary,
                ),
                lanReachable = true,
            ),
        )
    }

    @Test
    fun `explicit connection modes only use selected endpoint`() {
        assertEquals(
            listOf(primary),
            widgetSummaryCandidates(
                config(connectionMode = CONNECTION_MODE_PRIMARY_ONLY),
                lanReachable = true,
            ),
        )
        assertEquals(
            listOf(lan),
            widgetSummaryCandidates(
                config(connectionMode = CONNECTION_MODE_LAN_ONLY),
                lanReachable = false,
            ),
        )
        val error = assertThrows(WidgetSummaryException::class.java) {
            widgetSummaryCandidates(
                config(
                    connectionMode = CONNECTION_MODE_LAN_ONLY,
                    lanBaseUrl = null,
                ),
                lanReachable = false,
            )
        }
        assertEquals("missing_lan_base_url", error.message)
    }

    @Test
    fun `unauthorized never falls through to another endpoint`() {
        assertFalse(shouldTryNextSummaryEndpoint(WidgetSummaryException("unauthorized")))
        assertTrue(shouldTryNextSummaryEndpoint(WidgetSummaryException("http_503")))
        assertTrue(shouldTryNextSummaryEndpoint(IllegalStateException("offline")))
    }

    @Test
    fun `cache identity changes by namespace without exposing token`() {
        val first = config(token = "secret-token-a", namespaceId = "space-a")
        val second = config(token = "secret-token-a", namespaceId = "space-b")
        val firstIdentity = widgetConfigIdentity(first)
        val secondIdentity = widgetConfigIdentity(second)

        assertNotEquals(firstIdentity, secondIdentity)
        assertFalse(firstIdentity.contains(first.token))
        assertEquals(64, firstIdentity.length)
        assertEquals("space-a", widgetNamespaceId(first))
        assertEquals(64, widgetNamespaceId(config(namespaceId = null)).length)
    }

    private fun config(
        connectionMode: String = CONNECTION_MODE_AUTO_LAN,
        lanBaseUrl: String? = lan,
        token: String = "secret-token",
        namespaceId: String? = null,
    ) = WidgetAuthConfig(
        baseUrl = primary,
        token = token,
        lanBaseUrl = lanBaseUrl,
        connectionMode = connectionMode,
        namespaceId = namespaceId,
    )
}
