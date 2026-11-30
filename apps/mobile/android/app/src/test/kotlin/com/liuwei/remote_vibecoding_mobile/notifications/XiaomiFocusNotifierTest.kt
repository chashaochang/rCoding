package com.liuwei.remote_vibecoding_mobile.notifications

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class XiaomiFocusNotifierTest {
    @Test
    fun `同一会话待处理文案变化仍使用稳定 orderId`() {
        val first = orderId(
            XiaomiFocusNotifier.buildFocusParams(
                eventType = "approvalRequested",
                title = "任务 A",
                body = "授权命令一",
                notificationKey = "pending:session-a",
            ),
        )
        val second = orderId(
            XiaomiFocusNotifier.buildFocusParams(
                eventType = "approvalRequested",
                title = "任务 A",
                body = "授权命令二",
                notificationKey = "pending:session-a",
            ),
        )
        val otherSession = orderId(
            XiaomiFocusNotifier.buildFocusParams(
                eventType = "approvalRequested",
                title = "任务 A",
                body = "授权命令二",
                notificationKey = "pending:session-b",
            ),
        )

        assertEquals(first, second)
        assertNotEquals(first, otherSession)
    }

    private fun orderId(params: String): String {
        return JSONObject(params)
            .getJSONObject("param_v2")
            .getString("orderId")
    }
}
