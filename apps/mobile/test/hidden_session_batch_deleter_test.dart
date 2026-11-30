import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/hidden_session_batch_deleter.dart';

void main() {
  group('HiddenSessionBatchDeleter', () {
    test('空选择直接返回空结果', () async {
      var deleteCalls = 0;
      const deleter = HiddenSessionBatchDeleter();

      final result = await deleter.delete(
        sessionIds: const [],
        deleteSession: (_) async => deleteCalls += 1,
      );

      expect(deleteCalls, 0);
      expect(result.deletedIds, isEmpty);
      expect(result.failures, isEmpty);
    });

    test('过滤空 ID 并且重复 ID 只删除一次', () async {
      final deleted = <String>[];
      const deleter = HiddenSessionBatchDeleter();

      final result = await deleter.delete(
        sessionIds: const ['a', ' ', 'b', 'a', 'b'],
        deleteSession: (sessionId) async => deleted.add(sessionId),
      );

      expect(deleted, unorderedEquals(['a', 'b']));
      expect(result.deletedIds, unorderedEquals(['a', 'b']));
      expect(result.failures, isEmpty);
    });

    test('同时删除请求不超过配置的并发上限', () async {
      const deleter = HiddenSessionBatchDeleter(maxConcurrent: 3);
      var active = 0;
      var peak = 0;
      final release = Completer<void>();

      final future = deleter.delete(
        sessionIds: List.generate(8, (index) => 'session-$index'),
        deleteSession: (_) async {
          active += 1;
          if (active > peak) peak = active;
          await release.future;
          active -= 1;
        },
      );

      await Future<void>.delayed(Duration.zero);
      expect(active, 3);
      expect(peak, 3);

      release.complete();
      final result = await future;
      expect(result.deletedIds, hasLength(8));
      expect(result.failures, isEmpty);
      expect(peak, 3);
    });

    test('部分失败不会中断其他删除并返回失败明细', () async {
      const deleter = HiddenSessionBatchDeleter(maxConcurrent: 2);

      final result = await deleter.delete(
        sessionIds: const ['ok-1', 'failed', 'ok-2'],
        deleteSession: (sessionId) async {
          if (sessionId == 'failed') {
            throw StateError('delete failed');
          }
        },
      );

      expect(result.deletedIds, unorderedEquals(['ok-1', 'ok-2']));
      expect(result.failures.keys, ['failed']);
      expect(result.failures['failed'], isA<StateError>());
    });
  });

  group('canBatchDeleteHiddenSession', () {
    test('只允许删除已隐藏且非活动状态的会话', () {
      expect(
        canBatchDeleteHiddenSession(_session(status: 'completed')),
        isTrue,
      );
      expect(canBatchDeleteHiddenSession(_session(status: 'failed')), isTrue);
      expect(
        canBatchDeleteHiddenSession(_session(status: 'cancelled')),
        isTrue,
      );
      expect(canBatchDeleteHiddenSession(_session(status: 'running')), isFalse);
      expect(
        canBatchDeleteHiddenSession(_session(status: 'starting')),
        isFalse,
      );
      expect(
        canBatchDeleteHiddenSession(_session(status: 'waiting-approval')),
        isFalse,
      );
      expect(
        canBatchDeleteHiddenSession(
          _session(status: 'completed', hiddenAt: null),
        ),
        isFalse,
      );
    });
  });
}

RemoteSessionModel _session({
  required String status,
  String? hiddenAt = 'now',
}) {
  return RemoteSessionModel(
    id: status,
    provider: 'codex',
    title: status,
    workspacePath: '/workspace',
    status: status,
    command: 'codex',
    args: const [],
    prompt: status,
    createdAt: '2026-08-25T00:00:00.000Z',
    lastUpdatedAt: '2026-08-25T00:00:00.000Z',
    hiddenAt: hiddenAt,
  );
}
