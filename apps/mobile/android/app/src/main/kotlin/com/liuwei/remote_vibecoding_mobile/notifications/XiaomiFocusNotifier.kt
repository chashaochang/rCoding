package com.liuwei.remote_vibecoding_mobile.notifications

import android.app.Notification
import android.content.Context
import android.graphics.drawable.Icon
import android.os.Build
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import com.liuwei.remote_vibecoding_mobile.R
import org.json.JSONObject

object XiaomiFocusNotifier {
    private const val FOCUS_PARAM_KEY = "miui.focus.param"
    private const val FOCUS_PICS_KEY = "miui.focus.pics"
    private const val ISLAND_PIC_KEY = "miui.focus.pic_imageText"
    private const val ISLAND_TEXT_INFO_KEY = "miui.focus.paramtextInfo"
    private const val ISLAND_PIC_INFO_KEY = "miui.focus.picInfo"
    private const val FOCUS_PERMISSION_URI = "content://miui.statusbar.notification.public"
    private const val FOCUS_PERMISSION_METHOD = "canShowFocus"
    private const val FOCUS_PROTOCOL_SETTING = "notification_focus_protocol"
    private const val BRAND_COLOR = "#2563EB"

    fun decorate(
        context: Context,
        notification: Notification,
        eventType: String,
        title: String,
        body: String,
        notificationKey: String? = null,
    ): Notification {
        if (!canUseFocusNotification(context)) {
            return notification
        }

        val params = try {
            buildFocusParams(eventType, title, body, notificationKey)
        } catch (_: Exception) {
            return notification
        }

        notification.extras.putString(FOCUS_PARAM_KEY, params)
        attachIslandPictures(context, notification)
        return notification
    }

    fun canUseFocusNotification(context: Context): Boolean {
        val protocol = focusProtocolVersion(context)
        // OS2 支持焦点通知，OS3 支持小米超级岛；OS1 当前不作为首版接入目标。
        return protocol >= 2 && hasFocusPermission(context)
    }

    fun focusProtocolVersion(context: Context): Int {
        return try {
            Settings.System.getInt(context.contentResolver, FOCUS_PROTOCOL_SETTING, 0)
        } catch (_: Exception) {
            0
        }
    }

    fun hasFocusPermission(context: Context): Boolean {
        return try {
            val extras = Bundle().apply {
                putString("package", context.packageName)
            }
            val bundle = context.contentResolver.call(
                Uri.parse(FOCUS_PERMISSION_URI),
                FOCUS_PERMISSION_METHOD,
                null,
                extras,
            )
            bundle?.getBoolean("canShowFocus", false) == true
        } catch (_: Exception) {
            false
        }
    }

    fun diagnostics(context: Context): Map<String, Any> {
        val protocol = focusProtocolVersion(context)
        val canShowFocus = hasFocusPermission(context)
        val canUseFocus = protocol >= 2 && canShowFocus
        val sampleParam = try {
            buildFocusParams(
                eventType = "inputRequested",
                title = "rCoding 需要回复",
                body = "有新的问题等待你处理",
            )
        } catch (_: Exception) {
            ""
        }
        return mapOf(
            "protocol" to protocol,
            "canShowFocus" to canShowFocus,
            "canUseFocus" to canUseFocus,
            "sampleParam" to sampleParam,
        )
    }

    fun buildFocusParams(
        eventType: String,
        title: String,
        body: String,
        notificationKey: String? = null,
    ): String {
        val normalizedTitle = title.cleanFocusText(maxLength = 28)
        val normalizedBody = body.cleanFocusText(maxLength = 72)
        val hintTitle = when (eventType) {
            "approvalRequested" -> "需要确认"
            "inputRequested" -> "需要回复"
            "sessionCompleted" -> "已完成"
            "sessionFailed" -> "执行失败"
            else -> "状态更新"
        }

        val baseInfo = JSONObject()
            .put("title", normalizedTitle)
            .put("content", normalizedBody)
            .put("colorTitle", BRAND_COLOR)
            .put("type", 2)

        val hintInfo = JSONObject()
            .put("type", 1)
            .put("title", hintTitle)

        val identity = notificationKey?.takeIf(String::isNotBlank)
            ?: "$eventType|$normalizedTitle|$normalizedBody"
        val orderId = "rcoding_${eventType}_${stablePositiveHash(identity)}"
        val paramV2 = JSONObject()
            .put("protocol", 1)
            .put("business", "rcoding_task")
            .put("orderId", orderId)
            .put("sequence", 1)
            .put("enableFloat", true)
            .put("updatable", true)
            .put("ticker", hintTitle)
            .put("aodTitle", hintTitle)
            .put("baseInfo", baseInfo)
            .put("hintInfo", hintInfo)
            .put("param_island", buildIslandParams(hintTitle, normalizedTitle, normalizedBody))

        return JSONObject()
            .put("param_v2", paramV2)
            .toString()
    }

    private fun buildIslandParams(hintTitle: String, title: String, body: String): JSONObject {
        val primaryText = JSONObject()
            .put("frontTitle", hintTitle)
            .put("title", title)
            .put("content", body)
            .put("useHighLight", false)

        val secondaryText = JSONObject()
            .put("frontTitle", hintTitle)
            .put("title", hintTitle)
            .put("content", title)
            .put("useHighLight", false)

        val picInfo = JSONObject()
            .put("pic", ISLAND_PIC_KEY)

        val bigLeft = JSONObject()
            .put("type", 1)
            .put(ISLAND_TEXT_INFO_KEY, primaryText)
            .put(ISLAND_PIC_INFO_KEY, picInfo)

        val bigRight = JSONObject()
            .put("type", 1)
            .put(ISLAND_TEXT_INFO_KEY, secondaryText)
            .put(ISLAND_PIC_INFO_KEY, picInfo)

        // HyperOS OS3 的超级岛识别依赖 param_island。这里保留纯文本模板，
        // 避免引入远程图片或额外资源；系统不接受时仍会退回普通通知。
        return JSONObject()
            .put("islandProperty", 1)
            .put(
                "bigIslandArea",
                JSONObject()
                    .put("imageTextInfoLeft", bigLeft)
                    .put("imageTextInfoRight", bigRight),
            )
            .put(
                "smallIslandArea",
                JSONObject()
                    .put(ISLAND_PIC_INFO_KEY, picInfo),
            )
    }

    private fun attachIslandPictures(context: Context, notification: Notification) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return
        }
        val pictures = notification.extras.getBundle(FOCUS_PICS_KEY) ?: Bundle()
        pictures.putParcelable(
            ISLAND_PIC_KEY,
            Icon.createWithResource(context, R.drawable.ic_stat_rcoding),
        )
        notification.extras.putBundle(FOCUS_PICS_KEY, pictures)
    }

    private fun stablePositiveHash(value: String): Int {
        return value.hashCode() and Int.MAX_VALUE
    }

    private fun String.cleanFocusText(maxLength: Int): String {
        val normalized = trim()
            .replace(Regex("\\s+"), " ")
            .ifBlank { "rCoding" }
        if (normalized.length <= maxLength) {
            return normalized
        }
        return normalized.take(maxLength - 1) + "…"
    }
}
