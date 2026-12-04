package com.liuwei.remote_vibecoding_mobile.widget

import org.json.JSONObject

object WidgetSummaryJsonParser {
    private const val OVERLAY_SESSION_LIMIT = 12

    fun parse(json: JSONObject): WidgetSummary {
        val counts = json.optJSONObject("counts") ?: JSONObject()
        val primarySession = json.optJSONObject("primarySession")?.let(::parseSession)
        val tokenTrend = json.optJSONObject("tokenTrend") ?: JSONObject()
        val overlaySessions = parseOverlaySessions(json).ifEmpty {
            primarySession?.takeIf { it.id.isNotBlank() }?.let {
                listOf(
                    WidgetOverlaySessionSummary(
                        id = it.id,
                        title = it.title,
                        status = it.status,
                        lastActivityAt = it.lastActivityAt,
                        resultMarker = null,
                    ),
                )
            }.orEmpty()
        }

        return WidgetSummary(
            gatewayName = json.optString("gatewayName", "rCoding"),
            gatewayVersion = json.optString("gatewayVersion", ""),
            timestamp = json.optString("timestamp", ""),
            counts = WidgetCounts(
                sessions = counts.optInt("sessions", 0),
                running = counts.optInt("running", 0),
                waitingApproval = counts.optInt("waitingApproval", 0),
                pendingInput = counts.optInt("pendingInput", 0),
                resumable = counts.optInt("resumable", 0),
            ),
            primarySession = primarySession,
            overlaySessions = overlaySessions,
            tokenTrend = WidgetTokenTrend(
                totalTokens = tokenTrend.optLong("totalTokens", 0),
                sevenDayTokens = tokenTrend.optLong("sevenDayTokens", 0),
                todayTokens = tokenTrend.optLong("todayTokens", 0),
                lastHourTokens = tokenTrend.optLong("lastHourTokens", 0),
                peakHourlyTokens = tokenTrend.optLong("peakHourlyTokens", 0),
                points = parseTrendPoints(tokenTrend),
            ),
        )
    }

    private fun parseSession(json: JSONObject): WidgetSessionSummary {
        val tokenUsage = json.optJSONObject("tokenUsage")
        return WidgetSessionSummary(
            id = json.optString("id", ""),
            title = json.optString("title", "未命名任务"),
            workspaceName = json.optString("workspaceName", ""),
            status = json.optString("status", "unknown"),
            statusLabel = json.optString("statusLabel", "未知"),
            lastActivityAt = json.optString("lastActivityAt", ""),
            activitySummary = json.optString("activitySummary", ""),
            pendingApprovalCount = json.optInt("pendingApprovalCount", 0),
            pendingInputCount = json.optInt("pendingInputCount", 0),
            pendingSummary = json.optString("pendingSummary", ""),
            tokenUsage = tokenUsage?.let {
                WidgetTokenUsage(
                    totalTokens = it.optLong("totalTokens", 0),
                    lastTokens = it.optLong("lastTokens", 0),
                    modelContextWindow = it.optLong("modelContextWindow", 0),
                )
            },
        )
    }

    private fun parseOverlaySessions(json: JSONObject): List<WidgetOverlaySessionSummary> {
        val sessions = json.optJSONArray("overlaySessions") ?: return emptyList()
        return buildList {
            for (index in 0 until minOf(sessions.length(), OVERLAY_SESSION_LIMIT)) {
                val item = sessions.optJSONObject(index) ?: continue
                val id = item.optString("id", "").trim()
                if (id.isEmpty()) continue
                add(
                    WidgetOverlaySessionSummary(
                        id = id,
                        title = item.optString("title", "未命名任务"),
                        status = item.optString("status", "unknown"),
                        lastActivityAt = item.optString("lastActivityAt", ""),
                        resultMarker = item.optString("resultMarker", "")
                            .trim()
                            .takeIf(String::isNotEmpty),
                    ),
                )
            }
        }
    }

    private fun parseTrendPoints(json: JSONObject): List<WidgetTokenPoint> {
        val points = json.optJSONArray("points") ?: return emptyList()
        return buildList {
            for (index in 0 until points.length()) {
                val point = points.optJSONObject(index) ?: continue
                add(WidgetTokenPoint(tokens = point.optLong("tokens", 0)))
            }
        }
    }
}
