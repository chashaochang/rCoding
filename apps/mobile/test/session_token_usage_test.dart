import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/session_token_usage.dart';

void main() {
  group('SessionTokenUsageModel', () {
    test('Claude 当前上下文与整轮消耗分开，压缩更新不重复计账', () {
      final usage = SessionTokenUsageModel.fromEvents(const [
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-10-29T02:27:32Z',
          payload: {
            'eventType': 'thread/tokenUsage/updated',
            'jsonPayload': {
              'turnId': 'turn-1',
              'tokenUsage': {
                'mode': 'delta',
                'total': {'totalTokens': 3612579},
                'turnUsage': {'totalTokens': 3612579},
                'last': {'totalTokens': 458344},
                'modelContextWindow': 1000000,
              },
            },
          },
        ),
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-10-29T02:39:30Z',
          payload: {
            'eventType': 'thread/contextUsage/updated',
            'jsonPayload': {
              'turnId': 'turn-2',
              'contextUsage': {
                'usedTokens': 18219,
                'modelContextWindow': 1000000,
              },
            },
          },
        ),
      ]);
      expect(usage!.totalTokens, 3612579);
      expect(usage.lastTokens, 3612579);
      expect(usage.lastEventTokens, 18219);
      expect(usage.modelContextWindow, 1000000);
      expect(usage.turnId, 'turn-1');
      expect(usage.isDeltaMode, isTrue);
    });

    test('按 turn 的 total 增量计算本轮总消耗', () {
      final usage = SessionTokenUsageModel.fromEvents(const [
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-05-25T15:54:28.190Z',
          sessionId: 'session-1',
          payload: {
            'eventType': 'thread/tokenUsage/updated',
            'jsonPayload': {
              'threadId': 'thread-1',
              'turnId': 'turn-a',
              'tokenUsage': {
                'total': {'totalTokens': 44740139},
                'last': {'totalTokens': 110846},
              },
            },
          },
        ),
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-05-25T15:54:40.000Z',
          sessionId: 'session-1',
          payload: {
            'eventType': 'thread/tokenUsage/updated',
            'jsonPayload': {
              'threadId': 'thread-1',
              'turnId': 'turn-b',
              'tokenUsage': {
                'total': {'totalTokens': 44855124},
                'last': {'totalTokens': 114989},
              },
            },
          },
        ),
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-05-25T15:54:56.450Z',
          sessionId: 'session-1',
          payload: {
            'eventType': 'thread/tokenUsage/updated',
            'jsonPayload': {
              'threadId': 'thread-1',
              'turnId': 'turn-b',
              'tokenUsage': {
                'total': {'totalTokens': 44965974},
                'last': {'totalTokens': 114989},
              },
            },
          },
        ),
      ]);

      expect(usage, isNotNull);
      expect(usage!.turnId, 'turn-b');
      expect(usage.lastEventTokens, 114989);
      expect(usage.lastTokens, 225835);
      expect(usage.totalTokens, 44965974);
    });

    test('旧事件缺少 turnId 时保持最新 last.totalTokens 兼容口径', () {
      final usage = SessionTokenUsageModel.fromEvents(const [
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-05-25T15:54:56.450Z',
          sessionId: 'session-1',
          payload: {
            'eventType': 'thread/tokenUsage/updated',
            'jsonPayload': {
              'threadId': 'thread-1',
              'tokenUsage': {
                'total': {'totalTokens': 44965974},
                'last': {'totalTokens': 114989},
              },
            },
          },
        ),
      ]);

      expect(usage, isNotNull);
      expect(usage!.turnId, isNull);
      expect(usage.lastTokens, 114989);
      expect(usage.lastEventTokens, 114989);
    });

    test('Claude Code 增量事件按已加载事件累加总量', () {
      final usage = SessionTokenUsageModel.fromEvents(const [
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-06-11T13:08:24.834Z',
          sessionId: 'session-1',
          payload: {
            'eventType': 'thread/tokenUsage/updated',
            'jsonPayload': {
              'threadId': 'claude-thread',
              'turnId': 'turn-a',
              'tokenUsage': {
                'mode': 'delta',
                'total': {
                  'totalTokens': 26919,
                  'inputTokens': 26909,
                  'cachedInputTokens': 10000,
                  'outputTokens': 10,
                },
                'last': {
                  'totalTokens': 26919,
                  'inputTokens': 26909,
                  'cachedInputTokens': 10000,
                  'outputTokens': 10,
                },
              },
            },
          },
        ),
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-06-12T15:24:34.674Z',
          sessionId: 'session-1',
          payload: {
            'eventType': 'thread/tokenUsage/updated',
            'jsonPayload': {
              'threadId': 'claude-thread',
              'turnId': 'turn-b',
              'tokenUsage': {
                'mode': 'delta',
                'total': {
                  'totalTokens': 37276,
                  'inputTokens': 37184,
                  'cachedInputTokens': 12000,
                  'outputTokens': 92,
                },
                'last': {
                  'totalTokens': 37276,
                  'inputTokens': 37184,
                  'cachedInputTokens': 12000,
                  'outputTokens': 92,
                },
              },
            },
          },
        ),
      ]);

      expect(usage, isNotNull);
      expect(usage!.isDeltaMode, isTrue);
      expect(usage.turnId, 'turn-b');
      expect(usage.lastTokens, 37276);
      expect(usage.totalTokens, 64195);
      expect(usage.totalInputTokens, 64093);
      expect(usage.totalCachedInputTokens, 22000);
      expect(usage.totalOutputTokens, 102);
    });

    test('可直接解析 Gateway 下发的 tokenUsage 快照', () {
      final usage = SessionTokenUsageModel.fromJsonObject(const {
        'turnId': 'turn-b',
        'totalTokens': 64195,
        'totalInputTokens': 64093,
        'totalCachedInputTokens': 22000,
        'totalOutputTokens': 102,
        'totalReasoningOutputTokens': 0,
        'lastTokens': 37276,
        'lastInputTokens': 37184,
        'lastCachedInputTokens': 12000,
        'lastOutputTokens': 92,
        'lastReasoningOutputTokens': 0,
        'lastEventTokens': 37276,
        'modelContextWindow': 200000,
        'updatedAt': '2026-06-12T15:24:34.674Z',
        'isDeltaMode': true,
      });

      expect(usage, isNotNull);
      expect(usage!.turnId, 'turn-b');
      expect(usage.totalTokens, 64195);
      expect(usage.lastTokens, 37276);
      expect(usage.isDeltaMode, isTrue);
    });

    test('WebSocket Claude Code delta 事件用 O(1) 合并到已有快照', () {
      final previous = SessionTokenUsageModel.fromJsonObject(const {
        'turnId': 'turn-a',
        'totalTokens': 26919,
        'totalInputTokens': 26909,
        'totalCachedInputTokens': 10000,
        'totalOutputTokens': 10,
        'totalReasoningOutputTokens': 0,
        'lastTokens': 26919,
        'lastInputTokens': 26909,
        'lastCachedInputTokens': 10000,
        'lastOutputTokens': 10,
        'lastReasoningOutputTokens': 0,
        'lastEventTokens': 26919,
        'modelContextWindow': 200000,
        'updatedAt': '2026-06-12T15:00:00.000Z',
        'isDeltaMode': true,
      });
      const event = GatewayEvent(
        type: 'session-output',
        timestamp: '2026-06-12T15:24:34.674Z',
        sessionId: 'session-1',
        payload: {
          'eventType': 'thread/tokenUsage/updated',
          'jsonPayload': {
            'threadId': 'claude-thread',
            'turnId': 'turn-b',
            'tokenUsage': {
              'mode': 'delta',
              'total': {
                'totalTokens': 37276,
                'inputTokens': 37184,
                'cachedInputTokens': 12000,
                'outputTokens': 92,
              },
              'last': {
                'totalTokens': 37276,
                'inputTokens': 37184,
                'cachedInputTokens': 12000,
                'outputTokens': 92,
              },
            },
          },
        },
      );

      final merged = SessionTokenUsageModel.mergeEvent(
        previous,
        SessionTokenUsageModel.fromEvent(event)!,
      );

      expect(merged.turnId, 'turn-b');
      expect(merged.totalTokens, 64195);
      expect(merged.lastTokens, 37276);
      expect(merged.totalCachedInputTokens, 22000);
    });

    test('WebSocket Codex absolute 事件用已有快照计算同一轮累计', () {
      final previous = SessionTokenUsageModel.fromJsonObject(const {
        'turnId': 'turn-b',
        'totalTokens': 44855124,
        'totalInputTokens': 44800000,
        'totalCachedInputTokens': 0,
        'totalOutputTokens': 55124,
        'totalReasoningOutputTokens': 0,
        'lastTokens': 114989,
        'lastInputTokens': 100000,
        'lastCachedInputTokens': 0,
        'lastOutputTokens': 14989,
        'lastReasoningOutputTokens': 0,
        'lastEventTokens': 114989,
        'modelContextWindow': 200000,
        'updatedAt': '2026-05-25T15:54:40.000Z',
      });
      const event = GatewayEvent(
        type: 'session-output',
        timestamp: '2026-05-25T15:54:56.450Z',
        sessionId: 'session-1',
        payload: {
          'eventType': 'thread/tokenUsage/updated',
          'jsonPayload': {
            'threadId': 'thread-1',
            'turnId': 'turn-b',
            'tokenUsage': {
              'total': {
                'totalTokens': 44965974,
                'inputTokens': 44890000,
                'outputTokens': 75974,
              },
              'last': {
                'totalTokens': 114989,
                'inputTokens': 90000,
                'outputTokens': 24989,
              },
            },
          },
        },
      );

      final merged = SessionTokenUsageModel.mergeEvent(
        previous,
        SessionTokenUsageModel.fromEvent(event)!,
      );

      expect(merged.turnId, 'turn-b');
      expect(merged.totalTokens, 44965974);
      expect(merged.lastTokens, 225839);
      expect(merged.lastInputTokens, 190000);
      expect(merged.lastOutputTokens, 35839);
    });

    test('回放旧版 ACP 3M 整轮累计事件时不覆盖先前的上下文占用快照', () {
      final usage = SessionTokenUsageModel.fromEvents(const [
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-11-30T01:00:00Z',
          payload: {
            'eventType': 'thread/contextUsage/updated',
            'jsonPayload': {
              'sourceProvider': 'antigravity',
              'turnId': 'turn-1',
              'contextUsage': {
                'usedTokens': 180000,
                'modelContextWindow': 1000000,
              },
            },
          },
        ),
        GatewayEvent(
          type: 'session-output',
          timestamp: '2026-11-30T01:01:00Z',
          payload: {
            'eventType': 'thread/tokenUsage/updated',
            'jsonPayload': {
              'sourceProvider': 'antigravity',
              'turnId': 'turn-1',
              'tokenUsage': {
                'mode': 'delta',
                'total': {
                  'totalTokens': 3000000,
                  'inputTokens': 2950000,
                  'cachedInputTokens': 2500000,
                  'outputTokens': 50000,
                },
                'turnUsage': {
                  'totalTokens': 3000000,
                  'inputTokens': 2950000,
                  'cachedInputTokens': 2500000,
                  'outputTokens': 50000,
                },
                'last': {
                  'totalTokens': 3000000,
                  'inputTokens': 2950000,
                  'cachedInputTokens': 2500000,
                  'outputTokens': 50000,
                },
                'modelContextWindow': 1000000,
              },
            },
          },
        ),
      ]);
      expect(usage!.lastEventTokens, 180000);
      expect(usage.modelContextWindow, 1000000);
      expect(usage.lastTokens, 3000000);
      expect(usage.totalTokens, 3000000);
    });
  });
}
