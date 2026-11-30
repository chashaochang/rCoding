import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/token_usage_dashboard.dart';
import '../theme/app_theme_tokens.dart';
import 'token_usage_drawer_summary.dart';

class TokenUsageBreakdownChart extends StatelessWidget {
  const TokenUsageBreakdownChart({super.key, required this.data});

  final TokenUsageBreakdownModel data;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final items = [
      _BreakdownItem(context.tr('输入'), data.inputTokens, tokens.primary),
      _BreakdownItem(
        context.tr('缓存输入'),
        data.cachedInputTokens,
        tokens.success,
      ),
      _BreakdownItem(context.tr('输出'), data.outputTokens, tokens.warning),
      _BreakdownItem(
        context.tr('推理输出'),
        data.reasoningOutputTokens,
        tokens.accent,
      ),
    ];
    final total = items.fold<int>(0, (sum, item) => sum + item.value);
    final reduceMotion =
        MediaQuery.maybeDisableAnimationsOf(context) ?? false;

    return RepaintBoundary(
      child: LayoutBuilder(
        builder: (context, constraints) {
          final compact =
              constraints.maxWidth < 420 ||
              MediaQuery.textScalerOf(context).scale(1) > 1.25;
          final chart = TweenAnimationBuilder<double>(
            duration: reduceMotion
                ? Duration.zero
                : const Duration(milliseconds: 250),
            tween: Tween(begin: 0, end: 1),
            builder: (context, progress, _) => SizedBox.square(
              dimension: compact ? 132 : 148,
              child: CustomPaint(
                painter: _BreakdownRingPainter(
                  items: items,
                  total: total,
                  progress: progress,
                  trackColor: tokens.border,
                  textColor: tokens.textPrimary,
                  mutedColor: tokens.textMuted,
                  emptyLabel: context.tr('暂无消耗'),
                  totalLabel: context.tr('总量'),
                  textDirection: Directionality.of(context),
                  fontFamily: Theme.of(
                    context,
                  ).textTheme.bodyMedium?.fontFamily,
                ),
              ),
            ),
          );
          final legend = Expanded(
            child: _BreakdownLegend(items: items, total: total),
          );
          if (compact) {
            return Column(
              children: [
                chart,
                const SizedBox(height: 12),
                Row(children: [legend]),
              ],
            );
          }
          return Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [chart, const SizedBox(width: 20), legend],
          );
        },
      ),
    );
  }
}

class _BreakdownLegend extends StatelessWidget {
  const _BreakdownLegend({required this.items, required this.total});
  final List<_BreakdownItem> items;
  final int total;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: items
          .map((item) {
            final percent = total <= 0 ? 0 : item.value * 100 / total;
            final percentLabel = total <= 0
                ? '0%'
                : '${percent.toStringAsFixed(percent >= 10 ? 0 : 1)}%';
            return Container(
              constraints: const BoxConstraints(minHeight: 48),
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Row(
                children: [
                  Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      color: item.color,
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(child: Text(item.label)),
                  const SizedBox(width: 16),
                  Flexible(
                    child: Wrap(
                      spacing: 12,
                      runSpacing: 4,
                      alignment: WrapAlignment.end,
                      children: [
                        Text(percentLabel),
                        Text(
                          formatTokenCount(item.value),
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            );
          })
          .toList(growable: false),
    );
  }
}

class _BreakdownRingPainter extends CustomPainter {
  const _BreakdownRingPainter({
    required this.items,
    required this.total,
    required this.progress,
    required this.trackColor,
    required this.textColor,
    required this.mutedColor,
    required this.emptyLabel,
    required this.totalLabel,
    required this.textDirection,
    required this.fontFamily,
  });

  final List<_BreakdownItem> items;
  final int total;
  final double progress;
  final Color trackColor;
  final Color textColor;
  final Color mutedColor;
  final String emptyLabel;
  final String totalLabel;
  final TextDirection textDirection;
  final String? fontFamily;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final radius = math.min(size.width, size.height) / 2 - 10;
    final rect = Rect.fromCircle(center: center, radius: radius);
    const strokeWidth = 16.0;
    final basePaint = Paint()
      ..color = trackColor.withValues(alpha: 0.55)
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth;
    canvas.drawCircle(center, radius, basePaint);

    if (total > 0) {
      var start = -math.pi / 2;
      for (final item in items) {
        if (item.value <= 0) continue;
        final sweep = item.value / total * math.pi * 2 * progress;
        canvas.drawArc(
          rect,
          start,
          math.max(0, sweep - 0.025),
          false,
          Paint()
            ..color = item.color
            ..style = PaintingStyle.stroke
            ..strokeCap = StrokeCap.butt
            ..strokeWidth = strokeWidth,
        );
        start += sweep;
      }
    }

    final valuePainter = _textPainter(
      total == 0 ? '0' : formatTokenCount(total),
      20,
      textColor,
      FontWeight.w800,
    );
    final labelPainter = _textPainter(
      total == 0 ? emptyLabel : totalLabel,
      11,
      mutedColor,
    );
    valuePainter.paint(
      canvas,
      Offset(
        center.dx - valuePainter.width / 2,
        center.dy - valuePainter.height,
      ),
    );
    labelPainter.paint(
      canvas,
      Offset(center.dx - labelPainter.width / 2, center.dy + 4),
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
  bool shouldRepaint(covariant _BreakdownRingPainter oldDelegate) {
    return oldDelegate.total != total ||
        oldDelegate.progress != progress ||
        oldDelegate.items != items ||
        oldDelegate.trackColor != trackColor ||
        oldDelegate.textColor != textColor ||
        oldDelegate.emptyLabel != emptyLabel ||
        oldDelegate.totalLabel != totalLabel ||
        oldDelegate.textDirection != textDirection ||
        oldDelegate.fontFamily != fontFamily;
  }
}

class _BreakdownItem {
  const _BreakdownItem(this.label, this.value, this.color);
  final String label;
  final int value;
  final Color color;
}
