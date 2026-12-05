import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/app_text.dart';
import '../models/gateway_namespace.dart';
import '../services/gateway_namespace_repository.dart';
import '../services/local_storage_service.dart';
import '../services/update_manifest_api.dart';
import '../widgets/app_toast.dart';
import 'gateway_connection_screen.dart';
import 'gateway_console_screen.dart';
import 'harmony_install_screen.dart';
import 'settings_screen.dart';

class HarmonyDesktopWorkspace extends StatefulWidget {
  const HarmonyDesktopWorkspace({
    super.key,
    required this.namespace,
    required this.namespaceRepository,
    required this.storageService,
    required this.onNamespaceChanged,
    required this.entryContent,
  });

  final GatewayNamespace? namespace;
  final GatewayNamespaceRepository namespaceRepository;
  final LocalStorageService storageService;
  final ValueChanged<GatewayNamespace?> onNamespaceChanged;
  final Widget entryContent;

  @override
  State<HarmonyDesktopWorkspace> createState() =>
      _HarmonyDesktopWorkspaceState();
}

class _HarmonyDesktopWorkspaceState extends State<HarmonyDesktopWorkspace> {
  static const _channel = MethodChannel('rcodex/harmony_desktop');
  static const _desktopHapDownloadUrl =
      'https://dl.rcoding.hmos.site/rcoding/rCoding-latest.hap';
  final _reloadRequests = ValueNotifier(0);
  final _backRequests = ValueNotifier(0);
  final _forwardRequests = ValueNotifier(0);
  final _updateManifestApi = UpdateManifestApi();
  bool _toolOpen = false;
  bool _canGoBack = false;
  bool _canGoForward = false;
  bool _appUpdateAvailable = false;
  String _petState = 'offline';
  String _petTitle = '';
  int _petUnreadCount = 0;
  final _focusSessionComposerRequests = ValueNotifier(0);

  @override
  void initState() {
    super.initState();
    _channel.setMethodCallHandler(_handleAction);
    unawaited(_publishToolbarState());
    unawaited(_checkAppUpdate());
  }

