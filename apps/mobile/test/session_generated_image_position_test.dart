import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/assistant_content_block.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/generated_chat_image.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_message_mapper.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_turn_grouper.dart';

void main() {
  test('图片保留生成位置，不并入过程说明或最终回答', () {
    final store = _store([
      _assistant('commentary', 1, '开始处理', phase: 'commentary'),
      _image(2),
      _assistant('later', 3, '继续处理', phase: 'commentary'),
      _assistant('final', 4, '处理完成\n\n$_markdown'),
    ]);

    final messages = store.state.messages.where((m) => m.isAssistant).toList();
    final imageMessage = messages.singleWhere(
      (m) => m.generatedImages.isNotEmpty,
    );
    expect(imageMessage.eventType, 'session-generated-image');
    expect(imageMessage.timestamp, _at(2));
    expect(imageMessage.assistantPhase, 'commentary');
    expect(messages.map((m) => m.text), ['开始处理', '', '继续处理', '处理完成']);
    expect(messages.last.generatedImages, isEmpty);
    final turn =
        const SessionConversationTurnGrouper()
                .group(
                  messages: store.state.messages,
                  events: store.state.projectionEvents,
                  sessionStatus: 'completed',
                  now: DateTime.utc(2026, 10, 1, 9, 0, 10),
                )
                .single
            as SessionConversationTurnEntry;
    expect(turn.stages.map((stage) => stage.assistantMessage?.text), [
      '开始处理',
      '',
      '继续处理',
    ]);
    expect(turn.finalAnswer?.id, 'final');
  });

  test('迟到图片按原时间归位，并删除已显示回答中的 Markdown 副本', () {
    final store = _store([_assistant('final', 4, '处理完成\n\n$_markdown')]);
    store.applyLiveBatch(session: _session, events: [_image(2)]);

    final messages = store.state.messages.where((m) => m.isAssistant).toList();
    expect(messages, hasLength(2));
    expect(messages.first.eventType, 'session-generated-image');
    expect(messages.first.timestamp, _at(2));
    expect(messages.last.text, '处理完成');
    expect(messages.last.generatedImages, isEmpty);
  });

  test('没有 phase 的旧回答仍是最终回答，图片不参与最终回答推断', () {
    final store = _store([
      _image(2),
      _assistant('final', 4, '处理完成\n\n$_markdown', phase: null),
    ]);
    final turn =
        const SessionConversationTurnGrouper()
                .group(
                  messages: store.state.messages,
                  events: store.state.projectionEvents,
                  sessionStatus: 'completed',
                  now: DateTime.utc(2026, 10, 1, 9, 0, 10),
                  turnFileCounts: const {'turn-1': 4},
                )
                .single
            as SessionConversationTurnEntry;
    expect(turn.finalAnswer?.id, 'final');
    expect(
      turn.stages.single.assistantMessage?.eventType,
      'session-generated-image',
    );
    expect(turn.turnFileCount, 4);
  });

  test('同轮不同时间的图片各自归位，重放同一图片不增加条目', () {
    final store = _store([
      _image(2),
      _assistant('between', 3, '中间过程', phase: 'commentary'),
      _image(4, hash: 'image-2'),
    ]);
    store.applyLiveBatch(session: _session, events: [_image(5)]);

    final images = store.state.messages
        .where((m) => m.generatedImages.isNotEmpty)
        .toList();
    expect(images, hasLength(2));
    expect(images.map((m) => m.timestamp), [_at(2), _at(4)]);
    expect(images.map((m) => m.generatedImages.single.sha256), [
      'image-1',
      'image-2',
    ]);
  });

  test('Timeline 回填不再把已归位图片附加到最终回答', () {
    final store = _store([
      _image(2),
      _assistant('final', 4, '处理完成\n\n$_markdown'),
    ]);
    final merged = const AgentTimelineMessageMapper()
        .mergeTimelineItems(store.state.messages, [
          AgentTimelineItem(
            itemId: 'final',
            sessionId: _session.id,
            kind: 'assistant-message',
            createdAt: _at(4),
            updatedAt: _at(6),
            status: 'completed',
            turnId: 'turn-1',
            text: '处理完成\n\n$_markdown',
          ),
        ]);

    expect(merged.where((m) => m.generatedImages.isNotEmpty), hasLength(1));
    final answer = merged.singleWhere((m) => m.id == 'final');
    expect(answer.text, '处理完成');
    expect(answer.timestamp, _at(4));
    expect(answer.generatedImages, isEmpty);
  });

  test('去重只移除已归位图片，保留回答中其他图片', () {
    final store = _store([
      _image(2),
      _assistant(
        'final',
        4,
        '处理完成\n\n$_markdown\n\n![参考图](assets/reference.png)',
      ),
    ]);
    final answer = store.state.messages.singleWhere((m) => m.id == 'final');
    expect(answer.text, contains('![参考图](assets/reference.png)'));
    expect(answer.text, isNot(contains(_markdown)));
  });

  for (final legacyPlaceholder in [false, true]) {
    test('旧缓存${legacyPlaceholder ? '聚合占位' : '回答附图'}恢复生成位置且上下文更新不复活副本', () {
      final store = SessionConversationStore();
      store.restoreSnapshot(
        SessionConversationStoreSnapshot(
          messages: [
            ChatMessageModel(
              id: 'final',
              type: 'assistant',
              text: '处理完成\n\n$_markdown',
              timestamp: _at(4),
              isComplete: true,
              turnId: 'turn-1',
              assistantPhase: 'final_answer',
              generatedImages: legacyPlaceholder
                  ? const []
                  : const [_cachedImage],
            ),
            if (legacyPlaceholder)
              ChatMessageModel(
                id: 'generated-images-turn-1',
                type: 'assistant',
                text: '',
                timestamp: _at(2),
                isComplete: true,
                turnId: 'turn-1',
                eventType: 'session-generated-image',
                generatedImages: const [_cachedImage],
              ),
          ],
          projectionEvents: [_image(2)],
          timeline: AgentTimelinePage.empty,
          hasMoreOlderEvents: true,
          hasLoadedOlder: true,
          nextEventsBefore: _at(1),
          turnFileCounts: const {'turn-1': 4},
          turnFileChanges: const {},
        ),
      );

      void check() {
        final images = store.state.messages.where(
          (m) => m.generatedImages.isNotEmpty,
        );
        expect(images, hasLength(1));
        expect(images.single.eventType, 'session-generated-image');
        expect(images.single.timestamp, _at(2));
        expect(images.single.generatedImages.single.base64, isNull);
        expect(
          store.state.messages.any((m) => m.id == 'generated-images-turn-1'),
          isFalse,
        );
        final finalAnswer = store.state.messages.singleWhere(
          (m) => m.id == 'final',
        );
        expect(finalAnswer.text, '处理完成');
        expect(finalAnswer.generatedImages, isEmpty);
        expect(store.state.nextEventsBefore, _at(1));
        expect(store.state.turnFileCounts['turn-1'], 4);
      }

      check();
      store.updateSessionContext(session: _session);
      check();
      final restored = SessionConversationStore()
        ..restoreSnapshot(store.snapshotForCache());
      expect(
        restored.state.messages.where((m) => m.generatedImages.isNotEmpty),
        hasLength(1),
      );
    });
  }

  test('历史 Events 单独补回图片时也清理当前回答副本', () {
    final store = _store([_assistant('final', 4, '处理完成\n\n$_markdown')]);
    store.prependOlderBatch(
      generation: store.beginOlderRequest(),
      session: _session,
      events: [_image(2)],
      timeline: AgentTimelinePage.empty,
      hasMoreOlderEvents: false,
      updateTimelineCursor: false,
    );
    final messages = store.state.messages.where((m) => m.isAssistant).toList();
    expect(messages.map((m) => m.text), ['', '处理完成']);
    expect(messages.first.timestamp, _at(2));
    expect(messages.last.generatedImages, isEmpty);
  });

  test('内容块仅删除生成图片副本并保留前后文字与内联预览', () {
    final store = _store([
      _image(2),
      _assistant(
        'final',
        4,
        '前文\n\n$_markdown\n\n后文',
        contentBlocks: [
          {'type': 'markdown', 'text': '前文\n\n$_markdown'},
          {'type': 'inline-visualization', 'file': 'reports/view.html'},
          {'type': 'markdown', 'text': '后文'},
        ],
      ),
    ]);
    final answer = store.state.messages.singleWhere((m) => m.id == 'final');
    expect(answer.contentBlocks, hasLength(3));
    expect(
      (answer.contentBlocks.first as AssistantMarkdownBlockModel).text,
      '前文',
    );
    expect(
      answer.contentBlocks[1],
      isA<AssistantInlineVisualizationBlockModel>(),
    );
    expect(
      (answer.contentBlocks.last as AssistantMarkdownBlockModel).text,
      '后文',
    );
    expect(answer.text, '前文\n\n后文');
  });

  test('同 hash 跨轮图片不误合并，其他轮次的图片引用不删除', () {
    final store = _store([
      _image(2),
      _assistant('other-turn', 4, '参考之前的图片\n\n$_markdown', turnId: 'turn-2'),
    ]);
    expect(
      store.state.messages.singleWhere((m) => m.id == 'other-turn').text,
      contains(_markdown),
    );
    store.applyLiveBatch(
      session: _session,
      events: [_image(5, turnId: 'turn-2')],
    );
    final images = store.state.messages
        .where((m) => m.generatedImages.isNotEmpty)
        .toList();
    expect(images, hasLength(2));
    expect(images.map((m) => m.turnId), ['turn-1', 'turn-2']);
    expect(images.map((m) => m.timestamp), [_at(2), _at(5)]);
  });
}

