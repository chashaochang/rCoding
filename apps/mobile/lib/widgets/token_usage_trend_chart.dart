import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_theme_tokens.dart';
import 'token_usage_drawer_summary.dart';

class TokenUsageTrendChart extends StatefulWidget {
  const TokenUsageTrendChart({
    super.key,
    required this.points,
    this.detailed = false,
  });

  final List<TokenUsageTrendPointModel> points;
  final bool detailed;

  @override
  State<TokenUsageTrendChart> createState() => _TokenUsageTrendChartState();
}

class _TokenUsageTrendChartState extends State<TokenUsageTrendChart> {
  int? _selectedIndex;
  Timer? _clearTimer;

  @override
  void didUpdateWidget(covariant TokenUsageTrendChart oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!listEquals(oldWidget.points, widget.points)) {
      _selectedIndex = null;
      _clearTimer?.cancel();
    }
  }

  @override
  void dispose() {
    _clearTimer?.cancel();
    super.dispose();
  }

  void _selectAt(double dx, double width) {
    if (widget.points.isEmpty || width <= 0) return;
    final index = widget.points.length == 1
        ? 0
        : ((dx / width) * (widget.points.length - 1)).round().clamp(
            0,
            widget.points.length - 1,
          );
    if (_selectedIndex != index) setState(() => _selectedIndex = index);
    _clearTimer?.cancel();
  }

  void _scheduleClear() {
    _clearTimer?.cancel();
    _clearTimer = Timer(const Duration(milliseconds: 1500), () {
      if (mounted) setState(() => _selectedIndex = null);
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final reduceMotion =
        MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    return RepaintBoundary(
      child: TweenAnimationBuilder<double>(
        key: ValueKey(widget.points.map((point) => point.tokens).join(',')),
        duration: reduceMotion
            ? Duration.zero
            : const Duration(milliseconds: 250),
        tween: Tween(begin: 0, end: 1),
        builder: (context, progress, _) {
          return LayoutBuilder(
            builder: (context, constraints) {
              return GestureDetector(
                behavior: HitTestBehavior.opaque,
                onHorizontalDragStart: (details) =>
                    _selectAt(details.localPosition.dx, constraints.maxWidth),
                onHorizontalDragUpdate: (details) =>
                    _selectAt(details.localPosition.dx, constraints.maxWidth),
                onHorizontalDragEnd: (_) => _scheduleClear(),
                onTapDown: (details) =>
                    _selectAt(details.localPosition.dx, constraints.maxWidth),
                onTapUp: (_) => _scheduleClear(),
                child: Semantics(
                  label: context.tr('Token 消耗趋势'),
                  child: SizedBox(
                    height: 190,
                    width: double.infinity,
                    child: CustomPaint(
                      painter: _TokenTrendPainter(
                        points: widget.points,
                        detailed: widget.detailed,
                        selectedIndex: _selectedIndex,
                        progress: progress,
                        lineColor: tokens.primary,
                        fillColor: tokens.primarySoft,
                        gridColor: tokens.border,
                        textColor: tokens.textMuted,
                        surfaceColor: tokens.surface,
                        emptyLabel: context.tr('暂无趋势数据'),
                        textDirection: Directionality.of(context),
                        fontFamily: Theme.of(
                          context,
                        ).textTheme.bodyMedium?.fontFamily,
                      ),
                    ),
                  ),
                ),
              );
            },
          );
        },
      ),
    );
  }
}

class _TokenTrendPainter extends CustomPainter {
  const _TokenTrendPainter({
    required this.points,
    required this.detailed,
    required this.selectedIndex,
    required this.progress,
    required this.lineColor,
    required this.fillColor,
    required this.gridColor,
    required this.textColor,
    required this.surfaceColor,
    required this.emptyLabel,
    required this.textDirection,
    required this.fontFamily,
  });

  final List<TokenUsageTrendPointModel> points;
  final bool detailed;
  final int? selectedIndex;
  final double progress;
  final Color lineColor;
  final Color fillColor;
  final Color gridColor;
  final Color textColor;
  final Color surfaceColor;
  final String emptyLabel;
  final TextDirection textDirection;
  final String? fontFamily;

  static const _chartTop = 30.0;
  static const _chartBottom = 28.0;
  static const _horizontalPadding = 8.0;

  @override
  void paint(Canvas canvas, Size size) {
    final chartHeight = size.height - _chartTop - _chartBottom;
    final chartWidth = size.width - _horizontalPadding * 2;
    final gridPaint = Paint()..color = gridColor.withValues(alpha: 0.42);
    for (var index = 0; index < 4; index += 1) {
      final y = _chartTop + chartHeight * index / 3;
      canvas.drawLine(
        Offset(_horizontalPadding, y),
        Offset(size.width - _horizontalPadding, y),
        gridPaint,
      );
    }
    if (points.isEmpty) {
      _drawCenteredText(canvas, size, emptyLabel);
      return;
    }

    final values = points.map((point) => point.tokens).toList(growable: false);
    final maxValue = math.max(1, values.reduce(math.max));
    final offsets = <Offset>[];
    for (var index = 0; index < values.length; index += 1) {
      final x = values.length == 1
          ? size.width / 2
          : _horizontalPadding + chartWidth * index / (values.length - 1);
      final normalized = (values[index] / maxValue) * progress;
      final y = _chartTop + chartHeight - normalized * (chartHeight - 6);
      offsets.add(Offset(x, y));
    }

    if (detailed) {
      _drawStackedBars(canvas, chartHeight, chartWidth, maxValue);
      _drawAxisLabels(canvas, size, points);
      return;
    }
    final line = Path()..moveTo(offsets.first.dx, offsets.first.dy);
    for (final offset in offsets.skip(1)) {
      line.lineTo(offset.dx, offset.dy);
    }
    final fill = Path.from(line)
      ..lineTo(offsets.last.dx, _chartTop + chartHeight)
      ..lineTo(offsets.first.dx, _chartTop + chartHeight)
      ..close();
    canvas.drawPath(fill, Paint()..color = fillColor.withValues(alpha: 0.42));
    canvas.drawPath(
      line,
      Paint()
        ..color = lineColor
        ..strokeWidth = 2.5
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );

    _drawAxisLabels(canvas, size, points);
    final peakIndex = values.indexOf(maxValue);
    final highlightedIndex = selectedIndex ?? peakIndex;
    _drawHighlight(
      canvas,
      size,
      offsets[highlightedIndex],
      points[highlightedIndex],
    );
  }

  void _drawStackedBars(
    Canvas canvas,
    double chartHeight,
    double chartWidth,
    int maxValue,
  ) {
    final barWidth = math.min(
      18.0,
      chartWidth / math.max(1, points.length) * 0.62,
    );
    for (var index = 0; index < points.length; index += 1) {
      final point = points[index];
      final x = points.length == 1
          ? chartWidth / 2 + _horizontalPadding
          : _horizontalPadding + chartWidth * index / (points.length - 1);
      var bottom = _chartTop + chartHeight;
      final segments = [
        (math.max(0, point.inputTokens - point.cachedInputTokens), lineColor),
        (point.cachedInputTokens, const Color(0xFF2E9D67)),
        (point.outputTokens, const Color(0xFFD8872E)),
      ];
      for (final segment in segments) {
        final height = segment.$1 / maxValue * (chartHeight - 6) * progress;
        if (height <= 0) continue;
        canvas.drawRect(
          Rect.fromLTWH(x - barWidth / 2, bottom - height, barWidth, height),
          Paint()..color = segment.$2,
        );
        bottom -= height;
      }
    }
  }

  void _drawAxisLabels(
    Canvas canvas,
    Size size,
    List<TokenUsageTrendPointModel> values,
  ) {
    final indices = values.length <= 3
        ? List.generate(values.length, (index) => index)
        : [0, (values.length - 1) ~/ 2, values.length - 1];
    for (final index in indices) {
      final painter = _textPainter(values[index].label, 11, textColor);
      final x = values.length == 1
          ? (size.width - painter.width) / 2
          : _horizontalPadding +
                (size.width - _horizontalPadding * 2) *
                    index /
                    (values.length - 1) -
                painter.width / 2;
      painter.paint(
        canvas,
        Offset(x.clamp(0, size.width - painter.width), size.height - 20),
      );
    }
  }

  void _drawHighlight(
    Canvas canvas,
    Size size,
    Offset point,
    TokenUsageTrendPointModel value,
  ) {
    canvas.drawCircle(point, 5, Paint()..color = surfaceColor);
    canvas.drawCircle(
      point,
      4,
      Paint()
        ..color = lineColor
        ..style = PaintingStyle.fill,
    );
    final label = '${value.label}  ${formatTokenCount(value.tokens)}';
    final text = _textPainter(label, 12, lineColor, FontWeight.w700);
    const padding = 7.0;
    final bubbleWidth = text.width + padding * 2;
    final bubbleHeight = text.height + padding * 2;
    final left = (point.dx - bubbleWidth / 2).clamp(
      0.0,
      size.width - bubbleWidth,
    );
    final top = math.max(0.0, point.dy - bubbleHeight - 10);
    final rect = RRect.fromRectAndRadius(
      Rect.fromLTWH(left, top, bubbleWidth, bubbleHeight),
      const Radius.circular(6),
    );
    canvas.drawRRect(rect, Paint()..color = surfaceColor);
    canvas.drawRRect(
      rect,
      Paint()
        ..color = gridColor
        ..style = PaintingStyle.stroke,
    );
    text.paint(canvas, Offset(left + padding, top + padding));
  }

  void _drawCenteredText(Canvas canvas, Size size, String value) {
    final painter = _textPainter(value, 13, textColor);
    painter.paint(
      canvas,
      Offset(
        (size.width - painter.width) / 2,
        (size.height - painter.height) / 2,
      ),
    );
  }

  TextPainter _textPainter(
    String text,
    double fontSize,
    Color color, [
    FontWeight fontWeight = FontWeight.w400,
  ]) {
    return TextPainter(
      text: TextSpan(
        text: text,
        style: TextStyle(
          fontFamily: fontFamily,
          fontSize: fontSize,
          color: color,
          fontWeight: fontWeight,
        ),
      ),
      textDirection: textDirection,
      maxLines: 1,
    )..layout();
  }

  @override
  bool shouldRepaint(covariant _TokenTrendPainter oldDelegate) {
    return !listEquals(oldDelegate.points, points) ||
        oldDelegate.selectedIndex != selectedIndex ||
        oldDelegate.detailed != detailed ||
        oldDelegate.progress != progress ||
        oldDelegate.lineColor != lineColor ||
        oldDelegate.gridColor != gridColor ||
        oldDelegate.surfaceColor != surfaceColor ||
        oldDelegate.emptyLabel != emptyLabel ||
        oldDelegate.textDirection != textDirection ||
        oldDelegate.fontFamily != fontFamily;
  }
}
