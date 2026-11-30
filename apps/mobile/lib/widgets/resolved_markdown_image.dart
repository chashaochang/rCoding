import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/chat_image.dart';
import '../models/session_file_link.dart';
import '../services/gateway_api.dart';
import '../services/session_image_source_resolver.dart';
import 'chat_image_preview.dart';

/// 将 Markdown 中的绝对路径交给 Gateway 校验，再复用会话图片代理展示。
class ResolvedMarkdownImage extends StatefulWidget {
  const ResolvedMarkdownImage({
    super.key,
    required this.source,
    required this.displayLabel,
    required this.gatewayConfig,
    required this.sessionId,
    this.namespaceId,
    this.gatewayApi = const GatewayApi(),
    this.compact = false,
    this.onOpen,
  });

  final String source;
  final String displayLabel;
  final AuthConfig gatewayConfig;
  final String sessionId;
  final String? namespaceId;
  final GatewayApi gatewayApi;
  final bool compact;
  final ChatImageOpenCallback? onOpen;

  @override
  State<ResolvedMarkdownImage> createState() => _ResolvedMarkdownImageState();
}

class _ResolvedMarkdownImageState extends State<ResolvedMarkdownImage> {
  late Future<SessionFileLinkModel> _fileFuture;

  @override
  void initState() {
    super.initState();
    _fileFuture = _resolveFile();
  }

  @override
  void didUpdateWidget(covariant ResolvedMarkdownImage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.source != widget.source ||
        oldWidget.sessionId != widget.sessionId ||
        oldWidget.gatewayConfig != widget.gatewayConfig) {
      _fileFuture = _resolveFile();
    }
  }

  Future<SessionFileLinkModel> _resolveFile({bool refresh = false}) =>
      resolveSessionImageLink(
        source: widget.source,
        config: widget.gatewayConfig,
        sessionId: widget.sessionId,
        namespaceId: widget.namespaceId,
        api: widget.gatewayApi,
        refresh: refresh,
      );

  void _retry() {
    setState(() {
      _fileFuture = _resolveFile(refresh: true);
    });
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<SessionFileLinkModel>(
      future: _fileFuture,
      builder: (context, snapshot) {
        final file = snapshot.data;
        if (file != null) {
          return ChatImagePreview(
            compact: widget.compact,
            onOpen: widget.onOpen,
            source: ChatImageSourceModel.fromSource(
              source: file.relativePath,
              displayLabel: widget.displayLabel.isEmpty
                  ? file.displayName
                  : widget.displayLabel,
              config: widget.gatewayConfig,
              sessionId: widget.sessionId,
              namespaceId: widget.namespaceId,
              worktreePath: file.worktreePath,
            ),
          );
        }
        if (widget.compact) {
          final loading = snapshot.connectionState == ConnectionState.waiting;
          return InkWell(
            onTap: loading ? null : _retry,
            child: Center(
              child: loading
                  ? const SizedBox.square(
                      dimension: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.broken_image_outlined, size: 20),
            ),
          );
        }
        return _ResolutionPlaceholder(
          displayLabel: widget.displayLabel,
          loading: snapshot.connectionState == ConnectionState.waiting,
          onRetry: _retry,
        );
      },
    );
  }
}

class _ResolutionPlaceholder extends StatelessWidget {
  const _ResolutionPlaceholder({
    required this.displayLabel,
    required this.loading,
    required this.onRetry,
  });

  final String displayLabel;
  final bool loading;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        key: const ValueKey('resolved-markdown-image-placeholder'),
        onTap: loading ? null : onRetry,
        borderRadius: BorderRadius.circular(12),
        child: Container(
          width: double.infinity,
          constraints: const BoxConstraints(maxHeight: 220),
          decoration: BoxDecoration(
            color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.68),
            borderRadius: BorderRadius.circular(12),
          ),
          child: AspectRatio(
            aspectRatio: 16 / 10,
            child: Center(
              child: loading
                  ? const SizedBox.square(
                      dimension: 24,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.refresh_rounded,
                          color: colorScheme.onSurfaceVariant,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          displayLabel.isEmpty
                              ? context.tr('图片加载失败，点击重试')
                              : displayLabel,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            color: colorScheme.onSurfaceVariant,
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
            ),
          ),
        ),
      ),
    );
  }
}
