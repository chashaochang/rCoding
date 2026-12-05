import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../screens/harmony_install_screen.dart';

/// 接收系统文件打开事件，缓存只在对应安装页存续期间保留。
class HarmonyFileOpenHandler extends StatefulWidget {
  const HarmonyFileOpenHandler({
    super.key,
    required this.navigatorKey,
    required this.enabled,
    required this.child,
    this.channel = const MethodChannel('rcodex/harmony_file_open'),
  });

  final GlobalKey<NavigatorState> navigatorKey;
  final bool enabled;
  final Widget child;
  final MethodChannel channel;

  @override
  State<HarmonyFileOpenHandler> createState() => _HarmonyFileOpenHandlerState();
}

class _HarmonyFileOpenHandlerState extends State<HarmonyFileOpenHandler> {
  bool _checking = false;
  bool _checkAgain = false;
  bool _importing = false;

  @override
  void initState() {
    super.initState();
    if (!widget.enabled) return;
    widget.channel.setMethodCallHandler(_handleMethod);
    WidgetsBinding.instance.addPostFrameCallback((_) => _requestPending());
  }

  @override
  void dispose() {
    if (widget.enabled) widget.channel.setMethodCallHandler(null);
    super.dispose();
  }

  Future<void> _handleMethod(MethodCall call) async {
    if (call.method == 'available') _requestPending();
  }

  void _requestPending() {
    if (!mounted || !widget.enabled) return;
    if (_checking) {
      _checkAgain = true;
      return;
    }
    unawaited(_takePending());
  }

  Future<void> _takePending() async {
    _checking = true;
    setState(() => _importing = true);
    try {
      do {
        _checkAgain = false;
        final raw = await widget.channel.invokeMethod<String>(
          'takePendingPackage',
        );
        if (raw == null) continue;
        final value = jsonDecode(raw) as Map<String, dynamic>;
        final path = value['path'] as String?;
        if (!mounted) {
          if (path != null) await _releasePackage();
          return;
        }
        final error = value['error'] as String?;
        if (error != null) {
          if (error != 'cancelled') _showError(error);
        } else if (path != null) {
          unawaited(_openPackage(path, value['name']! as String));
        }
        // 一次取件只消费一个事件，继续排空有界槽位中的错误或文件。
        _checkAgain = true;
      } while (mounted && _checkAgain);
    } on PlatformException {
      if (mounted) _showError('read_failed');
    } on MissingPluginException {
      // 非鸿蒙平台不会启用；引擎退出时也可能先移除原生通道。
    } on FormatException {
      if (mounted) _showError('read_failed');
    } finally {
      _checking = false;
      if (mounted) setState(() => _importing = false);
    }
  }

  Future<void> _openPackage(String path, String name) async {
    try {
      final navigator = widget.navigatorKey.currentState;
      if (navigator == null) return;
      await navigator.push<void>(
        MaterialPageRoute(
          builder: (_) =>
              HarmonyInstallScreen(file: File(path), fileName: name),
        ),
      );
    } finally {
      await _releasePackage();
    }
  }

  Future<void> _releasePackage() async {
    try {
      await widget.channel.invokeMethod<void>('releasePackage');
    } on PlatformException {
      // 原生启动时也会清理本功能遗留缓存。
    } on MissingPluginException {
      // 应用退出期间通道可能已经销毁。
    }
  }

  void _showError(String code) {
    final message = switch (code) {
      'busy' => '请先关闭当前外部安装包，再打开其他文件',
      'multiple' => '一次只能打开一个 HAP 文件',
      'invalid' => '请选择有效的 HAP 文件',
      'size' => '安装包须大于 0 且不超过 1 GiB',
      'space' => '本机可用空间不足，请清理后重试',
      'changed' => '安装包在读取期间发生变化，请重新打开',
      _ => '无法读取安装包，请从文件管理重新打开',
    };
    final context = widget.navigatorKey.currentContext;
    if (context == null) return;
    final messenger = ScaffoldMessenger.maybeOf(context);
    messenger?.hideCurrentSnackBar();
    messenger?.showSnackBar(SnackBar(content: Text(context.tr(message))));
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        widget.child,
        if (_importing)
          Positioned(
            top: MediaQuery.paddingOf(context).top,
            left: 0,
            right: 0,
            child: Semantics(
              label: context.tr('正在导入安装包'),
              child: const LinearProgressIndicator(),
            ),
          ),
      ],
    );
  }
}
