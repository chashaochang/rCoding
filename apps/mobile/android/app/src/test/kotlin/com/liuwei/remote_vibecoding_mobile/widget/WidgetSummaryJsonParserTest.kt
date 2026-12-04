package com.liuwei.remote_vibecoding_mobile.widget

import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test

class WidgetSummaryJsonParserTest {
    @Test
    fun `keeps twelve overlay candidates for a six item viewport`() {
        val sessions = JSONArray().apply {
            repeat(14) { index ->
                put(
                    JSONObject()
                        .put("id", "session-$index")
                        .put("title", "任务 $index")
                        .put("status", "completed")
                        .put("lastActivityAt", "2026-07-28T11:00:00Z"),
                )
            }
        }
        val summary = WidgetSummaryJsonParser.parse(
            JSONObject()
                .put("gatewayName", "rCoding")
                .put("timestamp", "2026-07-28T12:00:00Z")
                .put("counts", JSONObject())
                .put("overlaySessions", sessions)
                .put("tokenTrend", JSONObject()),
        )

        assertEquals(12, summary.overlaySessions.size)
        assertEquals("session-11", summary.overlaySessions.last().id)
    }

    @Test
    fun `parses bounded overlay sessions`() {
        val summary = WidgetSummaryJsonParser.parse(
            JSONObject(
                """
                {
                  "gatewayName":"rCoding",
                  "timestamp":"2026-07-28T12:00:00Z",
                  "counts":{},
                  "overlaySessions":[
                    {
                      "id":"s1",
                      "title":"任务一",
                      "status":"completed",
                      "lastActivityAt":"2026-07-28T11:00:00Z",
                      "resultMarker":"completed:2026-07-28T11:00:00Z"
                    }
                  ],
                  "tokenTrend":{}
                }
                """.trimIndent(),
            ),
        )

        assertEquals("s1", summary.overlaySessions.single().id)
        assertEquals("completed", summary.overlaySessions.single().status)
        assertEquals(
            "completed:2026-07-28T11:00:00Z",
            summary.overlaySessions.single().resultMarker,
        )
    }

    @Test
    fun `falls back to primary session for older gateway`() {
        val summary = WidgetSummaryJsonParser.parse(
            JSONObject(
                """
                {
                  "gatewayName":"rCoding",
                  "timestamp":"2026-07-28T12:00:00Z",
                  "counts":{},
                  "primarySession":{
                    "id":"legacy",
                    "title":"旧会话",
                    "status":"running",
                    "statusLabel":"执行中",
                    "lastActivityAt":"2026-07-28T11:30:00Z"
                  },
                  "tokenTrend":{}
                }
                """.trimIndent(),
            ),
        )

        assertEquals(listOf("legacy"), summary.overlaySessions.map { it.id })
        assertEquals("running", summary.overlaySessions.single().status)
        assertEquals(null, summary.overlaySessions.single().resultMarker)
    }
}
