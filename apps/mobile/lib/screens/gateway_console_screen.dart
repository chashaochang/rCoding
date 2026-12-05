import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../services/gateway_connection_resolver.dart';
import '../services/gateway_console_launch_plan.dart';

typedef GatewayConsoleContentBuilder =
    Widget Function(
      BuildContext context,
      GatewayConsoleLaunchPlan plan,
      VoidCallback reload,
    );

typedef GatewayConsoleNavigationStateChanged =
    void Function(bool canGoBack, bool canGoForward);

typedef GatewayConsoleSessionStateChanged =
    void Function(Map<String, dynamic> state);

class GatewayConsoleScreen extends StatefulWidget {
  const GatewayConsoleScreen({
    super.key,
    required this.config,
    this.resolver = const GatewayConnectionResolver(),
    this.contentBuilder,
    this.showAppBar = true,
    this.reloadRequests,
    this.backRequests,
    this.forwardRequests,
    this.onNavigationStateChanged,
    this.focusSessionComposerRequests,
    this.onSessionStateChanged,
  });

  final AuthConfig config;
  final GatewayConnectionResolver resolver;
  final GatewayConsoleContentBuilder? contentBuilder;
  final bool showAppBar;
  final Listenable? reloadRequests;
  final Listenable? backRequests;
  final Listenable? forwardRequests;
  final GatewayConsoleNavigationStateChanged? onNavigationStateChanged;
  final Listenable? focusSessionComposerRequests;
  final GatewayConsoleSessionStateChanged? onSessionStateChanged;

  @override
  State<GatewayConsoleScreen> createState() => _GatewayConsoleScreenState();
}

class _GatewayConsoleScreenState extends State<GatewayConsoleScreen> {
  GatewayConsoleLaunchPlan? _plan;
  String? _errorMessage;
  bool _resolving = true;
  int _generation = 0;

  @override
  void initState() {
    super.initState();
    widget.reloadRequests?.addListener(_reload);
    unawaited(_prepareConsole());
  }

  @override
  void didUpdateWidget(GatewayConsoleScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.reloadRequests != widget.reloadRequests) {
      oldWidget.reloadRequests?.removeListener(_reload);
      widget.reloadRequests?.addListener(_reload);
    }
  }

  @override
  void dispose() {
    widget.reloadRequests?.removeListener(_reload);
    super.dispose();
  }

  void _reload() {
    if (!_resolving) {
      unawaited(_prepareConsole());
    }
  }

  Future<void> _prepareConsole() async {
    setState(() {
      _generation += 1;
      _plan = null;
      _errorMessage = null;
      _resolving = true;
    });

    try {
      final effectiveConfig = await widget.resolver.resolve(widget.config);
      if (!mounted) {
        return;
      }
      setState(() {
        _plan = GatewayConsoleLaunchPlan.fromConfig(effectiveConfig);
        _resolving = false;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst(
          RegExp(r'^(?:Exception|FormatException):\s*'),
          '',
        );
        _resolving = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: widget.showAppBar
          ? AppBar(
              title: Text(
                context.tr('Gateway Web 管理台'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
              actions: [
                IconButton(
                  onPressed: _resolving ? null : _reload,
                  tooltip: context.tr('重新加载'),
                  icon: const Icon(Icons.refresh_rounded),
                ),
              ],
            )
          : null,
      body: SafeArea(child: _buildBody(context)),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (_resolving) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const CircularProgressIndicator(),
            const SizedBox(height: 14),
            Text(context.tr('正在打开 Gateway Web 管理台')),
          ],
        ),
      );
    }

    final errorMessage = _errorMessage;
    if (errorMessage != null) {
      return _GatewayConsoleErrorView(
        message: errorMessage,
        onRetry: _prepareConsole,
      );
    }

    final plan = _plan;
    if (plan == null) {
      return _GatewayConsoleErrorView(
        message: context.tr('页面加载失败，请重试。'),
        onRetry: _prepareConsole,
      );
    }

    final contentBuilder = widget.contentBuilder;
    if (contentBuilder != null) {
      return contentBuilder(context, plan, _prepareConsole);
    }
    return _GatewayConsoleWebView(
      key: ValueKey(_generation),
      plan: plan,
      backRequests: widget.backRequests,
      forwardRequests: widget.forwardRequests,
      onNavigationStateChanged: widget.onNavigationStateChanged,
      focusSessionComposerRequests: widget.focusSessionComposerRequests,
      onSessionStateChanged: widget.onSessionStateChanged,
    );
  }
}

