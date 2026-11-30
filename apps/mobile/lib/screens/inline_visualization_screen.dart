import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/assistant_content_block.dart';
import '../models/auth_config.dart';
import '../services/gateway_api.dart';

class InlineVisualizationNavigationPolicy {
  const InlineVisualizationNavigationPolicy._();

  static bool allows(String url) {
    final uri = Uri.tryParse(url);
    if (uri == null) {
      return false;
    }
    if (uri.scheme == 'data') {
      return true;
    }
    return uri.scheme == 'about' && uri.path == 'blank';
  }
}

class InlineVisualizationScreen extends StatefulWidget {
  const InlineVisualizationScreen({
    super.key,
    required this.config,
    required this.sessionId,
    required this.block,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final String sessionId;
  final AssistantInlineVisualizationBlockModel block;
  final GatewayApi gatewayApi;

  @override
  State<InlineVisualizationScreen> createState() =>
      _InlineVisualizationScreenState();
}

class _InlineVisualizationScreenState extends State<InlineVisualizationScreen> {
  WebViewController? _controller;
  String? _errorMessage;
  bool _isLoading = true;
  int _progress = 0;

  @override
  void initState() {
    super.initState();
    _loadVisualization();
  }

  Future<void> _loadVisualization() async {
    setState(() {
      _controller = null;
      _errorMessage = null;
      _isLoading = true;
      _progress = 0;
    });

    try {
      final document = await widget.gatewayApi.fetchInlineVisualization(
        widget.config,
        sessionId: widget.sessionId,
        relativePath: widget.block.file,
      );
      if (!mounted) {
        return;
      }

      final controller = WebViewController()
        ..setJavaScriptMode(JavaScriptMode.unrestricted)
        ..setBackgroundColor(Colors.white)
        ..setNavigationDelegate(
          NavigationDelegate(
            onNavigationRequest: (request) =>
                InlineVisualizationNavigationPolicy.allows(request.url)
                ? NavigationDecision.navigate
                : NavigationDecision.prevent,
            onProgress: (progress) {
              if (mounted) {
                setState(() => _progress = progress);
              }
            },
            onPageFinished: (_) {
              if (mounted) {
                setState(() {
                  _isLoading = false;
                  _progress = 100;
                });
              }
            },
            onWebResourceError: (error) {
              if (error.isForMainFrame == false || !mounted) {
                return;
              }
              setState(() {
                _errorMessage = AppText.current('可视化页面加载失败。');
                _isLoading = false;
              });
            },
          ),
        );
      await controller.loadHtmlString(document.html);
      if (!mounted) {
        return;
      }
      setState(() => _controller = controller);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst(
          RegExp(r'^Exception:\s*'),
          '',
        );
        _isLoading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return AppFloatingScaffold(
      appBar: AppFloatingAppBar(
        title: Text(
          widget.block.displayName,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        actions: [
          IconButton(
            onPressed: _isLoading ? null : _loadVisualization,
            tooltip: context.tr('重新加载'),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: SafeArea(child: _buildBody(context)),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (_errorMessage != null) {
      return Center(
        child: SingleChildScrollView(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Padding(
              padding: const EdgeInsets.all(24),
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
                    _errorMessage!,
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodyMedium,
                  ),
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    onPressed: _loadVisualization,
                    icon: const Icon(Icons.refresh_rounded),
                    label: Text(context.tr('重试')),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    final controller = _controller;
    if (controller == null) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const CircularProgressIndicator(),
            const SizedBox(height: 14),
            Text(context.tr('正在加载可视化预览')),
          ],
        ),
      );
    }

    return Stack(
      children: [
        Positioned.fill(child: WebViewWidget(controller: controller)),
        if (_isLoading || _progress < 100)
          Align(
            alignment: Alignment.topCenter,
            child: LinearProgressIndicator(value: _progress / 100),
          ),
      ],
    );
  }
}
