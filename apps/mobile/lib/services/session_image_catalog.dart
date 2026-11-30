import 'dart:math' as math;

import '../models/assistant_content_block.dart';
import '../models/chat_image.dart';
import '../models/chat_message.dart';
import '../models/generated_chat_image.dart';

class SessionImageItem {
  const SessionImageItem({
    required this.key,
    required this.source,
    required this.label,
    this.generatedImage,
    this.timestamp = '',
  });
  final String key;
  final String source;
  final String label;
  final String timestamp;
  final GeneratedChatImageModel? generatedImage;
}

/// 即时投影保持主线程预算；后台逐页完整投影，图片引用不再按数量截断。
class SessionImageCatalog {
  static const maxMessages = 1000;
  static const maxTextCodeUnits = 64 * 1024;
  static const maxProjectionTextCodeUnits = 128 * 1024;
  final _cache =
      <
        String,
        ({
          ChatMessageModel message,
          List<SessionImageItem> items,
          int textBudget,
          int textUnits,
        })
      >{};
  String _scope = '';
  int? _revision;
  List<SessionImageItem> _result = const [];

  List<SessionImageItem> project({
    required String sessionKey,
    required int revision,
    required List<ChatMessageModel> messages,
    String workspacePath = '',
    bool complete = false,
  }) {
    final scope = '$sessionKey\n$workspacePath\n$complete';
    if (_scope != scope) {
      _cache.clear();
      _scope = scope;
      _revision = null;
    }
    if (_revision == revision) return _result;
    _revision = revision;
    final result = <SessionImageItem>[];
    final identities = <String>{};
    final scanned = <String>{};
    var remainingTextUnits = maxProjectionTextCodeUnits;
    for (
      var i = messages.length - 1;
      i >= (complete ? 0 : math.max(0, messages.length - maxMessages));
      i--
    ) {
      final message = messages[i];
      scanned.add(message.id);
      final textBudget = complete
          ? message.text.length +
                message.contentBlocks
                    .whereType<AssistantMarkdownBlockModel>()
                    .fold<int>(0, (n, b) => n + b.text.length + 1) +
                1
          : math.min(maxTextCodeUnits, remainingTextUnits);
      final old = _cache.remove(message.id);
      final unchanged =
          old != null &&
          old.textBudget == textBudget &&
          (identical(old.message, message) ||
              (old.message.text == message.text &&
                  identical(
                    old.message.generatedImages,
                    message.generatedImages,
                  ) &&
                  identical(old.message.attachments, message.attachments) &&
                  identical(old.message.contentBlocks, message.contentBlocks)));
      final extracted = unchanged
          ? (items: old.items, textUnits: old.textUnits)
          : _extract(message, workspacePath, textBudget, complete);
      remainingTextUnits -= extracted.textUnits;
      final items = extracted.items;
      _cache[message.id] = (
        message: message,
        items: items,
        textBudget: textBudget,
        textUnits: extracted.textUnits,
      );
      while (_cache.length > maxMessages) {
        _cache.remove(_cache.keys.first);
      }
      for (final item in items.reversed) {
        final hash = item.generatedImage?.sha256;
        if (identities.contains(item.key) ||
            (hash?.isNotEmpty == true && identities.contains('sha:$hash'))) {
          continue;
        }
        identities.add(item.key);
        if (hash?.isNotEmpty == true) identities.add('sha:$hash');
        result.add(item);
      }
    }
    _cache.removeWhere((id, _) => !scanned.contains(id));
    return _result = List.unmodifiable(result);
  }

  ({List<SessionImageItem> items, int textUnits}) _extract(
    ChatMessageModel message,
    String workspace,
    int textBudget,
    bool complete,
  ) {
    final items = <String, SessionImageItem>{};
    void add(
      String raw,
      String label, [
      GeneratedChatImageModel? image,
      bool explicitImage = false,
    ]) {
      if (raw.length > 4096) return;
      String source;
      try {
        source = raw.trim();
        // 文件路径可以直接含中文；混有 %20 等编码时，先规范非 ASCII 部分再解码。
        if (source.contains('%')) {
          source = Uri.decodeFull(
            source.replaceAllMapped(
              RegExp(r'[^\x00-\x7F]+'),
              (match) => Uri.encodeComponent(match.group(0)!),
            ),
          );
        }
      } on ArgumentError {
        // 不完整或非法的百分号编码会抛 ArgumentError；单条坏链接不能打断详情页构建。
        return;
      } on FormatException {
        return;
      }
      if (source.startsWith('sandbox:')) source = source.substring(8);
      final uri = Uri.tryParse(source);
      if (uri == null ||
          (uri.hasScheme &&
              !['http', 'https', 'file'].contains(uri.scheme) &&
              !RegExp(r'^[A-Za-z]:[\\/]').hasMatch(source))) {
        return;
      }
      if (!isSupportedChatImagePath(source) &&
          image == null &&
          !(explicitImage &&
              ['http', 'https'].contains(uri.scheme) &&
              uri.host.isNotEmpty)) {
        return;
      }
      var identity = source.replaceAll('\\', '/');
      if (uri.scheme == 'file') identity = uri.path;
      final root = workspace
          .replaceAll('\\', '/')
          .replaceFirst(RegExp(r'/$'), '');
      if (root.isNotEmpty && identity.startsWith('$root/')) {
        identity = identity.substring(root.length + 1);
      }
      while (identity.startsWith('./')) {
        identity = identity.substring(2);
      }
      // 重复引用不能挤掉其它图片；正文链接保留同条消息生成图的实时数据。
      image ??= items.remove(identity)?.generatedImage;
      items[identity] = SessionImageItem(
        key: identity,
        source: source,
        label: label.substring(0, math.min(label.length, 160)),
        generatedImage: image,
        timestamp: message.timestamp,
      );
    }

    for (final image in message.generatedImages) {
      final source = image.relativePath.isNotEmpty
          ? image.relativePath
          : image.imageId;
      if (source.isNotEmpty) add(source, image.revisedPrompt ?? '', image);
    }
    for (final image in message.attachments) {
      if (image.isImage) add(image.relativePath, image.originalName);
    }

    // 从头截断以排除未闭合代码围栏；每条与整次投影均有正文预算。
    // 预算耗尽仍检查结构化图片，避免长命令输出阻塞首屏或漏掉附件。
    final text = StringBuffer();
    for (final part in [
      message.text,
      ...message.contentBlocks
          .take(complete ? message.contentBlocks.length : 12)
          .whereType<AssistantMarkdownBlockModel>()
          .map((b) => b.text),
    ]) {
      final remaining = textBudget - text.length;
      if (remaining <= 0) break;
      text.write(part.substring(0, math.min(part.length, remaining)));
      if (text.length < textBudget) text.writeln();
    }
    final rawText = text.toString();
    if (!rawText.contains('](')) {
      return (items: List.unmodifiable(items.values), textUnits: text.length);
    }
    final body = rawText
        .replaceAll(RegExp(r'```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)'), '')
        .replaceAll(RegExp(r'`[^`\n]*`'), '');
    for (final match in RegExp(
      r'!?\[([^\[\]]{0,160})\]\((?:<([^>]{1,4096})>|([^\s()]{1,4096}))(?:\s+"[^"]{0,256}")?\)',
    ).allMatches(body)) {
      add(
        match.group(2) ?? match.group(3)!,
        match.group(1)!,
        null,
        match.group(0)!.startsWith('!'),
      );
    }
    return (items: List.unmodifiable(items.values), textUnits: text.length);
  }
}
