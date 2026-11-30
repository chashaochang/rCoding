import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_floating_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/remote_document.dart';
import '../models/reply_html.dart';
import 'reply_preview_screen.dart';
import '../widgets/app_toast.dart';
import '../widgets/code_document_view.dart';

class WorkspaceTextFileViewerScreen extends StatelessWidget {
  const WorkspaceTextFileViewerScreen({
    super.key,
    required this.document,
    required this.path,
  });

  final RemoteDocumentModel document;
  final String path;

  String get _title {
    final normalized = path.replaceAll('\\', '/');
    final segments = normalized.split('/').where((item) => item.isNotEmpty);
    return segments.isEmpty ? document.title : segments.last;
  }

  Future<void> _copyPath(BuildContext context) async {
    await Clipboard.setData(ClipboardData(text: path));
    if (!context.mounted) {
      return;
    }
    AppToast.showSuccess(context, context.tr('已复制路径'));
  }

  @override
  Widget build(BuildContext context) {
    return AppFloatingScaffold(
      appBar: AppFloatingAppBar(
        title: Text(_title, overflow: TextOverflow.ellipsis),
        actions: [
          if (isHtmlFilePreview(path, document.markdown))
            IconButton(
              tooltip: context.tr('网页预览'),
              icon: const Icon(Icons.web_asset_outlined),
              onPressed: () => openReplyPreview(context, document.markdown),
            ),
          IconButton(
            onPressed: () => _copyPath(context),
            icon: const Icon(Icons.copy_rounded),
            tooltip: context.tr('复制路径'),
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: CodeDocumentView(content: document.markdown, path: path),
      ),
    );
  }
}
