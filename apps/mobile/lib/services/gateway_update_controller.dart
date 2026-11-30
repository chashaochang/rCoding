import 'dart:async';
import 'package:flutter/foundation.dart';
import '../models/auth_config.dart';
import '../models/diagnostics_info.dart';
import '../models/gateway_update_status.dart';
import 'gateway_api.dart';
import 'gateway_api_exception.dart';

/// 控制器固定绑定所选空间；仅更新页前台轮询，写入结果不明时只读回查。
class GatewayUpdateController extends ChangeNotifier {
  GatewayUpdateController({
    required this.config,
    this.api = const GatewayApi(),
    this.pollInterval = const Duration(seconds: 2),
    this.reconnectTimeout = const Duration(minutes: 2),
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final AuthConfig config;
  final GatewayApi api;
  final Duration pollInterval;
  final Duration reconnectTimeout;
  final DateTime Function() _now;
  GatewayUpdateStatus? status;
  GatewayUpdateInfoModel? manifest;
  String? errorMessage;
  int errorRevision = 0;
  bool busy = false;
  bool completed = false;
  bool unavailable = false;
  bool _stale = false;
  bool _disposed = false;
  bool _active = true;
  bool _pollStopped = false;
  int _readFailures = 0;
  Timer? _timer;
  String _expectedVersion = '';
  DateTime? _reconnectUntil;
  DateTime? _confirmUntil;

  bool get reconnecting => _reconnectUntil != null;
  bool get working =>
      status?.installing == true || reconnecting || _confirmUntil != null;
  bool get canInstall =>
      !busy &&
      !_stale &&
      _active &&
      !unavailable &&
      !working &&
      !completed &&
      status?.supported == true &&
      status?.canRestart != true &&
      (status?.phase == 'idle' || status?.phase == 'failed') &&
      (manifest?.hasUpdate == true || status?.targetVersion.isNotEmpty == true);
  bool get canRestart =>
      !busy &&
      !_stale &&
      _active &&
      !unavailable &&
      !reconnecting &&
      status?.canRestart == true;
  String get targetVersion => status?.targetVersion.isNotEmpty == true
      ? status!.targetVersion
      : manifest?.hasUpdate == true
      ? manifest!.latestVersion
      : '';
  String get stage => completed
      ? 'completed'
      : reconnecting
      ? 'reconnecting'
      : _confirmUntil != null
      ? 'confirming'
      : status?.effectiveStage ?? 'checking';

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  void _error(String message) {
    if (errorMessage != message) {
      errorMessage = message;
      errorRevision++;
    }
  }

  void _accept(GatewayUpdateStatus next) {
    status = next;
    _stale = false;
    unavailable = false;
    _readFailures = 0;
    if (next.phase != 'idle') _confirmUntil = null;
    if (_expectedVersion.isNotEmpty &&
        next.currentVersion == _expectedVersion) {
      completed = true;
      _reconnectUntil = null;
      _confirmUntil = null;
      errorMessage = null;
      return;
    }
    if (next.phase == 'restarting' && _reconnectUntil == null) {
      _expectedVersion = next.targetVersion;
      _reconnectUntil = _now().add(reconnectTimeout);
    }
    if (next.phase == 'failed') {
      _reconnectUntil = null;
      _error(next.failureMessage);
    }
  }

  Future<void> refresh({bool metadata = true, bool manual = true}) async {
    if (_disposed || !_active || busy) return;
    _timer?.cancel();
    if (manual) {
      _pollStopped = false;
      errorMessage = null;
      if (_expectedVersion.isNotEmpty && !completed) {
        _reconnectUntil = _now().add(reconnectTimeout);
      }
    }
    if (_expired()) {
      _notify();
      return;
    }
    busy = true;
    _notify();
    try {
      final next = await api.fetchGatewayUpdateStatus(config);
      if (_disposed) return;
      _accept(next);
      // 安装能力与新版可用性分开判断，源码部署也要读取版本，避免同版误报更新。
      // 安装/重连只取轻量状态，诊断和版本清单仅在手动检查空闲网关时读取。
      if (metadata && !working && !next.canRestart && !completed) {
        final update = await api.fetchGatewayUpdateInfo(config);
        if (_disposed) return;
        manifest = update;
        if (manifest == null || manifest!.errorMessage.isNotEmpty) {
          _error('无法获取可用更新，请稍后重新检查。');
        }
      }
    } catch (error) {
      if (_disposed) return;
      _stale = true;
      _readFailures++;
      if (error is GatewayApiException &&
          const [401, 404].contains(error.statusCode)) {
        unavailable = true;
        _pollStopped = true;
        _reconnectUntil = null;
        _confirmUntil = null;
        _error(error.message);
      } else if (!working ||
          (!reconnecting && _confirmUntil == null && _readFailures >= 3)) {
        _pollStopped = true;
        _error('无法读取更新状态，请检查连接后重新检查。');
      }
    } finally {
      if (!_disposed) {
        busy = false;
        _expired();
        _notify();
        _schedule();
      }
    }
  }

  Future<void> install() async {
    if (!canInstall) return;
    await _write(restart: false);
  }

  Future<void> restart() async {
    if (!canRestart) return;
    await _write(restart: true);
  }

  Future<void> _write({required bool restart}) async {
    _timer?.cancel();
    busy = true;
    errorMessage = null;
    _pollStopped = false;
    if (restart) {
      _expectedVersion = status!.targetVersion;
      _reconnectUntil = _now().add(reconnectTimeout);
    } else {
      _confirmUntil = _now().add(reconnectTimeout);
    }
    _notify();
    try {
      final next = restart
          ? await api.restartGatewayUpdate(config)
          : await api.downloadGatewayUpdate(config);
      if (!_disposed) _accept(next);
    } catch (error) {
      if (_disposed) return;
      // 明确拒绝时提示原因；超时/断线/5xx 不重发 POST，保留等待状态并回查。
      if (error is GatewayApiException && (error.statusCode ?? 500) < 500) {
        _reconnectUntil = null;
        _confirmUntil = null;
        if (const [401, 404].contains(error.statusCode)) unavailable = true;
        _error(error.message);
        if (error.statusCode == 409) {
          try {
            final next = await api.fetchGatewayUpdateStatus(config);
            if (!_disposed) _accept(next);
          } catch (_) {
            /* 保留明确拒绝信息，用户可重新检查。 */
          }
        }
      }
    } finally {
      if (!_disposed) {
        busy = false;
        _expired();
        _notify();
        _schedule();
      }
    }
  }

  bool _expired() {
    final deadline = _reconnectUntil ?? _confirmUntil;
    if (deadline == null || _now().isBefore(deadline)) return false;
    final wasRestart = reconnecting;
    _reconnectUntil = null;
    _confirmUntil = null;
    _pollStopped = true;
    _stale = true;
    _error(
      wasRestart ? '尚未确认新版本生效，请检查 Gateway 服务后重新检查。' : '尚未确认安装是否开始，请检查连接后重新检查。',
    );
    return true;
  }

  void _schedule() {
    _timer?.cancel();
    if (!_disposed &&
        _active &&
        !_pollStopped &&
        working &&
        !completed &&
        !unavailable) {
      // 每次请求完成后才计时，不使用周期 Timer，避免慢连接积压请求。
      _timer = Timer(
        pollInterval,
        () => unawaited(refresh(metadata: false, manual: false)),
      );
    }
  }

  void setActive(bool active) {
    if (_disposed || _active == active) return;
    _active = active;
    _timer?.cancel();
    if (active) unawaited(refresh(metadata: manifest == null, manual: false));
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    super.dispose();
  }
}
