import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/remote_document.dart';
import '../widgets/markdown_message_content.dart';
import '../widgets/settings_ui.dart';

class DocumentViewerScreen extends StatelessWidget {
  const DocumentViewerScreen({super.key, required this.document});

  final RemoteDocumentModel document;

  String _bodyMarkdown() {
    final lines = document.markdown.replaceAll('\r\n', '\n').split('\n');
    final firstContentIndex = lines.indexWhere(
      (line) => line.trim().isNotEmpty,
    );
    if (firstContentIndex < 0) {
      return '';
    }

    final firstContent = lines[firstContentIndex].trimLeft();
    if (!firstContent.startsWith('# ') || firstContent.startsWith('## ')) {
      return document.markdown;
    }

    final nextIndex = firstContentIndex + 1;
    final removeBlankAfterTitle =
        nextIndex < lines.length && lines[nextIndex].trim().isEmpty;
    lines.removeRange(
      firstContentIndex,
      removeBlankAfterTitle ? nextIndex + 1 : nextIndex,
    );
    return lines.join('\n').trimLeft();
  }

  String _title(BuildContext context) {
    final rawTitle = document.title.trim();
    final sourcePath = Uri.tryParse(document.sourceUrl)?.path ?? '';
    if (sourcePath.endsWith('/releases/latest.html') ||
        rawTitle == 'latest.html') {
      return context.tr('更新说明');
    }
    return rawTitle.isEmpty ? context.tr('文档说明') : rawTitle;
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final title = _title(context);
    final bodyMarkdown = _bodyMarkdown();

    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(title)),
      body: SettingsPageBody(
        children: [
          MarkdownMessageContent(
            text: bodyMarkdown,
            foregroundColor: colorScheme.onSurface,
            codeBackgroundColor: colorScheme.surfaceContainerHigh.withValues(
              alpha: 0.68,
            ),
            quoteAccentColor: colorScheme.primary,
          ),
        ],
      ),
    );
  }
}
