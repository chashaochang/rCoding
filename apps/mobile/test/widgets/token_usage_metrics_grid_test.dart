import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_metrics_grid.dart';

void main() {
  testWidgets('常规手机使用三列两行展示六项指标', (tester) async {
    const metrics = TokenUsageMetricsModel(
      activeSessions: 12,
      averageTokensPerSession: 22000,
      medianTokensPerSession: 18000,
      peakLabel: '16:00',
      peakTokens: 38000,
      effectiveTokens: 88000,
      cacheHitRate: 63,
      outputRate: 8,
      topThreeRate: 52,
    );
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 390,
            child: TokenUsageMetricsGrid(metrics: metrics),
          ),
        ),
      ),
    );
    expect(find.text('活跃会话'), findsOneWidget);
    expect(find.text('平均每会话'), findsOneWidget);
    expect(find.text('峰值时段'), findsOneWidget);
    expect(find.text('单会话中位数'), findsOneWidget);
    expect(find.text('有效 Token'), findsNothing);
    expect(find.text('缓存命中'), findsOneWidget);
    expect(find.text('输出占比'), findsOneWidget);
    expect(find.text('当前周期'), findsNothing);
    expect(find.text('扣除缓存'), findsNothing);

    final first = tester.getTopLeft(find.text('活跃会话'));
    final second = tester.getTopLeft(find.text('平均每会话'));
    final third = tester.getTopLeft(find.text('峰值时段'));
    final fourth = tester.getTopLeft(find.text('单会话中位数'));
    expect(first.dy, second.dy);
    expect(second.dy, third.dy);
    expect(fourth.dy, greaterThan(first.dy));
    expect(first.dx, lessThan(second.dx));
    expect(second.dx, lessThan(third.dx));
    expect(tester.takeException(), isNull);
  });

  testWidgets('窄屏或大字体自动回退两列三行', (tester) async {
    const metrics = TokenUsageMetricsModel(
      activeSessions: 12,
      averageTokensPerSession: 22000,
      medianTokensPerSession: 18000,
      peakLabel: '16:00',
      peakTokens: 38000,
      effectiveTokens: 88000,
      cacheHitRate: 63,
      outputRate: 8,
      topThreeRate: 52,
    );
    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(textScaler: TextScaler.linear(1.3)),
          child: Scaffold(
            body: SizedBox(
              width: 390,
              child: TokenUsageMetricsGrid(metrics: metrics),
            ),
          ),
        ),
      ),
    );

    final first = tester.getTopLeft(find.text('活跃会话'));
    final second = tester.getTopLeft(find.text('平均每会话'));
    final third = tester.getTopLeft(find.text('峰值时段'));
    expect(first.dy, second.dy);
    expect(third.dy, greaterThan(first.dy));
    expect(tester.takeException(), isNull);
  });
}
