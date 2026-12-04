import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_theme_tokens.dart';

/// rCoding 的代码绘制品牌标志，避免为不同分辨率维护额外位图资源。
class AppBrandMark extends StatelessWidget {
  const AppBrandMark({
    super.key,
    this.size = 48,
    this.showSurface = true,
    this.semanticLabel = 'rCoding',
  });

  final double size;
  final bool showSurface;
  final String semanticLabel;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final radius = size * 0.28;
    return Semantics(
      container: true,
      image: true,
      label: semanticLabel,
      child: ExcludeSemantics(
        child: RepaintBoundary(
          child: SizedBox.square(
            dimension: size,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: showSurface ? tokens.surfaceRaised : Colors.transparent,
                borderRadius: BorderRadius.circular(radius),
                border: showSurface
                    ? Border.all(color: tokens.border.withValues(alpha: 0.7))
                    : null,
                boxShadow: showSurface
                    ? [
                        BoxShadow(
                          color: tokens.shadow.withValues(alpha: 0.1),
                          blurRadius: size * 0.2,
                          offset: Offset(0, size * 0.08),
                        ),
                      ]
                    : null,
              ),
              child: Padding(
                padding: EdgeInsets.all(size * 0.16),
                child: CustomPaint(
                  painter: _AppBrandMarkPainter(
                    primary: tokens.primary,
                    ink: tokens.textPrimary,
                    cutout: showSurface
                        ? tokens.surfaceRaised
                        : tokens.pageBackground,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _AppBrandMarkPainter extends CustomPainter {
  const _AppBrandMarkPainter({
    required this.primary,
    required this.ink,
    required this.cutout,
  });

  final Color primary;
  final Color ink;
  final Color cutout;

  @override
  void paint(Canvas canvas, Size size) {
    final scale = size.shortestSide / 100;
    canvas.save();
    canvas.scale(scale, scale);

    final inkPaint = Paint()
      ..color = ink
      ..style = PaintingStyle.stroke
      ..strokeWidth = 14
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final stem = Path()
      ..moveTo(24, 76)
      ..lineTo(24, 47)
      ..cubicTo(24, 34, 34, 26, 48, 26);
    canvas.drawPath(stem, inkPaint);

    final primaryPaint = Paint()
      ..color = primary
      ..style = PaintingStyle.stroke
      ..strokeWidth = 14
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(
      const Rect.fromLTWH(38, 22, 48, 48),
      math.pi * 0.23,
      math.pi * 1.54,
      false,
      primaryPaint,
    );

    // 用表面色收口中心，让标志在浅色和深色主题中都保持清晰留白。
    canvas.drawCircle(const Offset(62, 46), 12, Paint()..color = cutout);
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _AppBrandMarkPainter oldDelegate) {
    return oldDelegate.primary != primary ||
        oldDelegate.ink != ink ||
        oldDelegate.cutout != cutout;
  }
}
