import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/chat_image.dart';
import '../services/chat_image_loader.dart';
import '../services/chat_image_save_service.dart';
import '../services/generated_image_cache_service.dart';

/// 只保存图片引用，创建可见页时才解析和加载，不提前解码整个会话。
class ChatImageViewerItem {
  const ChatImageViewerItem({required this.key, required this.resolveSource});

  final String key;
  final Future<ChatImageSourceModel> Function(bool refresh) resolveSource;
}

class ChatImageViewerPage extends StatefulWidget {
  const ChatImageViewerPage({
    super.key,
    required this.item,
    required this.active,
    required this.cache,
    required this.onChanged,
    this.initialProvider,
    this.initialSaveSource,
  });

  final ChatImageViewerItem item;
  final bool active;
  final GeneratedImageCacheService cache;
  final ImageProvider? initialProvider;
  final ChatImageSaveSource? initialSaveSource;
  final void Function(ChatImageSaveSource? source, bool zoomed) onChanged;

  @override
  State<ChatImageViewerPage> createState() => _ChatImageViewerPageState();
}

class _ChatImageViewerPageState extends State<ChatImageViewerPage> {
  final _transform = TransformationController();
  ImageProvider? _provider;
  ChatImageSaveSource? _saveSource;
  bool _loading = true, _zoomed = false;
  int _revision = 0;

  @override
  void initState() {
    super.initState();
    _transform.addListener(_onTransform);
    _provider = widget.initialProvider;
    _saveSource = widget.initialSaveSource;
    _loading = _provider == null;
    if (_loading) {
      unawaited(_load());
    } else {
      _notify();
    }
  }

  @override
  void didUpdateWidget(covariant ChatImageViewerPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.active && !oldWidget.active) _notify();
  }

  void _notify() => scheduleMicrotask(() {
    if (mounted && widget.active) widget.onChanged(_saveSource, _zoomed);
  });

  void _onTransform() {
    final zoomed = _transform.value.getMaxScaleOnAxis() > 1.01;
    if (zoomed == _zoomed) return;
    setState(() => _zoomed = zoomed);
    _notify();
  }

  Future<void> _load({bool refresh = false}) async {
    final revision = ++_revision;
    setState(() {
      _loading = true;
      _provider = null;
      _saveSource = null;
    });
    _notify();
    ResolvedChatImage? image;
    try {
      final source = await widget.item.resolveSource(refresh);
      image = await resolveChatImage(source, widget.cache, refresh: refresh);
    } catch (_) {
      // 单张解析失败不阻止左右切换；重试会同时重新解析来源与下载图片。
    }
    if (!mounted || revision != _revision) return;
    setState(() {
      _provider = image?.provider;
      _saveSource = image?.saveSource;
      _loading = false;
    });
    _notify();
  }

  void _decodeFailed(ImageProvider provider) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !identical(_provider, provider)) return;
      setState(() {
        _provider = null;
        _saveSource = null;
      });
      _notify();
    });
  }

  Widget _failure() => Center(
    child: TextButton.icon(
      key: const ValueKey('chat-image-viewer-retry'),
      onPressed: () => _load(refresh: true),
      icon: const Icon(Icons.refresh_rounded),
      label: Text(context.tr('图片加载失败，点击重试')),
      style: TextButton.styleFrom(foregroundColor: Colors.white),
    ),
  );

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(
        child: SizedBox.square(
          dimension: 30,
          child: CircularProgressIndicator(strokeWidth: 2.4),
        ),
      );
    }
    final provider = _provider;
    if (provider == null) return _failure();
    return InteractiveViewer(
      transformationController: _transform,
      minScale: 1,
      maxScale: 4,
      panEnabled: _zoomed,
      child: SizedBox.expand(
        child: Image(
          image: provider,
          fit: BoxFit.contain,
          errorBuilder: (context, error, stackTrace) {
            _decodeFailed(provider);
            return _failure();
          },
        ),
      ),
    );
  }

  @override
  void dispose() {
    _transform.dispose();
    super.dispose();
  }
}
