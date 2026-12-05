package org.rcoding.mobile.background

internal fun shouldDismissPendingAlert(
    previousPendingTotal: Int,
    currentPendingTotal: Int,
): Boolean = previousPendingTotal > 0 && currentPendingTotal <= 0