class _GatewayConsoleWebView extends StatefulWidget {
  const _GatewayConsoleWebView({
    super.key,
    required this.plan,
    this.backRequests,
    this.forwardRequests,
    this.onNavigationStateChanged,
    this.focusSessionComposerRequests,
    this.onSessionStateChanged,
  });

  final GatewayConsoleLaunchPlan plan;
  final Listenable? backRequests;
  final Listenable? forwardRequests;
  final GatewayConsoleNavigationStateChanged? onNavigationStateChanged;
  final Listenable? focusSessionComposerRequests;
  final GatewayConsoleSessionStateChanged? onSessionStateChanged;

  @override
  State<_GatewayConsoleWebView> createState() => _GatewayConsoleWebViewState();
}

class _GatewayConsoleWebViewState extends State<_GatewayConsoleWebView> {
  WebViewController? _controller;
  String? _errorMessage;
  bool _loading = true;
  bool _bootstrapPending = true;
  bool _navigationBusy = false;
  bool _focusComposerPending = false;
  int _progress = 0;

  @override
  void initState() {
    super.initState();
    widget.backRequests?.addListener(_requestBack);
    widget.forwardRequests?.addListener(_requestForward);
    widget.focusSessionComposerRequests?.addListener(_focusSessionComposer);
    _open();
  }