const _path = '.rcodex/generated-images/image-session/image-1.png';
const _markdown = '![生成图片 1]($_path)';
const _cachedImage = GeneratedChatImageModel(
  imageId: 'image-1',
  sha256: 'image-1',
  mimeType: 'image/png',
  byteSize: 12,
  relativePath: _path,
  historyAvailable: true,
  turnId: 'turn-1',
);
const _session = RemoteSessionModel(
  id: 'image-session',
  provider: 'codex',
  title: '图片位置',
  workspacePath: '/data/project',
  status: 'completed',
  command: 'codex',
  args: [],
  prompt: '处理任务',
  createdAt: '2026-10-01T09:00:00Z',
  lastUpdatedAt: '2026-10-01T09:00:10Z',
);

String _at(int second) =>
    DateTime.utc(2026, 10, 1, 9, 0, second).toIso8601String();

GatewayEvent _assistant(
  String id,
  int second,
  String text, {
  String? phase = 'final_answer',
  String turnId = 'turn-1',
  List<Map<String, dynamic>> contentBlocks = const [],
}) {
  return GatewayEvent(
    type: 'session-output',
    sessionId: _session.id,
    timestamp: _at(second),
    payload: {
      'eventType': 'item/completed',
      'jsonPayload': {
        'turnId': turnId,
        'item': {
          'type': 'agentMessage',
          'id': id,
          'text': text,
          'phase': ?phase,
          if (contentBlocks.isNotEmpty) 'contentBlocks': contentBlocks,
        },
      },
    },
  );
}

GatewayEvent _image(
  int second, {
  String hash = 'image-1',
  String turnId = 'turn-1',
}) => GatewayEvent(
  type: 'session-generated-image',
  sessionId: _session.id,
  timestamp: _at(second),
  payload: {
    'turnId': turnId,
    'imageId': hash,
    'sha256': hash,
    'mimeType': 'image/png',
    'byteSize': 12,
    'relativePath': '.rcodex/generated-images/image-session/$hash.png',
    'historyAvailable': true,
  },
);

SessionConversationStore _store(List<GatewayEvent> events) {
  final store = SessionConversationStore();
  store.commitRemoteBatch(
    generation: store.beginRemoteRequest(),
    session: _session,
    events: events,
    timeline: AgentTimelinePage.empty,
    hasMoreOlderEvents: false,
  );
  return store;
}
