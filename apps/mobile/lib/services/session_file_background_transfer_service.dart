import 'dart:async';

import 'package:flutter/services.dart';

import 'session_file_download_speed.dart';

enum SessionFileDownloadOutcome { completed, failed, cancelled }

class SessionFileBackgroundTransferLease {
  SessionFileBackgroundTransferLease._(this._supported, this._taskId);

  static const _channel = MethodChannel('rcodex/session_file');
  final bool _supported;
  final String _taskId;
  final _clock = Stopwatch()..start();
  final _speed = SessionFileDownloadSpeedMeter();
  double _lastBytesPerSecond = 0;
  bool _released = false;
  Timer? _timer;
  Future<void>? _sending;
  bool _dirty = false;
  int _received = 0;
  int? _total;

  void updateProgress(int received, int? total) {
    if (!_supported || _released) return;
    if (_timer == null &&
        _sending == null &&
        !_dirty &&
        _lastBytesPerSecond == 0) {
      // 长时间无数据后以新一轮采样计时，不把停滞时间摊入恢复后的当前速度。
      _speed.reset(_received, _clock.elapsed);
    }
    if (received > _received) _received = received;
    if (total != null && total > 0) _total = total;
    _dirty = true;
    _scheduleUpdate();
  }

  void _scheduleUpdate() {
    if (_released ||
        (!_dirty && _lastBytesPerSecond == 0) ||
        _timer != null ||
        _sending != null) {
      return;
    }
    // 多连接每个数据块都可能回调，只保留最新值；通知最多每秒更新一次。
    _timer = Timer(const Duration(seconds: 1), () {
      _timer = null;
      _dirty = false;
      // 正速度后即使没有新的网络块，也补一次采样把停滞速度归零，然后停止定时器。
      _lastBytesPerSecond = _speed.sample(_received, _clock.elapsed);
      final sending = _invoke('updateBackgroundDownload', {
        'taskId': _taskId,
        'received': _received,
        'total': _total,
        'bytesPerSecond': _lastBytesPerSecond,
      });
      _sending = sending;
      unawaited(
        sending.then((_) {
          _sending = null;
          _scheduleUpdate();
        }),
      );
    });
  }

  Future<void> release({
    SessionFileDownloadOutcome outcome = SessionFileDownloadOutcome.cancelled,
  }) async {
    if (!_supported || _released) return;
    _released = true;
    _timer?.cancel();
    _timer = null;
    _clock.stop();
    // 等待在途进度写入，再发送终态，防止完成后迟到进度把通知恢复成下载中。
    await _sending;
    await _invoke('endBackgroundDownload', {
      'taskId': _taskId,
      'outcome': outcome.name,
    });
  }

  Future<void> _invoke(String method, Map<String, Object?> arguments) async {
    try {
      await _channel.invokeMethod<void>(method, arguments);
    } on MissingPluginException {
      // 非鸿蒙平台没有连续后台任务能力，下载本身继续正常收尾。
    } on PlatformException {
      // 后台任务可能已被系统回收，释放失败不覆盖下载结果。
    } catch (_) {
      // 测试环境或引擎尚未初始化时同样按不支持处理。
    }
  }
}

class SessionFileBackgroundTransferService {
  const SessionFileBackgroundTransferService();

  static const _channel = MethodChannel('rcodex/session_file');
  static int _sequence = 0;

  Future<SessionFileBackgroundTransferLease> acquire({
    String fileName = 'download',
  }) async {
    final taskId = '${DateTime.now().microsecondsSinceEpoch}-${_sequence++}';
    try {
      final active = await _channel.invokeMethod<bool>(
        'beginBackgroundDownload',
        {'taskId': taskId, 'fileName': fileName},
      );
      // 保活未获准时仍可显示普通下载通知，并在结束时正确清理。
      return SessionFileBackgroundTransferLease._(active != null, taskId);
    } on MissingPluginException {
      return SessionFileBackgroundTransferLease._(false, taskId);
    } on PlatformException {
      // 权限被拒绝或设备不支持时仍允许前台下载。
      return SessionFileBackgroundTransferLease._(false, taskId);
    } catch (_) {
      return SessionFileBackgroundTransferLease._(false, taskId);
    }
  }
}
