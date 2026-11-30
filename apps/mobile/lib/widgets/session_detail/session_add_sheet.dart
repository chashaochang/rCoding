import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_theme_tokens.dart';
import '../../theme/app_settings_style.dart';

enum SessionAddAction { workspaceReference, localAttachment }

class SessionAddSheet extends StatelessWidget {
  const SessionAddSheet({
    super.key,
    required this.canAttach,
    this.showWorkspaceReference = true,
    this.imageOnly = false,
  });

  final bool canAttach;
  final bool showWorkspaceReference;
  final bool imageOnly;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (showWorkspaceReference) ...[
              _SessionAddTile(
                icon: Icons.alternate_email_rounded,
                title: context.tr('文件引用'),
                subtitle: context.tr('浏览或搜索工作区文件'),
                action: SessionAddAction.workspaceReference,
                enabled: canAttach,
              ),
              const SizedBox(height: 12),
            ],
            _SessionAddTile(
              icon: imageOnly
                  ? Icons.add_photo_alternate_outlined
                  : Icons.attach_file_rounded,
              title: context.tr(imageOnly ? '图片上传' : '附件上传'),
              subtitle: context.tr(imageOnly ? '选择手机图片' : '选择手机文件'),
              action: SessionAddAction.localAttachment,
              enabled: canAttach,
            ),
          ],
        ),
      ),
    );
  }
}

class _SessionAddTile extends StatelessWidget {
  const _SessionAddTile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.action,
    required this.enabled,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final SessionAddAction action;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final colorScheme = Theme.of(context).colorScheme;
    final foreground = enabled
        ? tokens.textPrimary
        : colorScheme.onSurfaceVariant.withValues(alpha: 0.42);

    return ListTile(
      enabled: enabled,
      shape: const RoundedRectangleBorder(
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      tileColor: tokens.surfaceSoft,
      leading: Icon(
        icon,
        color: enabled
            ? tokens.primary
            : colorScheme.onSurfaceVariant.withValues(alpha: 0.38),
      ),
      title: Text(
        title,
        style: TextStyle(color: foreground, fontWeight: FontWeight.w700),
      ),
      subtitle: Text(
        subtitle,
        maxLines: 3,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          color: enabled
              ? tokens.textSecondary
              : colorScheme.onSurfaceVariant.withValues(alpha: 0.38),
        ),
      ),
      trailing: const Icon(Icons.chevron_right_rounded, size: 20),
      onTap: enabled ? () => Navigator.of(context).pop(action) : null,
    );
  }
}
