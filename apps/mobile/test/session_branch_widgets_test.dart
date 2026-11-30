import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_bubble.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_action_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_branch_origin.dart';

void main() {
  for (final variant in [
    (false, AppLocalePreset.zh),
    (true, AppLocalePreset.zh),
    (false, AppLocalePreset.en),
    (true, AppLocalePreset.en),
  ]) {
    final dark = variant.$1;
    testWidgets('分支菜单和来源在320宽双倍字号${dark ? '深' : '浅'}色${variant.$2}可操作', (
      tester,
    ) async {
      AppText.setLocalePreset(variant.$2);
      addTearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));
      tester.view.physicalSize = const Size(320, 900);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      var branches = 0;
      var opens = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: dark
              ? AppThemeFactory.developerDark()
              : AppThemeFactory.professionalLight(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(2)),
            child: child!,
          ),
          home: Scaffold(
            body: SingleChildScrollView(
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                  children: [
                    ChatMessageBubble(
                      message: _message,
                      onBranch: () => branches++,
                    ),
                    SessionBranchOrigin(
                      session: _branch,
                      onOpenSource: () => opens++,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      await tester.tap(
        find.byKey(const ValueKey('chat-message-branch-menu-reply')),
      );
      await tester.pumpAndSettle();
      expect(find.text(AppText.current('从这里分支')), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.tap(find.text(AppText.current('从这里分支')));
      await tester.pumpAndSettle();
      expect(branches, 1);
      await tester.tap(find.textContaining(AppText.current('分支自')));
      expect(opens, 1);
      expect(find.text(AppText.current('共用当前工作目录')), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('操作菜单按能力隐藏分支，创建中禁用，来源入口独立保留', (tester) async {
    Future<void> pump({bool supports = false, bool busy = false}) =>
        tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              body: SessionActionSheet(
                canConfigureModel: false,
                supportsBranch: supports,
                canBranch: !busy,
                branching: busy,
                hasBranchSource: true,
              ),
            ),
          ),
        );
    await pump();
    expect(find.text('分支到新聊天'), findsNothing);
    expect(find.text('返回原聊天'), findsOneWidget);
    await pump(supports: true, busy: true);
    final tile = find.ancestor(
      of: find.text('正在创建分支'),
      matching: find.byType(InkWell),
    );
    expect(tester.widget<InkWell>(tile).onTap, isNull);
    await pump(supports: true);
    expect(find.text('分支到新聊天'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

const _message = ChatMessageModel(
  id: 'reply',
  type: 'assistant',
  text: '已完成这一轮的方案。',
  timestamp: '2026-10-14T00:00:01Z',
  isComplete: true,
  assistantPhase: 'final_answer',
  turnId: 'turn-1',
);
const _branch = RemoteSessionModel(
  id: 'branch',
  provider: 'codex',
  title: '分支',
  workspacePath: '/tmp',
  status: 'completed',
  command: 'codex',
  args: [],
  prompt: '任务',
  createdAt: '2026-10-14T00:01:00Z',
  lastUpdatedAt: '2026-10-14T00:01:00Z',
  forkedFromSessionId: 'source',
  forkedFromTurnId: 'turn-1',
  forkedFromTitle: '一条用于验证超长名称也能正常显示和点击的原聊天标题',
);
