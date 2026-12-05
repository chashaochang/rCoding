import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_markdown/flutter_markdown.dart';
import 'package:markdown/markdown.dart' as md;
import 'package:url_launcher/url_launcher.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/chat_image.dart';
import '../models/markdown_external_link.dart';
import '../models/session_file_link.dart';
import '../screens/workspace_text_file_viewer_screen.dart';
import '../screens/harmony_install_screen.dart';
import '../services/gateway_api.dart';
import '../services/harmony_install_service.dart';
import '../services/session_file_download_cache.dart';
import '../services/session_file_download_service.dart';
import '../services/session_file_save_service.dart';
import 'session_file_download_dialog.dart';
import 'app_toast.dart';
import 'chat_image_preview.dart';
import 'markdown_external_link_chip.dart';
import 'resolved_markdown_image.dart';
import 'rich_reply_body.dart';

typedef MarkdownExternalLinkOpener = Future<void> Function(Uri uri);
typedef MarkdownSessionFileSaver =
    Future<bool> Function(String fileName, File file);
typedef MarkdownSessionImagePreviewOpener =
    Future<void> Function(ChatImageSourceModel source);

/// 会话里的助手消息 Markdown 渲染器。
/// 正文不执行 HTML，完整网页仅在已完成的助手消息中显示独立预览入口。
class MarkdownMessageContent extends StatelessWidget {
  const MarkdownMessageContent({
    super.key,
    required this.text,
    required this.foregroundColor,
    required this.codeBackgroundColor,
    required this.quoteAccentColor,
    this.gatewayConfig,
    this.sessionId,
    this.namespaceId,
    this.gatewayApi = const GatewayApi(),
    this.externalLinkOpener,
    this.externalLinkFaviconBuilder,
    this.fileSaver,
    this.completedDownloadCache,
    this.imagePreviewOpener,
    this.codeFontFamily = 'JetBrainsMono',
    this.codeFontFamilyFallback = const ['monospace'],
    this.allowHtmlPreview = false,
  });

  final String text;
  final Color foregroundColor;
  final Color codeBackgroundColor;
  final Color quoteAccentColor;
  final AuthConfig? gatewayConfig;
  final String? sessionId;
  final String? namespaceId;
  final GatewayApi gatewayApi;
  final MarkdownExternalLinkOpener? externalLinkOpener;
  final MarkdownExternalLinkFaviconBuilder? externalLinkFaviconBuilder;
  final MarkdownSessionFileSaver? fileSaver;
  final SessionFileDownloadCache? completedDownloadCache;
  final MarkdownSessionImagePreviewOpener? imagePreviewOpener;
  final String codeFontFamily;
  final List<String>? codeFontFamilyFallback;
  final bool allowHtmlPreview;

  Future<void> _openLink(BuildContext context, String? href) async {
    if (href == null || href.trim().isEmpty) {
      return;
    }

    final normalizedHref = href.trim();
    if (isSessionLocalFileHref(normalizedHref)) {
      await _openSessionFile(context, normalizedHref);
      return;
    }

    final uri = Uri.tryParse(normalizedHref);
    if (uri == null ||
        !const {'http', 'https', 'mailto'}.contains(uri.scheme)) {
      return;
    }

    await (externalLinkOpener ?? _launchExternalLink)(uri);
  }

