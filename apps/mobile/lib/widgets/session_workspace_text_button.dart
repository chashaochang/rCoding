import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';

/// 与模型入口同排；显示目录尾部，完整路径通过提示和语义标签保留。
class SessionWorkspaceTextButton extends StatelessWidget {
  const SessionWorkspaceTextButton({
    super.key,
    required this.label,
    required this.path,
    required this.onPressed,
  });

  final String label;
  final String path;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => Tooltip(
    message: '${context.tr('切换目录')}：${path.isEmpty ? label : path}',
    child: TextButton(
      key: const ValueKey('session-create-workspace'),
      onPressed: onPressed,
      style: TextButton.styleFrom(
        minimumSize: const Size(0, 36),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        foregroundColor: context.appThemeTokens.textSecondary,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.folder_open_rounded, size: 16),
          const SizedBox(width: 4),
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: context.appThemeTokens.textSecondary,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const Icon(Icons.expand_more_rounded, size: 18),
        ],
      ),
    ),
  );
}
