package com.liuwei.remote_vibecoding_mobile.overlay

import android.animation.ValueAnimator
import android.content.Context
import android.database.ContentObserver
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.View
import android.view.ViewTreeObserver
import java.util.Locale

/** 原生悬浮头像与会话列表共享 5×5 像素规则，不依赖 Flutter 帧或面板重建。 */
internal class SessionOverlayPixelAvatarView(
    context: Context,
    seed: String,
    status: String,
    color: Int,
) : View(context) {
    private val cells = SessionOverlayPixelPattern.cells(seed, status)
    private val running = SessionOverlayPixelPattern.normalize(status) in setOf("running", "starting")
    private val paint = Paint().apply {
        this.color = color
        isAntiAlias = false
    }
    private val visibleRect = Rect()
    private var quarterTurn = 0
    private var scheduled = false
    private var observedTree: ViewTreeObserver? = null
    private val visibilityListener = ViewTreeObserver.OnGlobalLayoutListener { updateAnimation() }
    private val scrollListener = ViewTreeObserver.OnScrollChangedListener { updateAnimation() }
    private val animationSettingsObserver = object : ContentObserver(Handler(Looper.getMainLooper())) {
        override fun onChange(selfChange: Boolean) = updateAnimation()
    }
    private val tick = object : Runnable {
        override fun run() {
            scheduled = false
            if (!shouldAnimate()) {
                stopAnimation()
                return
            }
            quarterTurn = (quarterTurn + 1) % 4
            invalidate()
            scheduleStep()
        }
    }

    init {
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (!running) return
        observedTree = viewTreeObserver.also {
            // ScrollView 裁切不改变子 View 的 visibility，滚出可视区也必须停止调度。
            it.addOnGlobalLayoutListener(visibilityListener)
            it.addOnScrollChangedListener(scrollListener)
        }
        context.contentResolver.registerContentObserver(
            Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE),
            false,
            animationSettingsObserver,
        )
        updateAnimation()
    }

    override fun onDetachedFromWindow() {
        stopAnimation()
        if (running) {
            observedTree?.takeIf { it.isAlive }?.let {
                it.removeOnGlobalLayoutListener(visibilityListener)
                it.removeOnScrollChangedListener(scrollListener)
            }
            observedTree = null
            context.contentResolver.unregisterContentObserver(animationSettingsObserver)
        }
        super.onDetachedFromWindow()
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        // View 构造阶段也可能触发回调，挂载前不访问动画字段。
        if (isAttachedToWindow) updateAnimation()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (isAttachedToWindow) updateAnimation()
    }

    private fun shouldAnimate(): Boolean {
        if (!running || !isAttachedToWindow || windowVisibility != VISIBLE || !isShown) return false
        if (!getGlobalVisibleRect(visibleRect)) return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ValueAnimator.areAnimatorsEnabled()
        } else {
            Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
        }
    }

    private fun updateAnimation() {
        if (shouldAnimate()) scheduleStep() else stopAnimation()
    }

    private fun scheduleStep() {
        if (scheduled) return
        scheduled = true
        // 对齐 Flutter 的 1200ms 四步旋转；只重绘头像，不使用每帧回调或重建面板。
        postDelayed(tick, 300L)
    }

    private fun stopAnimation() {
        removeCallbacks(tick)
        scheduled = false
        if (quarterTurn != 0) {
            quarterTurn = 0
            invalidate()
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val scale = minOf(width, height) / 18f
        canvas.save()
        canvas.rotate(quarterTurn * 90f, width / 2f, height / 2f)
        canvas.translate((width - 18f * scale) / 2f, (height - 18f * scale) / 2f)
        for (index in cells.indices) {
            if (!cells[index]) continue
            val x = (2f + index % 5 * 3f) * scale
            val y = (2f + index / 5 * 3f) * scale
            canvas.drawRect(x, y, x + 2f * scale, y + 2f * scale, paint)
        }
        canvas.restore()
    }
}

internal object SessionOverlayPixelPattern {
    fun normalize(status: String): String = status.trim().lowercase(Locale.ROOT).replace('_', '-')

    fun cells(seed: String, status: String): BooleanArray {
        return when (normalize(status)) {
            "failed" -> BooleanArray(25) { index -> index / 5 == index % 5 || index / 5 + index % 5 == 4 }
            "cancelled", "interrupted" -> BooleanArray(25) { index -> index % 5 == 1 || index % 5 == 3 }
            // completed 在列表中可隐藏，但悬浮入口必须保留稳定头像，不能留下空白气泡。
            else -> mirroredCells(seed)
        }
    }

    private fun mirroredCells(seed: String): BooleanArray {
        var hash = 0x811c9dc5L
        // Kotlin Char 与 Dart codeUnits 同为 UTF-16，非 BMP 字符也沿用相同 seed 运算。
        for (codeUnit in seed) {
            hash = ((hash xor codeUnit.code.toLong()) * 0x01000193L) and 0x7fffffffL
        }
        val cells = BooleanArray(25)
        for (y in 0 until 5) {
            for (x in 0 until 3) {
                val filled = ((hash shr (y * 3 + x)) and 1L) == 1L || (x == 1 && y == 2)
                if (filled) {
                    cells[y * 5 + x] = true
                    cells[y * 5 + 4 - x] = true
                }
            }
        }
        return cells
    }
}
