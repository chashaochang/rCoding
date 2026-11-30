import '../models/remote_session.dart';

typedef HiddenSessionDelete = Future<void> Function(String sessionId);

bool canBatchDeleteHiddenSession(RemoteSessionModel session) {
  if (!session.isHidden) {
    return false;
  }
  return session.status != 'running' &&
      session.status != 'starting' &&
      session.status != 'waiting-approval';
}

class HiddenSessionBatchDeleteResult {
  const HiddenSessionBatchDeleteResult({
    required this.deletedIds,
    required this.failures,
  });

  final Set<String> deletedIds;
  final Map<String, Object> failures;
}

class HiddenSessionBatchDeleter {
  const HiddenSessionBatchDeleter({this.maxConcurrent = 3})
    : assert(maxConcurrent > 0);

  final int maxConcurrent;

  Future<HiddenSessionBatchDeleteResult> delete({
    required Iterable<String> sessionIds,
    required HiddenSessionDelete deleteSession,
  }) async {
    final uniqueIds = <String>{};
    for (final rawId in sessionIds) {
      final sessionId = rawId.trim();
      if (sessionId.isNotEmpty) {
        uniqueIds.add(sessionId);
      }
    }

    if (uniqueIds.isEmpty) {
      return const HiddenSessionBatchDeleteResult(
        deletedIds: <String>{},
        failures: <String, Object>{},
      );
    }

    final pendingIds = uniqueIds.toList(growable: false);
    final deletedIds = <String>{};
    final failures = <String, Object>{};
    var nextIndex = 0;

    // 固定数量 worker 共享同步索引；Dart 单 isolate 会在 await 前完成索引领取，
    // 因此无需锁，同时可以把瞬时 Gateway 删除请求限制在确定范围内。
    Future<void> worker() async {
      while (nextIndex < pendingIds.length) {
        final currentIndex = nextIndex;
        nextIndex += 1;
        final sessionId = pendingIds[currentIndex];
        try {
          await deleteSession(sessionId);
          deletedIds.add(sessionId);
        } catch (error) {
          failures[sessionId] = error;
        }
      }
    }

    final workerCount = pendingIds.length < maxConcurrent
        ? pendingIds.length
        : maxConcurrent;
    await Future.wait(List.generate(workerCount, (_) => worker()));

    return HiddenSessionBatchDeleteResult(
      deletedIds: Set.unmodifiable(deletedIds),
      failures: Map.unmodifiable(failures),
    );
  }
}
