import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_render_row.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_conversation_viewport.dart';

void main() {
  final today = DateTime.now().toIso8601String();
  for (final scenario in [
    (name: '当天短回复带分支菜单', width: 390.0, time: today, branch: true, scale: 1.0),
    (name: '当天短回复无分支菜单', width: 390.0, time: today, branch: false, scale: 1.0),
    (name: '无时间短回复带分支菜单', width: 430.0, time: '', branch: true, scale: 1.0),
    (name: '无时间短回复无分支菜单', width: 390.0, time: '', branch: false, scale: 1.0),
    (name: '窄屏大字号带分支菜单', width: 320.0, time: today, branch: true, scale: 2.0),
  ]) {
    testWidgets('App 回复复制按钮靠右：${scenario.name}', (tester) async {
      await _pumpConversation(
        tester,
        width: scenario.width,
        timestamp: scenario.time,
        showBranch: scenario.branch,
        textScale: scenario.scale,
      );

      final copyRect = tester.getRect(
        find.byKey(const ValueKey('chat-message-copy-button-hit-area')),
      );
      // 使用正式聊天视口的 20px 列表 padding 和助手气泡的 8px 右边距。
      // 必须精确贴齐内容右边缘，不能只检查按钮位于屏幕右半边。
      expect(copyRect.right, closeTo(scenario.width - 28, 0.01));
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }

  testWidgets('回复右侧复制和分支操作保留原行为', (tester) async {
    String? copied;
    var branches = 0;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String?;
        }
        return null;
      },
    );
    addTearDown(() {
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      );
    });
    await _pumpConversation(
      tester,
      width: 390,
      timestamp: today,
      showBranch: true,
      onBranch: () => branches++,
    );
    await tester.tap(
      find.byKey(const ValueKey('chat-message-copy-button-hit-area')),
    );
    await tester.pump();
    expect(copied, '好的。');
    await tester.tap(
      find.byKey(const ValueKey('chat-message-branch-menu-reply')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('从这里分支'));
    await tester.pumpAndSettle();
    expect(branches, 1);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpWidget(const SizedBox.shrink());
  });
}

Future<void> _pumpConversation(
  WidgetTester tester, {
  required double width,
  required String timestamp,
  required bool showBranch,
  double textScale = 1,
  VoidCallback? onBranch,
}) async {
  tester.view.physicalSize = Size(width, 844);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final controller = SessionConversationPositionController();
  addTearDown(controller.dispose);
  final message = ChatMessageModel(
    id: 'reply',
    type: 'assistant',
    text: '好的。',
    timestamp: timestamp,
    isComplete: true,
  );
  await tester.pumpWidget(
    MaterialApp(
      theme: AppThemeFactory.professionalLight(),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: child!,
      ),
      home: Scaffold(
        body: SessionConversationViewport(
          conversationRows: [
            SessionConversationMessageRow(id: 'reply', message: message),
          ],
          canLoadOlderEvents: false,
          loadingOlderEvents: false,
          hasMoreOlderEvents: false,
          hasLoadedOlderEvents: true,
          onLoadOlderEvents: () async {},
          onTopRefresh: () async {},
          positionController: controller,
          messageListTopPadding: 0,
          onToggleStageProcess: (_) {},
          isTurnFileListExpanded: (_) => false,
          onToggleTurnFileList: (_) {},
          onOpenTurnFile: (_) {},
          onReviewAllFiles: () {},
          gatewayConfig: const AuthConfig(
            baseUrl: 'http://127.0.0.1:8787',
            username: 'tester',
            token: 'test-token',
          ),
          namespaceId: 'test',
          sessionId: 'session-test',
          planSnapshot: null,
          planPanelCollapsed: true,
          onTogglePlanCollapsed: () {},
          canBranchMessage: (_, _) => showBranch,
          onBranchMessage: (_) => onBranch?.call(),
        ),
      ),
    ),
  );
  await tester.pump();
}
