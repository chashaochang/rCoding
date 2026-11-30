import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_theme_tokens.dart';

int? contextWindowUsagePercent({
  required int? usedTokens,
  required int contextWindowTokens,
}) {
  if (usedTokens == null || usedTokens <= 0 || contextWindowTokens <= 0) {
    return null;
  }
  return ((usedTokens * 100) / contextWindowTokens).round().clamp(0, 100);
}

Color contextWindowUsageColor(AppThemeTokens tokens, int percentage) {
  if (percentage >= 80) {
    return tokens.danger;
  }
  if (percentage >= 60) {
    return tokens.warning;
  }
  return tokens.success;
}

class ContextWindowUsageIndicator extends StatefulWidget {
  const ContextWindowUsageIndicator({
    super.key,
    required this.percentage,
    this.size = 16,
  });

  final int percentage;
  final double size;

  @override
  State<ContextWindowUsageIndicator> createState() =>
      _ContextWindowUsageIndicatorState();
}

class _ContextWindowUsageIndicatorState
    extends State<ContextWindowUsageIndicator>
    with SingleTickerProviderStateMixin {
  static const Duration _progressDuration = Duration(milliseconds: 450);

  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: _progressDuration,
  );
  Animation<double> _progress = const AlwaysStoppedAnimation(0);
  bool _initialized = false;

  double get _targetProgress => widget.percentage.clamp(0, 100) / 100;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_initialized) {
      _initialized = true;
      _animateTo(_targetProgress);
    }
  }

  @override
  void didUpdateWidget(covariant ContextWindowUsageIndicator oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.percentage != widget.percentage) {
      _animateTo(_targetProgress);
    }
  }

  void _animateTo(double target) {
    final current = _progress.value;
    _controller.stop();
    final disableAnimations =
        MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    if (disableAnimations) {
      _progress = AlwaysStoppedAnimation(target);
      return;
    }
    _progress = Tween<double>(
      begin: current,
      end: target,
    ).animate(CurvedAnimation(parent: _controller, curve: Curves.easeOutCubic));
    _controller.forward(from: 0);
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final fillColor = contextWindowUsageColor(tokens, widget.percentage);
    return ExcludeSemantics(
      child: SizedBox.square(
        key: const ValueKey('context-window-usage-indicator'),
        dimension: widget.size,
        child: AnimatedBuilder(
          animation: _progress,
          builder: (context, _) => CustomPaint(
            painter: _ContextRingPainter(
              fraction: _progress.value,
              progressColor: fillColor,
              trackColor: tokens.border,
            ),
          ),
        ),
      ),
    );
  }
}

class _ContextRingPainter extends CustomPainter {
  const _ContextRingPainter({
    required this.fraction,
    required this.progressColor,
    required this.trackColor,
  });

  final double fraction;
  final Color progressColor;
  final Color trackColor;

  @override
  void paint(Canvas canvas, Size size) {
    final diameter = math.min(size.width, size.height);
    const trackStrokeWidth = 1.4;
    const progressStrokeWidth = 2.0;
    final ringRect = Rect.fromCircle(
      center: Offset(size.width / 2, size.height / 2),
      radius: (diameter - progressStrokeWidth) / 2,
    );

    canvas.drawOval(
      ringRect,
      Paint()
        ..color = trackColor
        ..style = PaintingStyle.stroke
        ..strokeWidth = trackStrokeWidth
        ..isAntiAlias = true,
    );

    final normalizedProgress = fraction.clamp(0.0, 1.0);
    if (normalizedProgress <= 0) {
      return;
    }
    canvas.drawArc(
      ringRect,
      -math.pi / 2,
      math.pi * 2 * normalizedProgress,
      false,
      Paint()
        ..color = progressColor
        ..style = PaintingStyle.stroke
        ..strokeWidth = progressStrokeWidth
        ..strokeCap = StrokeCap.round
        ..isAntiAlias = true,
    );
  }

  @override
  bool shouldRepaint(covariant _ContextRingPainter oldDelegate) {
    return oldDelegate.fraction != fraction ||
        oldDelegate.progressColor != progressColor ||
        oldDelegate.trackColor != trackColor;
  }
}