  @override
  void didUpdateWidget(_GatewayConsoleWebView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.backRequests != widget.backRequests) {
      oldWidget.backRequests?.removeListener(_requestBack);
      widget.backRequests?.addListener(_requestBack);
    }
    if (oldWidget.forwardRequests != widget.forwardRequests) {
      oldWidget.forwardRequests?.removeListener(_requestForward);
      widget.forwardRequests?.addListener(_requestForward);
    }
    if (oldWidget.focusSessionComposerRequests !=
        widget.focusSessionComposerRequests) {
      oldWidget.focusSessionComposerRequests?.removeListener(
        _focusSessionComposer,
      );
      widget.focusSessionComposerRequests?.addListener(_focusSessionComposer);
    }
  }

  @override
  void dispose() {
    widget.backRequests?.removeListener(_requestBack);
    widget.forwardRequests?.removeListener(_requestForward);
    widget.focusSessionComposerRequests?.removeListener(_focusSessionComposer);
    super.dispose();
  }

  void _requestBack() {
    unawaited(_navigate(backward: true));
  }

  void _requestForward() {
    unawaited(_navigate(backward: false));
  }

  void _focusSessionComposer() {
    final controller = _controller;
    if (controller == null) {
      _focusComposerPending = true;
      return;
    }
    _focusComposerPending = false;
    unawaited(controller.runJavaScript('''
      (() => {
        if (typeof globalThis.RcodexDesktopOpenSession === 'function') {
          globalThis.RcodexDesktopOpenSession();
        }
        const input = document.getElementById('sessionPromptInput');
        if (input && !input.disabled) {
          input.focus({ preventScroll: true });
          input.scrollIntoView({ block: 'nearest' });
        }
      })();
    '''));
  }

  Future<void> _navigate({required bool backward}) async {
    final controller = _controller;
    if (controller == null || _navigationBusy) {
      return;
    }
    _navigationBusy = true;
    try {
      final canNavigate = backward
          ? await controller.canGoBack()
          : await controller.canGoForward();
      if (canNavigate) {
        if (backward) {
          await controller.goBack();
        } else {
          await controller.goForward();
        }
      }
      await _publishNavigationState(controller);
    } catch (_) {
      widget.onNavigationStateChanged?.call(false, false);
    } finally {
      _navigationBusy = false;
    }
  }

  Future<void> _open() async {
    widget.onNavigationStateChanged?.call(false, false);
    setState(() {
      _controller = null;
      _errorMessage = null;
      _loading = true;
      _bootstrapPending = true;
      _progress = 0;
    });

    try {
      final policy = GatewayConsoleNavigationPolicy(widget.plan.consoleUri);
      late final WebViewController controller;
      controller = WebViewController()
        ..setJavaScriptMode(JavaScriptMode.unrestricted)
        ..setBackgroundColor(Colors.white)
        ..addJavaScriptChannel(
          'RcodexDesktopState',
          onMessageReceived: (message) {
            try {
              final decoded = jsonDecode(message.message);
              if (decoded is Map<String, dynamic>) {
                widget.onSessionStateChanged?.call(decoded);
              }
            } catch (_) {
              // 页面状态桥只影响桌宠展示，非法消息不能影响 WebView。
            }
          },
        )
        ..setNavigationDelegate(
          NavigationDelegate(
            onNavigationRequest: (request) => policy.allows(request.url)
                ? NavigationDecision.navigate
                : NavigationDecision.prevent,
            onPageStarted: (_) {
              if (mounted) {
                setState(() => _loading = true);
              }
              unawaited(_publishNavigationState(controller));
            },
            onProgress: (progress) {
              if (mounted) {
                setState(() => _progress = progress);
              }
            },
            onPageFinished: (_) => unawaited(_handlePageFinished(controller)),
            onWebResourceError: (error) {
              if (error.isForMainFrame == false || !mounted) {
                return;
              }
              widget.onNavigationStateChanged?.call(false, false);
              setState(() {
                _errorMessage = error.description.trim().isEmpty
                    ? AppText.current('页面加载失败，请重试。')
                    : error.description;
                _loading = false;
              });
            },
          ),
        );
      if (!mounted) {
        return;
      }
      setState(() => _controller = controller);
      await controller.loadRequest(widget.plan.consoleUri);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst(
          RegExp(r'^(?:Exception|PlatformException):\s*'),
          '',
        );
        _loading = false;
      });
      widget.onNavigationStateChanged?.call(false, false);
    }
  }

  Future<void> _handlePageFinished(WebViewController controller) async {
    await _publishNavigationState(controller);
    if (_bootstrapPending) {
      _bootstrapPending = false;
      try {
        // Console 自己从当前域的 localStorage 读取 token；写入后只刷新一次。
        await controller.runJavaScript(widget.plan.bootstrapScript);
        await _publishDesktopSessionState(controller);
        return;
      } catch (error) {
        if (!mounted) {
          return;
        }
        setState(() {
          _errorMessage = error.toString().replaceFirst(
            RegExp(r'^(?:Exception|PlatformException):\s*'),
            '',
          );
          _loading = false;
        });
        return;
      }
    }

    if (mounted) {
      setState(() {
        _loading = false;
        _progress = 100;
      });
    }
    if (_focusComposerPending) {
      _focusSessionComposer();
    }
    await _publishDesktopSessionState(controller);
    await _publishNavigationState(controller);
  }

  Future<void> _publishDesktopSessionState(WebViewController controller) async {
    if (!mounted || !identical(_controller, controller)) {
      return;
    }
    try {
      // 页面完成加载后主动补发一次，避免首次 renderSessionShell 早于桥注册而丢失状态。
      await controller.runJavaScript(
        'globalThis.RcodexDesktopPublishState?.();',
      );
    } catch (_) {
      // 桌宠状态同步失败不影响 WebView 主链路。
    }
  }

  Future<void> _publishNavigationState(WebViewController controller) async {
    if (!mounted || !identical(_controller, controller)) {
      return;
    }
    try {
      final canGoBack = await controller.canGoBack();
      final canGoForward = await controller.canGoForward();
      if (mounted && identical(_controller, controller)) {
        widget.onNavigationStateChanged?.call(canGoBack, canGoForward);
      }
    } catch (_) {
      if (mounted && identical(_controller, controller)) {
        widget.onNavigationStateChanged?.call(false, false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final errorMessage = _errorMessage;
    if (errorMessage != null) {
      return _GatewayConsoleErrorView(message: errorMessage, onRetry: _open);
    }

    final controller = _controller;
    if (controller == null) {
      return const Center(child: CircularProgressIndicator());
    }

    return Stack(
      children: [
        Positioned.fill(child: WebViewWidget(controller: controller)),
        if (_loading || _progress < 100)
          Align(
            alignment: Alignment.topCenter,
            child: LinearProgressIndicator(
              value: _progress <= 0 ? null : _progress / 100,
            ),
          ),
      ],
    );
  }
}

class _GatewayConsoleErrorView extends StatelessWidget {
  const _GatewayConsoleErrorView({
    required this.message,
    required this.onRetry,
  });

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.web_asset_off_rounded,
                size: 42,
                color: Theme.of(context).colorScheme.error,
              ),
              const SizedBox(height: 14),
              Text(
                context.tr('Gateway Web 管理台加载失败'),
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              Text(
                message,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              const SizedBox(height: 16),
              FilledButton.icon(
                onPressed: onRetry,
                icon: const Icon(Icons.refresh_rounded),
                label: Text(context.tr('重试')),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
