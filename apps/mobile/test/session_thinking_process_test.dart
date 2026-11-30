import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/services/session_process_summary.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_thinking_process.dart';

void main() {
  setUp(() {
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  testWidgets('完成轮次默认折叠且显示耗时', (tester) async {
    await tester.pumpWidget(
      _buildProcess(expanded: false, elapsed: const Duration(seconds: 83)),
    );

    expect(find.text('执行过程 · 1分23秒'), findsOneWidget);
    expect(find.text('正在检查文件'), findsNothing);
  });

  testWidgets('点击执行过程可以展开现有消息', (tester) async {
    var expanded = false;
    await tester.pumpWidget(
      StatefulBuilder(
        builder: (context, setState) => MaterialApp(
          home: Scaffold(
            body: Column(
              children: [
                SessionThinkingProcessHeader(
                  expanded: expanded,
                  elapsed: const Duration(seconds: 12),
                  status: SessionConversationTurnStatus.completed,
                  onToggle: () => setState(() => expanded = !expanded),
                ),
                if (expanded)
                  const SessionThinkingProcessMessageView(
                    message: _processMessage,
                    isFirst: true,
                    isLast: true,
                    namespaceId: 'space-1',
                    sessionId: 'session-1',
                  ),
              ],
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.byKey(const ValueKey('thinking-process-toggle')));
    await tester.pump();
    expect(find.text('正在检查文件'), findsOneWidget);
  });

  testWidgets('失败和取消状态使用明确标题', (tester) async {
    await tester.pumpWidget(
      _buildProcess(
        expanded: false,
        elapsed: const Duration(seconds: 9),
        status: SessionConversationTurnStatus.failed,
      ),
    );
    expect(find.text('执行过程 · 失败 · 9秒'), findsOneWidget);

    await tester.pumpWidget(
      _buildProcess(
        expanded: false,
        elapsed: const Duration(seconds: 7),
        status: SessionConversationTurnStatus.cancelled,
      ),
    );
    expect(find.text('执行过程 · 已取消 · 7秒'), findsOneWidget);
  });

  testWidgets('阶段摘要展示动作和明细数量', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionThinkingProcessHeader(
            expanded: false,
            elapsed: const Duration(seconds: 6),
            status: SessionConversationTurnStatus.completed,
            summary: SessionProcessSummary(
              kinds: const [SessionProcessKind.search, SessionProcessKind.file],
              itemCount: 3,
            ),
            onToggle: () {},
          ),
        ),
      ),
    );

    expect(find.text('搜索内容、处理文件 · 3 项 · 6秒'), findsOneWidget);
  });

  testWidgets('授权阶段摘要显示授权申请', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionThinkingProcessHeader(
            expanded: false,
            elapsed: const Duration(seconds: 4),
            status: SessionConversationTurnStatus.completed,
            summary: SessionProcessSummary(
              kinds: const [SessionProcessKind.approval],
              itemCount: 1,
            ),
            onToggle: () {},
          ),
        ),
      ),
    );

    expect(find.text('授权申请 · 1 项 · 4秒'), findsOneWidget);
    expect(find.text('等待用户确认'), findsNothing);
  });
}

Widget _buildProcess({
  required bool expanded,
  required Duration elapsed,
  SessionConversationTurnStatus status =
      SessionConversationTurnStatus.completed,
}) {
  return MaterialApp(
    home: Scaffold(
      body: SessionThinkingProcessHeader(
        expanded: expanded,
        elapsed: elapsed,
        status: status,
        onToggle: () {},
      ),
    ),
  );
}

const _processMessage = ChatMessageModel(
  id: 'command-1',
  type: 'command',
  text: '正在检查文件',
  timestamp: '2026-07-25T10:00:00Z',
  isComplete: true,
);
