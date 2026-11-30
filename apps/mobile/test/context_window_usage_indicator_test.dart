import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/context_window_usage_indicator.dart';

void main() {
  test('上下文占用率使用最新快照并限制在有效范围', () {
    expect(
      contextWindowUsagePercent(usedTokens: 42000, contextWindowTokens: 100000),
      42,
    );
    expect(
      contextWindowUsagePercent(usedTokens: 59500, contextWindowTokens: 100000),
      60,
    );
    expect(
      contextWindowUsagePercent(usedTokens: 17525, contextWindowTokens: 262144),
      7,
    );
    expect(
      contextWindowUsagePercent(
        usedTokens: 120000,
        contextWindowTokens: 100000,
      ),
      100,
    );
    expect(
      contextWindowUsagePercent(usedTokens: 0, contextWindowTokens: 100000),
      isNull,
    );
    expect(
      contextWindowUsagePercent(usedTokens: null, contextWindowTokens: 262144),
      isNull,
    );
    expect(
      contextWindowUsagePercent(usedTokens: 42000, contextWindowTokens: 0),
      isNull,
    );
  });

  test('上下文占用颜色按绿色琥珀色红色分档', () {
    const tokens = AppThemeTokens.professionalLight;
    expect(contextWindowUsageColor(tokens, 59), tokens.success);
    expect(contextWindowUsageColor(tokens, 60), tokens.warning);
    expect(contextWindowUsageColor(tokens, 79), tokens.warning);
    expect(contextWindowUsageColor(tokens, 80), tokens.danger);
  });

  testWidgets('圆环进度图标保持固定视觉尺寸', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Center(
            child: ContextWindowUsageIndicator(percentage: 42, size: 16),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final indicator = find.byKey(
      const ValueKey('context-window-usage-indicator'),
    );
    expect(indicator, findsOneWidget);
    expect(tester.getSize(indicator), const Size.square(16));
    final customPaint = tester.widget<CustomPaint>(
      find.descendant(of: indicator, matching: find.byType(CustomPaint)),
    );
    expect(customPaint.painter.runtimeType.toString(), '_ContextRingPainter');
    expect(tester.takeException(), isNull);
  });
}
