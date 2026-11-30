import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/chat_image.dart';
import '../services/chat_image_save_service.dart';
import '../services/generated_image_cache_service.dart';
import 'app_toast.dart';
import 'chat_image_viewer_page.dart';

export 'chat_image_viewer_page.dart' show ChatImageViewerItem;

class ChatImageViewerScreen extends StatefulWidget {
  const ChatImageViewerScreen({
    super.key,
    required this.source,
    this.initialProvider,
    this.initialSaveSource,
    this.cacheService,
    this.saveService,
    this.items,
    this.initialIndex = 0,
    this.onPageChanged,
  });

  final ChatImageSourceModel source;
  final ImageProvider? initialProvider;
  final ChatImageSaveSource? initialSaveSource;
  final GeneratedImageCacheService? cacheService;
  final ChatImageSaver? saveService;
  final List<ChatImageViewerItem>? items;
  final int initialIndex;
  final ValueChanged<int>? onPageChanged;

  @override
  State<ChatImageViewerScreen> createState() => _ChatImageViewerScreenState();
}

class _ChatImageViewerScreenState extends State<ChatImageViewerScreen> {
  bool _saving = false;
  ChatImageSaveSource? _saveSource;
  bool _zoomed = false;
  late final List<ChatImageViewerItem> _items;
  late final PageController _pages;
  late int _index;

  ChatImageSourceModel get source => widget.source;
  GeneratedImageCacheService get _cacheService =>
      widget.cacheService ?? GeneratedImageCacheService.instance;
  ChatImageSaver get _saveService =>
      widget.saveService ?? ChatImageSaveService();

  @override
  void initState() {
    super.initState();
    _items = widget.items?.isNotEmpty == true
        ? List.unmodifiable(widget.items!)
        : [
            ChatImageViewerItem(
              key: source.originalSource,
              resolveSource: (_) async => source,
            ),
          ];
    _index = widget.initialIndex.clamp(0, _items.length - 1);
    _pages = PageController(initialPage: _index);
    _saveSource = widget.initialSaveSource;
  }

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Semantics(
          label: context.tr('图片预览'),
          child: Text(
            '${_index + 1} / ${_items.length}',
            key: const ValueKey('chat-image-page-indicator'),
          ),
        ),
        actions: [
          if (_saving)
            const Padding(
              padding: EdgeInsets.symmetric(horizontal: 16),
              child: Center(
                child: SizedBox.square(
                  key: ValueKey('chat-image-save-progress'),
                  dimension: 20,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Colors.white,
                  ),
                ),
              ),
            )
          else
            IconButton(
              key: const ValueKey('chat-image-save-button'),
              tooltip: context.tr('保存到相册'),
              onPressed: _saveSource == null ? null : _saveImage,
              icon: const Icon(Icons.download_rounded),
            ),
        ],
      ),
      body: PageView.builder(
        key: const ValueKey('chat-image-pages'),
        controller: _pages,
        itemCount: _items.length,
        // 原始比例时横滑翻页；放大后将拖动留给当前图片。
        physics: _zoomed ? const NeverScrollableScrollPhysics() : null,
        onPageChanged: (index) {
          setState(() {
            _index = index;
            _saveSource = null;
            _zoomed = false;
          });
          widget.onPageChanged?.call(index);
        },
        itemBuilder: (context, index) => ChatImageViewerPage(
          key: ValueKey(_items[index].key),
          item: _items[index],
          active: index == _index,
          cache: _cacheService,
          initialProvider: index == widget.initialIndex
              ? widget.initialProvider
              : null,
          initialSaveSource: index == widget.initialIndex
              ? widget.initialSaveSource
              : null,
          onChanged: (saveSource, zoomed) {
            if (!mounted || index != _index) return;
            if (identical(_saveSource, saveSource) && _zoomed == zoomed) return;
            setState(() {
              _saveSource = saveSource;
              _zoomed = zoomed;
            });
          },
        ),
      ),
    );
  }

  Future<void> _saveImage() async {
    final saveSource = _saveSource;
    if (_saving || saveSource == null) {
      return;
    }
    setState(() => _saving = true);
    try {
      await _saveService.save(saveSource);
      if (!mounted) {
        return;
      }
      _showMessage(context.tr('已保存到相册'));
    } on ChatImageSaveException catch (error) {
      if (!mounted) {
        return;
      }
      _showMessage(_failureMessage(error.failure));
    } finally {
      if (mounted) {
        setState(() => _saving = false);
      }
    }
  }

  String _failureMessage(ChatImageSaveFailure failure) {
    return switch (failure) {
      ChatImageSaveFailure.permissionDenied => context.tr('未获得相册写入权限，请授权后重试'),
      ChatImageSaveFailure.permissionPermanentlyDenied => context.tr(
        '相册权限已关闭，请在系统设置中允许后重试',
      ),
      ChatImageSaveFailure.imageTooLarge => context.tr('图片过大，无法保存到相册'),
      ChatImageSaveFailure.imageUnavailable ||
      ChatImageSaveFailure.invalidImage => context.tr('图片不可用，无法保存'),
      ChatImageSaveFailure.unsupportedPlatform => context.tr('当前设备不支持保存到相册'),
      ChatImageSaveFailure.saveFailed => context.tr('图片保存失败，请重试'),
    };
  }

  void _showMessage(String message) {
    AppToast.show(context, message);
  }
}
