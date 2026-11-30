package com.liuwei.remote_vibecoding_mobile.background

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundAlertPolicyTest {
    @Test
    fun `待处理从有到无时撤销旧提醒`() {
        assertTrue(shouldDismissPendingAlert(previousPendingTotal = 2, currentPendingTotal = 0))
    }

    @Test
    fun `仍有待处理或原本为空时不撤销提醒`() {
        assertFalse(shouldDismissPendingAlert(previousPendingTotal = 2, currentPendingTotal = 1))
        assertFalse(shouldDismissPendingAlert(previousPendingTotal = 0, currentPendingTotal = 0))
    }
}