  static Future<void> _launchExternalLink(Uri uri) async {
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  static final _activeFileDownloads = <String>{};

  static Future<bool> _saveDownloadedFile(String fileName, File file) =>
      SessionFileSaveService().save(fileName, file);

  Future<void> _openSessionFile(BuildContext context, String href) async {
    final config = gatewayConfig;
    final normalizedSessionId = sessionId?.trim() ?? '';
    if (config == null || normalizedSessionId.isEmpty) {
      AppToast.showError(context, context.tr('当前消息缺少会话连接信息，无法打开本地文件。'));
      return;
    }

    SessionFileLinkModel file;
    try {
      file = await gatewayApi.resolveSessionFileLink(
        config,
        sessionId: normalizedSessionId,
        href: href,
      );
    } catch (error) {
      if (context.mounted) {
        AppToast.showError(context, _errorMessage(error));
      }
      return;
    }

    try {
      if (isSupportedChatImagePath(file.relativePath)) {
        final source = ChatImageSourceModel.fromSource(
          source: file.relativePath,
          displayLabel: file.displayName,
          config: config,
          sessionId: normalizedSessionId,
          namespaceId: namespaceId,
        );
        final opener = imagePreviewOpener;
        if (opener != null) {
          await opener(source);
        } else {
          if (!context.mounted) {
            return;
          }
          await Navigator.of(context).push<void>(
            MaterialPageRoute(
              builder: (context) => ChatImageViewerScreen(source: source),
            ),
          );
        }
        return;
      }

      final document = await gatewayApi.fetchSessionTextFile(
        config,
        sessionId: normalizedSessionId,
        path: file.relativePath,
      );
      if (!context.mounted) {
        return;
      }
      await Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (context) => WorkspaceTextFileViewerScreen(
            document: document,
            path: file.relativePath,
          ),
        ),
      );
    } on SessionFilePreviewUnavailableException {
      if (!context.mounted) {
        return;
      }
      await _downloadSessionFile(context, config, normalizedSessionId, file);
    } catch (error) {
      if (context.mounted) {
        AppToast.showError(context, _errorMessage(error));
      }
    }
  }

  Future<void> _downloadSessionFile(
    BuildContext context,
    AuthConfig config,
    String normalizedSessionId,
    SessionFileLinkModel file,
  ) async {
    final key = SessionFileDownloadCacheKey(
      config: config,
      sessionId: normalizedSessionId,
      namespaceId: namespaceId,
      file: file,
    );
    if (!_activeFileDownloads.add(key.resourceId)) return;
    final cache =
        completedDownloadCache ??
        (HarmonyInstallService.supported
            ? SessionFileDownloadCache.instance
            : null);
    DownloadedSessionFile? download;
    try {
      download = await cache?.find(key);
      if (!context.mounted) return;
      if (download == null) {
        final result = await showDialog<SessionFileDownloadResult>(
          context: context,
          barrierDismissible: false,
          builder: (_) => SessionFileDownloadDialog(
            fileName: file.displayName,
            download: (cancellation, onProgress) async {
              final completed = await gatewayApi.downloadSessionFile(
                config,
                sessionId: normalizedSessionId,
                path: file.relativePath,
                cancellation: cancellation,
                onProgress: onProgress,
              );
              // 用户已取消的迟到结果仍由弹窗清理，不能登记为已完成缓存。
              if (cache == null || cancellation.isCancelled) return completed;
              return cache.retain(key, completed);
            },
          ),
        );
        final error = result?.error;
        if (error != null) throw error;
        download = result?.download;
      }
      final readyDownload = download;
      if (readyDownload == null || !context.mounted) return;
      if (HarmonyInstallService.supported &&
          HarmonyInstallService.packageExtension(file.displayName) != null) {
        final action = await showDialog<String>(
          context: context,
          builder: (dialogContext) => AlertDialog(
            title: Text(dialogContext.tr('安装包已下载')),
            content: Text(file.displayName),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: Text(dialogContext.tr('取消')),
              ),
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, 'save'),
                child: Text(dialogContext.tr('保存文件')),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(dialogContext, 'install'),
                child: Text(dialogContext.tr('安装到本机')),
              ),
            ],
          ),
        );
        if (action == null || !context.mounted) return;
        if (action == 'install') {
          await Navigator.of(context).push<void>(
            MaterialPageRoute(
              builder: (_) => HarmonyInstallScreen(
                file: readyDownload.file,
                fileName: file.displayName,
              ),
            ),
          );
          return;
        }
      }
      final saved = await (fileSaver ?? _saveDownloadedFile)(
        file.displayName.isEmpty ? 'download' : file.displayName,
        readyDownload.file,
      );
      if (saved && context.mounted) {
        AppToast.showSuccess(context, context.tr('文件已保存。'));
      }
    } catch (error) {
      if (context.mounted) {
        AppToast.showError(context, _errorMessage(error));
      }
    } finally {
      try {
        await download?.dispose();
      } finally {
        _activeFileDownloads.remove(key.resourceId);
      }
    }
  }

  String _errorMessage(Object error) {
    return error.toString().replaceFirst('Exception: ', '');
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final iconBudget = MarkdownLinkIconBudget();
    // 这里基于当前主题派生 Markdown 样式，避免和现有聊天气泡风格脱节。
    final styleSheet = MarkdownStyleSheet.fromTheme(theme).copyWith(
      p: theme.textTheme.bodyMedium?.copyWith(
        color: foregroundColor,
        height: 1.46,
      ),
      h1: theme.textTheme.headlineSmall?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      h2: theme.textTheme.titleLarge?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      h3: theme.textTheme.titleMedium?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      h4: theme.textTheme.titleSmall?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      blockquote: theme.textTheme.bodyMedium?.copyWith(
        color: foregroundColor.withValues(alpha: 0.92),
        height: 1.46,
      ),
      blockquoteDecoration: BoxDecoration(
        color: codeBackgroundColor.withValues(alpha: 0.45),
        borderRadius: BorderRadius.circular(12),
        border: Border(left: BorderSide(color: quoteAccentColor, width: 4)),
      ),
      // 行内代码只叠加等宽字形，避免正文主题的常规字重覆盖外层 strong。
      code: TextStyle(
        fontFamily: codeFontFamily,
        fontFamilyFallback: codeFontFamilyFallback,
        height: 1.38,
      ),
      codeblockDecoration: BoxDecoration(
        color: codeBackgroundColor,
        borderRadius: BorderRadius.circular(8),
      ),
      codeblockPadding: const EdgeInsets.all(14),
      a: theme.textTheme.bodyMedium?.copyWith(
        color: theme.brightness == Brightness.dark
            ? theme.colorScheme.primary
            : const Color(0xFF2563EB),
        decoration: TextDecoration.underline,
        decorationColor:
            (theme.brightness == Brightness.dark
                    ? theme.colorScheme.primary
                    : const Color(0xFF2563EB))
                .withValues(alpha: 0.55),
      ),
      listBullet: theme.textTheme.bodyMedium?.copyWith(color: foregroundColor),
      tableHead: theme.textTheme.bodyMedium?.copyWith(
        color: foregroundColor,
        fontWeight: FontWeight.w700,
      ),
      tableBody: theme.textTheme.bodyMedium?.copyWith(color: foregroundColor),
      // 让解析器只生成表格单元格；可读列宽与横滑由表格自己的布局决定。
      tableColumnWidth: const FlexColumnWidth(),
      tableBorder: TableBorder.all(
        color: foregroundColor.withValues(alpha: 0.18),
        borderRadius: BorderRadius.circular(12),
      ),
      tableCellsPadding: const EdgeInsets.symmetric(
        horizontal: 12,
        vertical: 10,
      ),
      horizontalRuleDecoration: BoxDecoration(
        border: Border(
          top: BorderSide(color: foregroundColor.withValues(alpha: 0.18)),
        ),
      ),
    );

    // 正文消息默认按气泡宽度正常换行，避免整段回复被包进横向滚动容器后
    // 在手机上必须左右拖动才能阅读。可读性优先于保留超宽内容的原始布局。
    return RichReplyBody(
      allowHtmlPreview: allowHtmlPreview,
      ink: foregroundColor,
      paper: theme.colorScheme.surface,
      text: text,
      styleSheet: styleSheet,
      onTapLink: (text, href, title) => _openLink(context, href),
      builders: {
        'a': _MarkdownExternalLinkBuilder(
          iconBudget: iconBudget,
          faviconBuilder: externalLinkFaviconBuilder,
          onOpen: (href) => _openLink(context, href),
        ),
      },
      sizedImageBuilder: (image) {
        final rawSource = image.uri.toString();
        final label =
            (image.alt?.trim().isNotEmpty == true ? image.alt : image.title)
                ?.trim();
        final config = gatewayConfig;
        final normalizedSessionId = sessionId?.trim() ?? '';
        if (requiresSessionImageLinkResolution(rawSource) &&
            config != null &&
            normalizedSessionId.isNotEmpty) {
          return ResolvedMarkdownImage(
            source: rawSource,
            displayLabel: label ?? '',
            gatewayConfig: config,
            sessionId: normalizedSessionId,
            namespaceId: namespaceId,
            gatewayApi: gatewayApi,
          );
        }
        return ChatImagePreview(
          source: ChatImageSourceModel.fromSource(
            source: rawSource,
            displayLabel: label,
            config: gatewayConfig,
            sessionId: sessionId,
            namespaceId: namespaceId,
          ),
        );
      },
    );
  }
}

