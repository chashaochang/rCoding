import 'dart:async';

import 'package:flutter/services.dart';

import '../models/gateway_event.dart';

class WidgetRefreshService {
  WidgetRefreshService._();

  static final WidgetRefreshService instance = WidgetRefreshService._();
  static const MethodChannel _channel = MethodChannel('rcoding/widget');

  Timer? _debounceTimer;
  DateTime? _lastRefreshAt;

  Future<void> refreshNow() => _refresh();

  void requestRefreshForEvent(GatewayEvent event) {
    if (!_shouldRefresh(event.type)) {
      return;
    }

    _debounceTimer?.cancel();
    _debounceTimer = Timer(const Duration(milliseconds: 1200), () {
      unawaited(_refresh());
    });
  }

  bool _shouldRefresh(String eventType) {
    return switch (eventType) {
      'session-status' ||
      'session-output' ||
      'session-user-input' ||
      'approval-requested' ||
      'approval-resolved' ||
      'input-requested' ||
      'input-resolved' ||
      'session-finished' => true,
      _ => false,
    };
  }

  Future<void> _refresh() async {
    final now = DateTime.now();
    final lastRefreshAt = _lastRefreshAt;
    if (lastRefreshAt != null &&
        now.difference(lastRefreshAt).inMilliseconds < 2500) {
      return;
    }
    _lastRefreshAt = now;

    try {
      await _channel.invokeMethod<bool>('refreshWidgets');
    } on MissingPluginException {
      // 测试环境或非 Android 平台没有原生小组件通道，直接忽略。
    } on PlatformException {
      // 小组件刷新失败不应影响会话主流程，等待下一次事件或系统定时刷新即可。
    }
  }
}
