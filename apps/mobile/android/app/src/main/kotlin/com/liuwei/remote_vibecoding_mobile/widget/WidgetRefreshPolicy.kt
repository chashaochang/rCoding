package com.liuwei.remote_vibecoding_mobile.widget

import java.security.MessageDigest

internal const val CONNECTION_MODE_AUTO_LAN = "autoLan"
internal const val CONNECTION_MODE_PRIMARY_ONLY = "primaryOnly"
internal const val CONNECTION_MODE_LAN_ONLY = "lanOnly"

internal enum class WidgetInitialPresentation {
    SIGNED_OUT,
    CACHED,
    INITIALIZING,
}

internal fun chooseInitialPresentation(
    hasConfig: Boolean,
    hasCache: Boolean,
): WidgetInitialPresentation {
    return when {
        !hasConfig -> WidgetInitialPresentation.SIGNED_OUT
        hasCache -> WidgetInitialPresentation.CACHED
        else -> WidgetInitialPresentation.INITIALIZING
    }
}

/**
 * 合并密集的小组件刷新触发，保证任意时刻只执行一个网络请求。
 * 运行中的额外请求只保留一次尾随刷新，避免会话增量事件放大后台流量。
 */
internal class SingleFlightRefreshPolicy {
    private var inFlight = false
    private var pending = false

    @Synchronized
    fun requestRefresh(): Boolean {
        if (inFlight) {
            pending = true
            return false
        }
        inFlight = true
        return true
    }

    @Synchronized
    fun completeRefresh(): Boolean {
        inFlight = false
        return pending.also { pending = false }
    }
}

internal class ConsecutiveFailurePolicy(
    private val threshold: Int = 3,
) {
    private var failures = 0

    init {
        require(threshold > 0) { "threshold must be positive" }
    }

    fun recordFailure(): Boolean {
        failures += 1
        return failures >= threshold
    }

    fun recordSuccess() {
        failures = 0
    }

    fun reset() {
        failures = 0
    }
}

internal fun widgetConfigIdentity(config: WidgetAuthConfig): String {
    val input = listOf(
        normalizeWidgetBaseUrl(config.baseUrl),
        config.lanBaseUrl?.let(::normalizeWidgetBaseUrl).orEmpty(),
        config.connectionMode,
        config.namespaceId?.trim().orEmpty(),
        config.token,
    ).joinToString(separator = "\u0000")
    return MessageDigest.getInstance("SHA-256")
        .digest(input.toByteArray(Charsets.UTF_8))
        .joinToString(separator = "") { byte -> "%02x".format(byte.toInt() and 0xff) }
}

internal fun widgetNamespaceId(config: WidgetAuthConfig): String {
    return config.namespaceId?.trim()?.takeIf { it.isNotEmpty() }
        ?: widgetConfigIdentity(config)
}

internal fun widgetSummaryCandidates(
    config: WidgetAuthConfig,
    lanReachable: Boolean,
): List<String> {
    val primary = normalizeWidgetBaseUrl(config.baseUrl)
    val lan = config.lanBaseUrl
        ?.let(::normalizeWidgetBaseUrl)
        ?.takeIf { it.isNotEmpty() }
    val candidates = when (config.connectionMode) {
        CONNECTION_MODE_PRIMARY_ONLY -> listOf(primary)
        CONNECTION_MODE_LAN_ONLY -> listOf(
            lan ?: throw WidgetSummaryException("missing_lan_base_url"),
        )
        else -> if (lanReachable && lan != null) listOf(lan, primary) else listOf(primary)
    }
    return candidates.distinct()
}

internal fun shouldTryNextSummaryEndpoint(error: Throwable): Boolean {
    return error !is WidgetSummaryException || error.message != "unauthorized"
}

private fun normalizeWidgetBaseUrl(value: String): String = value.trim().trimEnd('/')
