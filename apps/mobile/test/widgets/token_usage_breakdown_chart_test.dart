import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_breakdown_chart.dart';

void main() {
  testWidgets('构成图展示四类 Token 和比例', (tester) async {
    const data = TokenUsageBreakdownModel(
      totalTokens: 1000,
      inputTokens: 600,
      cachedInputTokens: 200,
      outputTokens: 150,
      reasoningOutputTokens: 50,
    );
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: TokenUsageBreakdownChart(data: data)),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('输入'), findsOneWidget);
    expect(find.text('缓存输入'), findsOneWidget);
    expect(find.text('输出'), findsOneWidget);
    expect(find.text('推理输出'), findsOneWidget);
    expect(find.text('60%'), findsOneWidget);
  });

  testWidgets('构成图全零时不产生无效比例', (tester) async {
    const data = TokenUsageBreakdownModel(
      totalTokens: 0,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningOutputTokens: 0,
    );
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: TokenUsageBreakdownChart(data: data)),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('0%'), findsNWidgets(4));
  });
}
