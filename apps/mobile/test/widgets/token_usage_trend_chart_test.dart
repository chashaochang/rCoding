import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_trend_chart.dart';

void main() {
  testWidgets('趋势图保持固定高度并支持横向触摸', (tester) async {
    final points = List.generate(
      6,
      (index) => TokenUsageTrendPointModel(
        key: '$index',
        label: '$index:00',
        tokens: (index + 1) * 1000,
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 360,
            child: TokenUsageTrendChart(points: points),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.getSize(find.byType(TokenUsageTrendChart)).height, 190);
    await tester.drag(find.byType(TokenUsageTrendChart), const Offset(180, 0));
    await tester.pump();
    expect(find.byType(CustomPaint), findsWidgets);
  });

  testWidgets('趋势图空数据保持稳定布局', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: TokenUsageTrendChart(points: [])),
      ),
    );
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byType(TokenUsageTrendChart)).height, 190);
  });
}
