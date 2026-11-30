package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.Context
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.FrameLayout

internal class SessionOverlayLongPressLayout(
    context: Context,
    private val onInteractionStart: () -> Unit,
    private val onInteractionEnd: () -> Unit,
    private val onDragStart: (rawX: Float, rawY: Float) -> Unit,
    private val onDragMove: (rawX: Float, rawY: Float) -> Unit,
    private val onDragEnd: (rawX: Float, rawY: Float, cancelled: Boolean) -> Unit,
    private val onOutsideTouch: () -> Unit,
) : FrameLayout(context) {
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val longPressTimeout = ViewConfiguration.getLongPressTimeout().toLong()

    private var trackingGesture = false
    private var dragging = false
    private var gestureSuppressed = false
    private var childScrollActive = false
    private var childGestureCancelled = false
    private var downRawX = 0f
    private var downRawY = 0f
    private var lastRawX = 0f
    private var lastRawY = 0f
    private var downEvent: MotionEvent? = null

    private val longPressRunnable = Runnable {
        if (
            !trackingGesture || dragging || gestureSuppressed || childScrollActive ||
            !isAttachedToWindow
        ) {
            return@Runnable
        }
        dragging = true
        sendCancelToChildren()
        parent?.requestDisallowInterceptTouchEvent(true)
        performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
        onDragStart(downRawX, downRawY)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_OUTSIDE) {
            onOutsideTouch()
            return false
        }

        return when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                beginGesture(event)
                super.dispatchTouchEvent(event)
            }
            MotionEvent.ACTION_MOVE -> handleMove(event)
            MotionEvent.ACTION_UP -> handleUp(event)
            MotionEvent.ACTION_CANCEL -> handleCancel(event)
            MotionEvent.ACTION_POINTER_DOWN -> {
                when {
                    dragging -> true
                    trackingGesture -> {
                        suppressGesture()
                        true
                    }
                    else -> super.dispatchTouchEvent(event)
                }
            }
            else -> if (dragging || gestureSuppressed) {
                true
            } else {
                super.dispatchTouchEvent(event)
            }
        }
    }

    override fun onDetachedFromWindow() {
        clearGestureState()
        super.onDetachedFromWindow()
    }

    private fun beginGesture(event: MotionEvent) {
        clearGestureState()
        trackingGesture = true
        downRawX = event.rawX
        downRawY = event.rawY
        lastRawX = event.rawX
        lastRawY = event.rawY
        downEvent = MotionEvent.obtain(event)
        onInteractionStart()
        postDelayed(longPressRunnable, longPressTimeout)
    }

    private fun handleMove(event: MotionEvent): Boolean {
        lastRawX = event.rawX
        lastRawY = event.rawY
        if (dragging) {
            onDragMove(lastRawX, lastRawY)
            return true
        }
        if (gestureSuppressed) {
            return true
        }
        if (childScrollActive) {
            return super.dispatchTouchEvent(event)
        }
        if (
            trackingGesture && SessionOverlayPolicy.exceedsTouchSlop(
                deltaX = lastRawX - downRawX,
                deltaY = lastRawY - downRawY,
                touchSlop = touchSlop,
            )
        ) {
            // 普通滑动交给面板内的 ScrollView；只有长按成立后才移动整个窗口。
            childScrollActive = true
            trackingGesture = false
            removeCallbacks(longPressRunnable)
            return super.dispatchTouchEvent(event)
        }
        return super.dispatchTouchEvent(event)
    }

    private fun handleUp(event: MotionEvent): Boolean {
        lastRawX = event.rawX
        lastRawY = event.rawY
        removeCallbacks(longPressRunnable)
        if (dragging) {
            val endRawX = lastRawX
            val endRawY = lastRawY
            clearGestureState()
            onDragEnd(endRawX, endRawY, false)
            onInteractionEnd()
            return true
        }
        if (gestureSuppressed) {
            clearGestureState()
            onInteractionEnd()
            return true
        }

        val handled = super.dispatchTouchEvent(event)
        clearGestureState()
        onInteractionEnd()
        return handled
    }

    private fun handleCancel(event: MotionEvent): Boolean {
        lastRawX = event.rawX
        lastRawY = event.rawY
        removeCallbacks(longPressRunnable)
        if (dragging) {
            val endRawX = lastRawX
            val endRawY = lastRawY
            clearGestureState()
            onDragEnd(endRawX, endRawY, true)
            onInteractionEnd()
            return true
        }
        if (gestureSuppressed) {
            clearGestureState()
            onInteractionEnd()
            return true
        }

        val handled = super.dispatchTouchEvent(event)
        clearGestureState()
        onInteractionEnd()
        return handled
    }

    private fun suppressGesture() {
        gestureSuppressed = true
        removeCallbacks(longPressRunnable)
        sendCancelToChildren()
    }

    private fun sendCancelToChildren() {
        if (childGestureCancelled) {
            return
        }
        val source = downEvent ?: return
        val cancelEvent = MotionEvent.obtain(source).apply {
            action = MotionEvent.ACTION_CANCEL
        }
        super.dispatchTouchEvent(cancelEvent)
        cancelEvent.recycle()
        childGestureCancelled = true
    }

    private fun clearGestureState() {
        removeCallbacks(longPressRunnable)
        parent?.requestDisallowInterceptTouchEvent(false)
        downEvent?.recycle()
        downEvent = null
        trackingGesture = false
        dragging = false
        gestureSuppressed = false
        childScrollActive = false
        childGestureCancelled = false
    }
}
