import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_namespace.dart';
import '../models/session_open_request.dart';
import '../services/gateway_namespace_repository.dart';
import '../services/gateway_connection_path_tracker.dart';
import '../services/local_storage_service.dart';
import '../services/session_open_request_service.dart';
import '../widgets/app_motion_switcher.dart';
import '../widgets/app_toast.dart';
import 'harmony_desktop_workspace.dart';
import 'login_screen.dart';
import 'sessions_screen.dart';

typedef AppShellSessionsBuilder =
    Widget Function(
      GatewayNamespace namespace,
      String? requestedSessionId,
      int requestSequence,
    );

class AppShell extends StatefulWidget {
  const AppShell({
    super.key,
    this.storageService,
    this.namespaceRepository,
    this.sessionOpenRequestService,
    this.sessionsBuilder,
    this.harmonyDesktop = false,
  });

  final LocalStorageService? storageService;
  final GatewayNamespaceRepository? namespaceRepository;
  final SessionOpenRequestService? sessionOpenRequestService;
  final AppShellSessionsBuilder? sessionsBuilder;
  final bool harmonyDesktop;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  late final LocalStorageService _storageService =
      widget.storageService ?? LocalStorageService();
  late final GatewayNamespaceRepository _namespaceRepository =
      widget.namespaceRepository ??
      GatewayNamespaceRepository(localStorageService: _storageService);
  late final SessionOpenRequestService _sessionOpenRequestService =
      widget.sessionOpenRequestService ?? SessionOpenRequestService.instance;
  late Future<GatewayNamespace?> _namespaceFuture;
  Future<void> _sessionOpenRequestQueue = Future.value();
  StreamSubscription<SessionOpenRequest>? _sessionOpenRequestSubscription;
  String? _requestedSessionId;
  int _sessionOpenRequestSequence = 0;

  @override
  void initState() {
    super.initState();
    GatewayConnectionPathTracker.instance.reset();
    if (!widget.harmonyDesktop) {
      _sessionOpenRequestSubscription = _sessionOpenRequestService.requests
          .listen(_enqueueSessionOpenRequest);
    }
    _namespaceFuture = _loadActiveNamespace();
    if (!widget.harmonyDesktop) {
      unawaited(_sessionOpenRequestService.initialize());
    }
  }

  @override
  void dispose() {
    _sessionOpenRequestSubscription?.cancel();
    super.dispose();
  }

  Future<GatewayNamespace?> _loadActiveNamespace() async {
    return (await _namespaceRepository.load()).active;
  }

  void _handleLoginSuccess(AuthConfig config) {
    GatewayConnectionPathTracker.instance.reset();
    setState(() {
      _requestedSessionId = null;
      _namespaceFuture = _namespaceRepository.createInitial(config);
    });
  }

  void _handleNamespaceChanged(GatewayNamespace? namespace) {
    GatewayConnectionPathTracker.instance.reset();
    setState(() {
      _requestedSessionId = null;
      _namespaceFuture = Future.value(namespace);
    });
  }

  void _enqueueSessionOpenRequest(SessionOpenRequest request) {
    final requestSequence = ++_sessionOpenRequestSequence;
    // 空间切换会写入活动配置，必须保持点击顺序，避免并发完成顺序反转。
    _sessionOpenRequestQueue = _sessionOpenRequestQueue.then(
      (_) => _handleSessionOpenRequest(request, requestSequence),
    );
  }

  Future<void> _handleSessionOpenRequest(
    SessionOpenRequest request,
    int requestSequence,
  ) async {
    try {
      final namespace = await _namespaceRepository.activate(
        request.namespaceId,
      );
      if (!mounted || requestSequence != _sessionOpenRequestSequence) {
        return;
      }
      GatewayConnectionPathTracker.instance.reset();
      setState(() {
        _requestedSessionId = request.sessionId;
        _namespaceFuture = Future.value(namespace);
      });
    } catch (_) {
      if (!mounted || requestSequence != _sessionOpenRequestSequence) {
        return;
      }
      setState(() {
        _requestedSessionId = null;
      });
      AppToast.showError(context, context.tr('找不到要打开的空间。'));
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<GatewayNamespace?>(
      future: _namespaceFuture,
      builder: (context, snapshot) {
        final loading = snapshot.connectionState != ConnectionState.done;
        final namespace = loading ? null : snapshot.data;
        if (widget.harmonyDesktop) {
          // 原生工具栏在未连接网关时也能打开本机安装面板。
          return HarmonyDesktopWorkspace(
            namespace: namespace,
            namespaceRepository: _namespaceRepository,
            storageService: _storageService,
            onNamespaceChanged: _handleNamespaceChanged,
            entryContent: _buildEntryContent(loading),
          );
        }
        late final Widget content;
        if (namespace == null) {
          content = _buildEntryContent(loading);
        } else {
          final sessionsBuilder = widget.sessionsBuilder;
          content = KeyedSubtree(
            key: ValueKey('app-shell-sessions-${namespace.id}'),
            child: sessionsBuilder != null
                ? sessionsBuilder(
                    namespace,
                    _requestedSessionId,
                    _sessionOpenRequestSequence,
                  )
                : SessionsScreen(
                    namespace: namespace,
                    namespaceRepository: _namespaceRepository,
                    storageService: _storageService,
                    onNamespaceChanged: _handleNamespaceChanged,
                    requestedSessionId: _requestedSessionId,
                    requestedSessionRequestId: _sessionOpenRequestSequence,
                  ),
          );
        }
        return AppMotionSwitcher(child: content);
      },
    );
  }

  Widget _buildEntryContent(bool loading) {
    if (loading) {
      return const Scaffold(
        key: ValueKey('app-shell-loading'),
        body: Center(child: CircularProgressIndicator()),
      );
    }
    return LoginScreen(
      key: const ValueKey('app-shell-login'),
      storageService: _storageService,
      onLoginSuccess: _handleLoginSuccess,
    );
  }
}
