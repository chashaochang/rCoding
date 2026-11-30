import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/chat_image.dart';
import '../services/chat_image_save_service.dart';
import '../services/chat_image_loader.dart';
import '../services/generated_image_cache_service.dart';
import 'chat_image_viewer.dart';

export 'chat_image_viewer.dart';

typedef ChatImageOpenCallback =
    void Function(ChatImageSourceModel source, ResolvedChatImage image);

class ChatImagePreview extends StatefulWidget {
  const ChatImagePreview({
    super.key,
    required this.source,
    this.maxHeight = 220,
    this.compact = false,
    this.cacheService,
    this.saveService,
    this.onOpen,
  });

  final ChatImageSourceModel source;
  final double maxHeight;
  final bool compact;
  final GeneratedImageCacheService? cacheService;
  final ChatImageSaver? saveService;
  final ChatImageOpenCallback? onOpen;

  @override
  State<ChatImagePreview> createState() => _ChatImagePreviewState();
}

class _ChatImagePreviewState extends State<ChatImagePreview> {
  ImageProvider? _provider;
  ChatImageSaveSource? _saveSource;
  bool _loading = true;
  int _loadRevision = 0;

  ChatImageSourceModel get source => widget.source;
  GeneratedImageCacheService get _cacheService =>
      widget.cacheService ?? GeneratedImageCacheService.instance;
  ChatImageSaver get _saveService =>
      widget.saveService ?? ChatImageSaveService();

  @override
  void initState() {
    super.initState();
    _loadImage();
  }

  @override
  void didUpdateWidget(covariant ChatImagePreview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_sourceSignature(oldWidget.source) != _sourceSignature(source)) {
      _loadImage();
    }
  }

  Object _sourceSignature(ChatImageSourceModel value) {
    final headers =
        value.headers.entries.map((e) => '${e.key}:${e.value}').toList()
          ..sort();
    return (
      value.originalSource,
      value.namespaceId,
      value.sessionId,
      value.sha256,
      value.uri,
      value.mimeType,
      headers.join('\n'),
      value.sha256?.isNotEmpty == true ? null : value.bytes,
    );
  }

  void _loadImage({bool refresh = false}) {
    final revision = ++_loadRevision;
    setStateIfMounted(() {
      _provider = null;
      _saveSource = null;
      _loading = source.canPreview;
    });
    if (source.canPreview) {
      unawaited(_resolveAndShowImage(revision, refresh: refresh));
    }
  }

  Future<void> _resolveAndShowImage(
    int revision, {
    bool refresh = false,
  }) async {
    final resolved = await resolveChatImage(
      source,
      _cacheService,
      refresh: refresh,
    );
    if (!mounted || revision != _loadRevision) {
      return;
    }
    _showResolvedImage(resolved?.provider, resolved?.saveSource);
  }

  void _showResolvedImage(
    ImageProvider? provider,
    ChatImageSaveSource? saveSource,
  ) {
    setStateIfMounted(() {
      _provider = provider;
      _saveSource = saveSource;
      _loading = false;
    });
  }

  void setStateIfMounted(VoidCallback callback) {
    if (!mounted) {
      return;
    }
    setState(callback);
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final provider = _provider;
    final loadRevision = _loadRevision;
    final radius = BorderRadius.circular(widget.compact ? 8 : 12);
    final placeholder = widget.compact
        ? Center(
            child: Icon(
              Icons.broken_image_outlined,
              size: 20,
              color: colorScheme.onSurfaceVariant,
            ),
          )
        : _ImagePlaceholder(source: source);
    final loading = widget.compact
        ? const Center(
            child: SizedBox.square(
              dimension: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
          )
        : _ImageLoadingPlaceholder(source: source);
    final child = _loading
        ? loading
        : provider == null
        ? placeholder
        : LayoutBuilder(
            builder: (context, constraints) => Image(
              image: _thumbnailProvider(context, provider, constraints),
              key: ValueKey('chat-image-${source.originalSource}'),
              fit: BoxFit.cover,
              loadingBuilder: (context, child, progress) {
                if (progress == null) {
                  return child;
                }
                return loading;
              },
              errorBuilder: (context, error, stackTrace) {
                if (widget.compact) {
                  // 解码失败也允许重试；等当前构建结束，且不覆盖新请求的结果。
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    if (mounted &&
                        loadRevision == _loadRevision &&
                        _provider != null) {
                      _showResolvedImage(null, null);
                    }
                  });
                }
                return placeholder;
              },
            ),
          );

    return Padding(
      padding: EdgeInsets.only(bottom: widget.compact ? 0 : 8),
      child: InkWell(
        key: const ValueKey('chat-image-preview'),
        onTap: provider != null
            ? () => _openPreview(context, provider)
            : widget.compact && !_loading
            ? () => _loadImage(refresh: true)
            : null,
        borderRadius: radius,
        child: ClipRRect(
          borderRadius: radius,
          child: Container(
            constraints: BoxConstraints(maxHeight: widget.maxHeight),
            width: double.infinity,
            color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.68),
            child: AspectRatio(
              aspectRatio: widget.compact ? 1 : 16 / 10,
              child: child,
            ),
          ),
        ),
      ),
    );
  }

  /// 会话流里的缩略图按显示尺寸解码，避免整张原图常驻图片缓存。
  ///
  /// 解码上限取显示宽度的 2 倍正方形：BoxFit.cover 下常见宽图（≤3:1）仍有足够像素，
  /// 点开大图时使用原始 provider，不受此限制。
  ImageProvider _thumbnailProvider(
    BuildContext context,
    ImageProvider provider,
    BoxConstraints constraints,
  ) {
    final width = constraints.maxWidth;
    if (!width.isFinite || width <= 0) {
      return provider;
    }
    final devicePixelRatio = MediaQuery.maybeDevicePixelRatioOf(context) ?? 1;
    final bound = (width * devicePixelRatio * 2).round();
    return ResizeImage(
      provider,
      width: bound,
      height: bound,
      policy: ResizeImagePolicy.fit,
    );
  }

  void _openPreview(BuildContext context, ImageProvider provider) {
    final onOpen = widget.onOpen;
    if (onOpen != null && _saveSource != null) {
      onOpen(
        source,
        ResolvedChatImage(provider: provider, saveSource: _saveSource!),
      );
      return;
    }
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => ChatImageViewerScreen(
          source: source,
          initialProvider: provider,
          initialSaveSource: _saveSource,
          cacheService: _cacheService,
          saveService: _saveService,
        ),
      ),
    );
  }
}

class _ImageLoadingPlaceholder extends StatelessWidget {
  const _ImageLoadingPlaceholder({required this.source});

  final ChatImageSourceModel source;

  @override
  Widget build(BuildContext context) {
    return Stack(
      alignment: Alignment.center,
      children: [
        _ImagePlaceholder(source: source, showIcon: false),
        const SizedBox.square(
          dimension: 24,
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
      ],
    );
  }
}

class _ImagePlaceholder extends StatelessWidget {
  const _ImagePlaceholder({required this.source, this.showIcon = true});

  final ChatImageSourceModel source;
  final bool showIcon;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(14),
      color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.72),
      child: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (showIcon) ...[
              Icon(
                Icons.broken_image_outlined,
                color: colorScheme.onSurfaceVariant,
                size: 28,
              ),
              const SizedBox(height: 8),
            ],
            Text(
              source.displayLabel.isEmpty
                  ? context.tr('图片无法预览')
                  : source.displayLabel,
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
    );
  }
}
