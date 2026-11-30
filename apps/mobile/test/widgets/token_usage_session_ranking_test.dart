import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/widgets/token_usage_session_ranking.dart';

void main() {
  testWidgets('会话排行最多展示五条并支持点击', (tester) async {
    String? selectedId;
    final sessions = List.generate(
      8,
      (index) => TokenUsageSessionRankModel(
        sessionId: 'session-$index',
        title: '会话 $index',
        workspacePath: '/repo/$index',
        tokens: 8000 - index * 500,
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: TokenUsageSessionRanking(
            sessions: sessions,
            onOpenSession: (value) => selectedId = value,
          ),
        ),
      ),
    );

    expect(find.text('会话 0'), findsOneWidget);
    expect(find.text('会话 4'), findsOneWidget);
    expect(find.text('会话 5'), findsNothing);
    await tester.tap(find.text('会话 2'));
    expect(selectedId, 'session-2');
  });
}
