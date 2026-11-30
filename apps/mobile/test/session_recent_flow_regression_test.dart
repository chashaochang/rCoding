import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_render_row.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_render_projection.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_turn_grouper.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';

const session = RemoteSessionModel(
  id: 'recent-flow',
  provider: 'codex',
  title: '单一流水回归',
  workspacePath: '/data/project',
  status: 'completed',
  command: 'codex',
  args: [],
  prompt: '修改文件',
  createdAt: '2026-09-30T00:00:00.000Z',
  lastUpdatedAt: '2026-09-30T00:00:03.000Z',
);

void main() {
  test('final answer 后的终态提示不隐藏文件清单', () {
    final messages = const SessionEventMessageMapper().buildMessages(
      session: session,
      events: [
        const GatewayEvent(
          type: 'session-output',
          sessionId: 'recent-flow',
          timestamp: '2026-09-30T00:00:01.000Z',
          payload: {
            'eventType': 'item/completed',
            'jsonPayload': {
              'turnId': 'turn-1',
              'item': {
                'id': 'final-1',
                'type': 'agentMessage',
                'phase': 'final_answer',
                'text': '修改完成',
              },
            },
          },
        ),
        GatewayEvent(
          type: 'session-finished',
          sessionId: session.id,
          timestamp: '2026-09-30T00:00:02.000Z',
          payload: {'session': session.toJson()},
        ),
      ],
    );
    final entries = const SessionConversationTurnGrouper().group(
      messages: messages,
      events: const [],
      sessionStatus: 'completed',
      now: DateTime.utc(2026, 9, 30),
      turnFileCounts: const {'turn-1': 3},
    );
    final rows = const SessionConversationRenderProjection().project(
      entries: entries,
      isStageProcessExpanded: (_) => false,
    );
    expect(rows.whereType<SessionConversationTurnFilesRow>(), hasLength(1));
  });

  test('不同时间的同文插话必须保留，重复同一事件才去重', () {
    final events = [
      for (var second = 1; second <= 2; second += 1)
        GatewayEvent(
          type: 'session-user-input',
          sessionId: session.id,
          timestamp: '2026-09-30T00:00:0$second.000Z',
          payload: const {'prompt': '继续'},
        ),
    ];
    final messages = const SessionEventMessageMapper().buildMessages(
      session: session,
      events: [...events, events.last],
    );
    expect(
      messages.where((message) => message.isUser && message.text == '继续'),
      hasLength(2),
    );
  });
}