class _MarkdownExternalLinkBuilder extends MarkdownElementBuilder {
  _MarkdownExternalLinkBuilder({
    required this.iconBudget,
    required this.onOpen,
    this.faviconBuilder,
  });

  final MarkdownLinkIconBudget iconBudget;
  final Future<void> Function(String href) onOpen;
  final MarkdownExternalLinkFaviconBuilder? faviconBuilder;

  @override
  void visitElementBefore(md.Element element) {
    final href = element.attributes['href']?.trim() ?? '';
    final uri = Uri.tryParse(href);
    if (uri == null || (uri.scheme != 'http' && uri.scheme != 'https')) {
      return;
    }
    final children = element.children;
    if (children == null || children.length <= 1) {
      return;
    }

    // flutter_markdown 的行内自定义 builder 只替换第一个子节点。
    // 中文与英文混排的链接标签常被 Markdown 拆成多个 Text 节点，若不先
    // 合并，胶囊后面会残留第二段可点击文字，形成重复链接。
    final label = element.textContent;
    children
      ..clear()
      ..add(md.Text(label));
  }

  @override
  Widget? visitElementAfterWithContext(
    BuildContext context,
    md.Element element,
    TextStyle? preferredStyle,
    TextStyle? parentStyle,
  ) {
    final href = element.attributes['href']?.trim() ?? '';
    final link = MarkdownExternalLinkModel.tryParse(
      href,
      iconBudget: iconBudget,
    );
    if (link == null) {
      return null;
    }
    final rawLabel = element.textContent.trim();
    final label = rawLabel.isEmpty ? link.host : rawLabel;
    return Text.rich(
      WidgetSpan(
        alignment: PlaceholderAlignment.middle,
        child: MarkdownExternalLinkChip(
          key: ValueKey('markdown-external-link-${link.uri}'),
          link: link,
          label: label,
          faviconBuilder: faviconBuilder,
          onTap: () => unawaited(onOpen(href)),
        ),
      ),
    );
  }
}
