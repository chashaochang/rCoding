import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/approval_request.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_message_mapper.dart';
import 'package:remote_vibecoding_mobile/widgets/approval_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/permission_denied_notice.dart';
import 'package:remote_vibecoding_mobile/widgets/system_event_card.dart';

ApprovalRequestModel approval({Object? raw, String status = 'pending'}) =>
    ApprovalRequestModel.fromJson({
      'id': 'approval',
      'sessionId': 'session',
      'status': status,
      if (raw != null) 'rawEvent': raw is String ? raw : jsonEncode(raw),
    });

void main() {
  test('审批兼容旧协议，显式列表及终态限制操作', () {
    expect(approval().allowedDecisions, ['approved', 'always', 'rejected']);
    expect(approval(raw: 'invalid').allowedDecisions.length, 3);
    final request = approval(
      raw: {
        'allowedDecisions': ['approved', 'rejected'],
        'permissionMode': 'default',
      },
    );
    expect(request.canResolve('always'), false);
    expect(request.permissionMode, 'default');
    expect(approval(raw: {'allowedDecisions': []}).allowedDecisions, isEmpty);
    expect(approval(status: 'rejected').canResolve('approved'), false);

    // Gateway 下发的顶层 permissionMetadata 应优先生效（如 Antigravity 仅允许拒绝的高危请求）。
    final topLevelOnly = ApprovalRequestModel.fromJson({
      'id': 'agy-approval',
      'sessionId': 'session',
      'status': 'pending',
      'summary': 'Dangerous command',
      'reason': 'Antigravity 请求执行此操作',
      'createdAt': '2026-11-25T00:00:00Z',
      'permissionMetadata': {
        'allowedDecisions': ['rejected'],
        'permissionMode': 'ask',
      },
    });
    expect(topLevelOnly.allowedDecisions, ['rejected']);
    expect(topLevelOnly.canResolve('approved'), isFalse);
    expect(topLevelOnly.canResolve('always'), isFalse);
    expect(topLevelOnly.canResolve('rejected'), isTrue);
    expect(topLevelOnly.permissionMode, 'ask');
  });

  for (final always in [false, true]) {
    testWidgets('待审批按钮遵循 allowedDecisions：always=$always', (tester) async {
      String? decision;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: ApprovalBottomSheet(
              approvals: [
                approval(
                  raw: {
                    'allowedDecisions': [
                      'approved',
                      if (always) 'always',
                      'rejected',
                    ],
                  },
                ),
              ],
              submitting: false,
              onResolve: (_, value) async {
                decision = value;
              },
            ),
          ),
        ),
      );
      expect(find.text('总是允许'), always ? findsOneWidget : findsNothing);
      await tester.tap(find.text('批准一次'));
      expect(decision, 'approved');
    });
  }

  testWidgets('终态审批不显示可执行操作', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ApprovalBottomSheet(
            approvals: [approval(status: 'rejected')],
            submitting: false,
            onResolve: (_, _) async {
              fail('终态不得提交');
            },
          ),
        ),
      ),
    );
    expect(find.text('批准一次'), findsNothing);
    expect(find.text('总是允许'), findsNothing);
  });

  testWidgets('拒绝元数据贯穿timeline与详情，设置入口不重试', (tester) async {
    const denial = {'mode': 'plan', 'reason': '当前模式不允许写入', 'source': 'sdk'};
    final item = AgentTimelineItem.fromJson({
      'itemId': 'tool',
      'sessionId': 'session',
      'kind': 'tool-call',
      'createdAt': '2026-11-02',
      'status': 'failed',
      'name': 'Write',
      'permissionDenied': denial,
      'detail': {'type': 'write'},
    });
    final message = const AgentTimelineMessageMapper().mapTimelineItems([
      item,
    ]).single;
    expect(message.permissionDenied, denial);
    expect(message.copyWith(text: 'updated').permissionDenied, denial);
    expect(
      message.copyWith(replaceEventMetadata: true).permissionDenied,
      isNull,
    );
    var opened = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: PermissionSettingsScope(
            onOpenSettings: () {
              opened++;
            },
            child: SystemEventCard(message: message),
          ),
        ),
      ),
    );
    expect(find.text('处理权限'), findsNothing);
    await tester.tap(find.text('Write'));
    await tester.pumpAndSettle();
    expect(find.text('未获授权'), findsOneWidget);
    expect(find.text('权限模式：plan'), findsOneWidget);
    expect(find.text('当前模式不允许写入'), findsOneWidget);
    await tester.tap(find.text('处理权限'));
    await tester.pumpAndSettle();
    expect(opened, 0);
    await tester.tap(find.text('查看设置'));
    await tester.pumpAndSettle();
    expect(opened, 1);
    final failed = const AgentTimelineMessageMapper().mapTimelineItems([
      AgentTimelineItem.fromJson({
        'itemId': 'failed',
        'kind': 'tool-call',
        'status': 'failed',
        'error': '网络错误',
      }),
    ]).single;
    expect(failed.permissionDenied, isNull);
  });
}
