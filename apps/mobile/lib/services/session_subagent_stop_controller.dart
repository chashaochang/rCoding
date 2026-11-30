import 'dart:async';

import 'package:flutter/foundation.dart';

import '../models/session_subagent_snapshot.dart';

typedef LoadSubagentStopTargets =
    Future<Map<String, String>> Function(String sessionId);
typedef SendSubagentStop =
    Future<Map<String, String>> Function(String sessionId, List<String> ids);

/// 一个会话共用一个刷新器；仅有活动任务且页面可见时刷新，不给每张卡建定时器。
class SessionSubagentStopController extends ChangeNotifier {
  SessionSubagentStopController({required this.load, required this.send});

  final LoadSubagentStopTargets load;
  final SendSubagentStop send;
  String _sessionId = '';
  Set<String> _active = {};
  Map<String, String> _targets = {};
  final Set<String> _pending = {};
  final Set<String> _requested = {};
  Timer? _timer;
  bool _visible = true;
  bool _disposed = false;
  bool _fetching = false;
  int _generation = 0;

  String? status(String? id) {
    if (id == null || !_active.contains(id)) return null;
    if (_pending.contains(id) || _requested.contains(id)) return 'pending';
    final value = _targets[id];
    if (value == null) return null;
    return value == 'pending' || value == 'requested' ? 'pending' : 'ready';
  }

  void sync(String sessionId, List<SessionSubagentModel> agents) {
    final next = agents
        .take(20)
        .where((a) => a.isRunning || a.isWaitingApproval || a.isPending)
        .map((a) => a.threadId)
        .whereType<String>()
        .where((id) => id.isNotEmpty)
        .toSet();
    final changedSession = sessionId != _sessionId;
    if (!changedSession && setEquals(next, _active)) return;
    if (changedSession) {
      _generation++;
      _targets = {};
      _pending.clear();
      _requested.clear();
      _fetching = false;
    }
    _sessionId = sessionId;
    _active = next;
    _requested.removeWhere((id) => !next.contains(id));
    _targets.removeWhere((id, _) => !next.contains(id));
    _timer?.cancel();
    unawaited(refresh());
  }

  void setVisible(bool value) {
    if (_visible == value) return;
    _visible = value;
    _timer?.cancel();
    if (value) unawaited(refresh());
  }

  Future<void> refresh() async {
    if (_disposed ||
        !_visible ||
        _active.isEmpty ||
        _sessionId.isEmpty ||
        _fetching) {
      return;
    }
    final generation = _generation;
    _fetching = true;
    try {
      final targets = await load(
        _sessionId,
      ).timeout(const Duration(seconds: 30));
      if (!_current(generation)) return;
      _targets = Map.of(targets)..removeWhere((id, _) => !_active.contains(id));
      _requested.removeWhere((id) => targets[id] == 'failed');
    } catch (_) {
      if (_current(generation)) _targets = {};
    } finally {
      if (_current(generation)) {
        _fetching = false;
        _timer?.cancel();
        if (_visible && _active.isNotEmpty) {
          _timer = Timer(const Duration(seconds: 3), refresh);
        }
        notifyListeners();
      }
    }
  }

  Future<String?> stop(
    List<String> threadIds,
    Future<bool> Function(int count) confirm,
  ) async {
    if (_disposed || !_visible) return null;
    final ids = threadIds
        .toSet()
        .where((id) => status(id) == 'ready')
        .take(20)
        .toList(growable: false);
    if (ids.isEmpty) return null;
    final generation = _generation;
    final session = _sessionId;
    // 在弹框前冻结集合并锁住按钮，后来的任务不会被批量停止。
    _pending.addAll(ids);
    notifyListeners();
    try {
      if (!await confirm(ids.length) || !_current(generation) || !_visible) {
        return null;
      }
      if (!ids.any(_active.contains)) return null;
      final results = await send(
        session,
        ids,
      ).timeout(const Duration(seconds: 30));
      if (!_current(generation)) return null;
      for (final id in ids) {
        if (results.containsKey(id)) _targets[id] = results[id]!;
        if (const ['requested', 'pending'].contains(results[id])) {
          _requested.add(id);
        }
      }
      // 缺失回执也算未确认，不能将 HTTP 成功等同于所有任务已停止。
      return ids.every(
            (id) => const ['requested', 'pending'].contains(results[id]),
          )
          ? '停止请求已发送，正在等待确认。'
          : '部分 Agent 未能停止，请检查状态后重试。';
    } catch (_) {
      return _current(generation) ? '停止请求未能确认，请刷新状态后重试。' : null;
    } finally {
      if (_current(generation)) {
        _pending.removeAll(ids);
        notifyListeners();
        unawaited(refresh());
      }
    }
  }

  bool _current(int generation) => !_disposed && _generation == generation;

  @override
  void dispose() {
    _disposed = true;
    _generation++;
    _timer?.cancel();
    super.dispose();
  }
}
