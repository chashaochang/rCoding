package com.liuwei.remote_vibecoding_mobile.widget

data class WidgetAuthConfig(
    val baseUrl: String,
    val token: String,
    val lanBaseUrl: String?,
    val connectionMode: String,
    val namespaceId: String? = null,
)

data class WidgetSummary(
    val gatewayName: String,
    val gatewayVersion: String,
    val timestamp: String,
    val counts: WidgetCounts,
    val primarySession: WidgetSessionSummary?,
    val overlaySessions: List<WidgetOverlaySessionSummary>,
    val tokenTrend: WidgetTokenTrend,
)

data class WidgetCachedSummary(
    val summary: WidgetSummary,
    val savedAtMillis: Long,
)

data class WidgetCounts(
    val sessions: Int,
    val running: Int,
    val waitingApproval: Int,
    val pendingInput: Int,
    val resumable: Int,
)

data class WidgetSessionSummary(
    val id: String,
    val title: String,
    val workspaceName: String,
    val status: String,
    val statusLabel: String,
    val lastActivityAt: String,
    val activitySummary: String,
    val pendingApprovalCount: Int,
    val pendingInputCount: Int,
    val pendingSummary: String,
    val tokenUsage: WidgetTokenUsage?,
)

data class WidgetOverlaySessionSummary(
    val id: String,
    val title: String,
    val status: String,
    val lastActivityAt: String,
    val resultMarker: String?,
)

data class WidgetTokenUsage(
    val totalTokens: Long,
    val lastTokens: Long,
    val modelContextWindow: Long,
)

data class WidgetTokenTrend(
    val totalTokens: Long,
    val sevenDayTokens: Long,
    val todayTokens: Long,
    val lastHourTokens: Long,
    val peakHourlyTokens: Long,
    val points: List<WidgetTokenPoint>,
)

data class WidgetTokenPoint(
    val tokens: Long,
)
