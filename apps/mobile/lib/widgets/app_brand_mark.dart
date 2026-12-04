import 'package:flutter/material.dart';

import '../theme/app_theme_tokens.dart';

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
    return Semantics(
      container: true,
      image: true,
      label: semanticLabel,
      child: ExcludeSemantics(
        child: RepaintBoundary(
          child: SizedBox.square(
            dimension: size,
            child: CustomPaint(
              painter: _AppBrandMarkPainter(
                showSurface: showSurface,
                accent: showSurface ? const Color(0xff76edbd) : tokens.primary,
                ink: showSurface ? const Color(0xfffff7e6) : tokens.textPrimary,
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
    required this.showSurface,
    required this.accent,
    required this.ink,
  });

  final bool showSurface;
  final Color accent;
  final Color ink;

  @override
  void paint(Canvas canvas, Size size) {
    const bounds = Rect.fromLTWH(0, 0, 128, 128);
    final scale = size.shortestSide / bounds.width;
    canvas.save();
    canvas.scale(scale, scale);

    if (showSurface) {
      canvas.drawRRect(
        RRect.fromRectAndRadius(bounds, const Radius.circular(23)),
        Paint()
          ..shader = const LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [Color(0xff303e43), Color(0xff121c24)],
          ).createShader(bounds),
      );
      canvas.drawRRect(
        RRect.fromRectAndRadius(bounds.deflate(2), const Radius.circular(21)),
        Paint()
          ..color = const Color(0x2eb1d4cc)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );
    }

    final r = Path()
      ..moveTo(26, 91)
      ..lineTo(26, 56)
      ..moveTo(26, 69)
      ..cubicTo(26, 61, 32, 56, 39, 56);
    final c = Path()
      ..moveTo(98, 45)
      ..cubicTo(93, 40, 87, 37, 80, 37)
      ..cubicTo(64, 37, 54, 49, 54, 65)
      ..cubicTo(54, 81, 64, 93, 80, 93)
      ..cubicTo(87, 93, 93, 90, 98, 85);
    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round;
    canvas.drawPath(r, stroke..color = accent..strokeWidth = 10);
    canvas.drawPath(c, stroke..color = ink..strokeWidth = 11);
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _AppBrandMarkPainter oldDelegate) {
    return oldDelegate.showSurface != showSurface ||
        oldDelegate.accent != accent ||
        oldDelegate.ink != ink;
  }
}
