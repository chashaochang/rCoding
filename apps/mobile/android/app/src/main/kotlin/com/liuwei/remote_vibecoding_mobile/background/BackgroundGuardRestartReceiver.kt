package com.liuwei.remote_vibecoding_mobile.background

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BackgroundGuardRestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        when (intent?.action) {
            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED,
            ACTION_QUICKBOOT_POWERON -> BackgroundGuardService.recoverIfEnabled(context.applicationContext)
        }
    }

    companion object {
        private const val ACTION_QUICKBOOT_POWERON = "android.intent.action.QUICKBOOT_POWERON"
    }
}