  @override
  void didUpdateWidget(HarmonyDesktopWorkspace oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.namespace?.id != widget.namespace?.id ||
        oldWidget.namespace?.name != widget.namespace?.name) {
      _canGoBack = false;
      _canGoForward = false;
      _petState = widget.namespace == null ? 'offline' : 'idle';
      _petTitle = '';
      _petUnreadCount = 0;
      unawaited(_publishToolbarState());
    }
  }

  @override
  void dispose() {
    _channel.setMethodCallHandler(null);
    _reloadRequests.dispose();
    _backRequests.dispose();
    _forwardRequests.dispose();
    _focusSessionComposerRequests.dispose();
    super.dispose();
  }

  Future<void> _checkAppUpdate() async {
    try {
      final manifest = await _updateManifestApi.fetchManifest(
        UpdateManifestApi.publicManifestUrl,
      );
      final status = await _updateManifestApi.buildAppStatus(manifest);
      if (!mounted) {
        return;
      }
      setState(() {
        _appUpdateAvailable = status.hasUpdate || status.forceUpgrade;
      });
      unawaited(_publishToolbarState());
    } catch (_) {
      // 更新检查失败不打扰工作区，也不显示一个无法确认的更新入口。
    }
  }

  Future<void> _publishToolbarState() async {
    try {
      // 只同步窗口显示和按钮状态，连接地址和凭据不经过标题栏通道。
      await _channel.invokeMethod<void>('setToolbarState', {
        'namespace': widget.namespace?.name ?? '',
        'toolOpen': _toolOpen,
        'canGoBack': _canGoBack,
        'canGoForward': _canGoForward,
        'appUpdateAvailable': _appUpdateAvailable,
        'petState': _petState,
        'petTitle': _petTitle,
        'petUnreadCount': _petUnreadCount,
        'userInitials': _userInitials,
      });
    } on MissingPluginException {
      // 非鸿蒙桌面测试环境没有窗口桥。
    } on PlatformException {
      // 窗口关闭时可能不再接受状态更新。
    }
  }

  Future<void> _handleAction(MethodCall call) async {
    if (!mounted) {
      return;
    }
    if (call.method == 'petError') {
      AppToast.showError(context, context.tr('桌面宠物无法显示，请检查鸿蒙浮窗权限后重试。'));
      return;
    }
    if (call.method == 'petClicked') {
      _focusSessionComposerRequests.value++;
      return;
    }
    if (_toolOpen || ModalRoute.of(context)?.isCurrent != true) {
      return;
    }
    final namespace = widget.namespace;
    switch (call.method) {
      case 'back':
        if (namespace != null && _canGoBack) {
          _backRequests.value++;
        }
      case 'forward':
        if (namespace != null && _canGoForward) {
          _forwardRequests.value++;
        }
      case 'refresh':
        if (namespace != null) _reloadRequests.value++;
      case 'gateway':
        if (namespace != null) {
          unawaited(
            _openTool(
              () => Navigator.of(context).push<void>(
                MaterialPageRoute(
                  builder: (_) => GatewayConnectionScreen(
                    namespace: namespace,
                    namespaceRepository: widget.namespaceRepository,
                    storageService: widget.storageService,
                    onNamespaceChanged: widget.onNamespaceChanged,
                  ),
                ),
              ),
            ),
          );
        }
      case 'install':
        unawaited(
          _openTool(
            () => Navigator.of(context).push<void>(
              MaterialPageRoute(
                builder: (_) => const HarmonyInstallScreen(),
              ),
            ),
          ),
        );
      case 'appUpdate':
        unawaited(_openTool(_openAppUpdate));
      case 'settings':
        if (namespace != null) {
          unawaited(
            _openTool(
              () => Navigator.of(context).push<void>(
                MaterialPageRoute(
                  builder: (_) => SettingsScreen(
                    namespace: namespace,
                    namespaceRepository: widget.namespaceRepository,
                    storageService: widget.storageService,
                    onNamespaceChanged: widget.onNamespaceChanged,
                    serviceStatusLabel: AppText.current('已连接'),
                    lastRefreshAt: null,
                  ),
                ),
              ),
            ),
          );
        }
      case 'logout':
        if (namespace != null) {
          unawaited(_openTool(_logout));
        }
    }
  }

  void _handleSessionStateChanged(Map<String, dynamic> state) {
    final next = switch (state['state']) {
      'offline' => 'offline',
      'working' => 'working',
      'needs_input' => 'needs_input',
      'ready' => 'ready',
      'blocked' => 'blocked',
      'idle' => 'idle',
      _ => widget.namespace == null ? 'offline' : 'idle',
    };
    final rawTitle = state['title'] is String
        ? (state['title'] as String).trim()
        : '';
    final title = rawTitle.length > 120 ? rawTitle.substring(0, 120) : rawTitle;
    final unreadCount = state['unreadCount'] is num
        ? (state['unreadCount'] as num).clamp(0, 9999).toInt()
        : 0;
    if (_petState == next &&
        _petTitle == title &&
        _petUnreadCount == unreadCount) {
      return;
    }
    _petState = next;
    _petTitle = title;
    _petUnreadCount = unreadCount;
    unawaited(_publishToolbarState());
  }

  String get _userInitials {
    final username = widget.namespace?.config.username.trim() ?? '';
    if (username.isEmpty) {
      return 'rC';
    }
    return String.fromCharCodes(username.runes.take(2)).toUpperCase();
  }

  void _handleNavigationStateChanged(bool canGoBack, bool canGoForward) {
    if (!mounted ||
        (_canGoBack == canGoBack && _canGoForward == canGoForward)) {
      return;
    }
    setState(() {
      _canGoBack = canGoBack;
      _canGoForward = canGoForward;
    });
    unawaited(_publishToolbarState());
  }

  Future<void> _openAppUpdate() async {
    final opened = await launchUrl(
      Uri.parse(_desktopHapDownloadUrl),
      mode: LaunchMode.externalApplication,
    );
    if (!opened && mounted) {
      AppToast.showError(context, context.tr('打开链接失败。'));
    }
  }

  Future<void> _logout() async {
    if (widget.namespace == null) {
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(dialogContext.tr('退出登录')),
        content: Text(dialogContext.tr('将移除当前空间保存在本机的登录信息。')),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text(dialogContext.tr('取消')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(dialogContext.tr('退出登录')),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) {
      return;
    }
    final next = await widget.namespaceRepository.removeActive();
    if (mounted) {
      widget.onNamespaceChanged(next);
    }
  }

  Future<void> _openTool(Future<void> Function() open) async {
    _toolOpen = true;
    unawaited(_publishToolbarState());
    try {
      await open();
    } finally {
      _toolOpen = false;
      if (mounted) unawaited(_publishToolbarState());
    }
  }

  @override
  Widget build(BuildContext context) {
    final namespace = widget.namespace;
    if (namespace == null) return widget.entryContent;
    return GatewayConsoleScreen(
      // 更换空间立即替换 WebView，不叠放两个原生视图。
      key: ObjectKey(namespace),
      config: namespace.config,
      showAppBar: false,
      reloadRequests: _reloadRequests,
      backRequests: _backRequests,
      forwardRequests: _forwardRequests,
      onNavigationStateChanged: _handleNavigationStateChanged,
      focusSessionComposerRequests: _focusSessionComposerRequests,
      onSessionStateChanged: _handleSessionStateChanged,
    );
  }
}
