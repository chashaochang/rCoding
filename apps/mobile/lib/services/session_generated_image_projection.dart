import '../models/assistant_content_block.dart';
import '../models/chat_message.dart';
import '../models/generated_chat_image.dart';

final _imageMarkdown = RegExp(r'!\[[^\]]*\]\(([^)]+)\)');

String stripGeneratedImageMarkdown(
  String text,
  Iterable<GeneratedChatImageModel> images,
) {
  return _stripKnownImageMarkdown(text, {
    for (final image in images)
      if (image.relativePath.trim().isNotEmpty) image.relativePath.trim(),
  });
}

String _stripKnownImageMarkdown(String text, Set<String> paths) {
  if (paths.isEmpty || !text.contains('![')) return text;
  final normalized = text.replaceAllMapped(
    _imageMarkdown,
    (match) => paths.contains(match[1]) ? '' : match[0]!,
  );
  if (normalized == text) return text;
  return normalized.replaceAll(RegExp(r'\n{3,}'), '\n\n').trim();
}

/// 独立图片条目拥有展示权；兼容正文和旧缓存只去除同轮、同身份的副本。
/// 每批建立一次轮次与路径索引；正文只扫描 Markdown，不逐条遍历同轮所有图片。
List<ChatMessageModel> normalizeGeneratedImageMessages(
  List<ChatMessageModel> messages,
) {
  final imagesByTurn = <String, Map<String, GeneratedChatImageModel>>{};
  for (final message in messages) {
    if (!_isPositionedImage(message)) continue;
    final images = imagesByTurn.putIfAbsent(message.turnId ?? '', () => {});
    for (final image in message.generatedImages) {
      images[image.identityKey] = image;
    }
  }
  if (imagesByTurn.isEmpty) return messages;
  final pathsByTurn = {
    for (final entry in imagesByTurn.entries)
      entry.key: {
        for (final image in entry.value.values)
          if (image.relativePath.trim().isNotEmpty) image.relativePath.trim(),
      },
  };

  final result = <ChatMessageModel>[];
  for (final message in messages) {
    final owned = imagesByTurn[message.turnId ?? ''];
    if (!message.isAssistant || _isPositionedImage(message) || owned == null) {
      result.add(message);
      continue;
    }
    final images = message.generatedImages
        .where((image) => !owned.containsKey(image.identityKey))
        .toList(growable: false);
    final paths = pathsByTurn[message.turnId ?? '']!;
    final text = _stripKnownImageMarkdown(message.text, paths);
    var blocksChanged = false;
    final blocks = <AssistantContentBlockModel>[];
    for (final block in message.contentBlocks) {
      if (block is! AssistantMarkdownBlockModel) {
        blocks.add(block);
        continue;
      }
      final body = _stripKnownImageMarkdown(block.text, paths);
      if (body == block.text) {
        blocks.add(block);
      } else {
        blocksChanged = true;
        if (body.isNotEmpty) blocks.add(AssistantMarkdownBlockModel(body));
      }
    }
    if (message.id.startsWith('generated-images-') &&
        images.isEmpty &&
        text.isEmpty &&
        blocks.isEmpty) {
      continue;
    }
    result.add(
      text == message.text &&
              images.length == message.generatedImages.length &&
              !blocksChanged
          ? message
          : message.copyWith(
              text: text,
              generatedImages: images,
              contentBlocks: blocksChanged ? blocks : null,
            ),
    );
  }
  return result;
}

bool _isPositionedImage(ChatMessageModel message) =>
    message.eventType == 'session-generated-image' &&
    message.id.startsWith('generated-image-');
