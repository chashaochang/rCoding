import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';

/// 草稿工具栏只呈现 Provider 名称，长名称省略但保留完整语义提示。
class SessionProviderTextButton extends StatelessWidget {
  const SessionProviderTextButton({
    super.key,
    required this.label,
    required this.loading,
    required this.retry,
    required this.onPressed,
  });

  final String label;
  final bool loading;
  final bool retry;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: '${context.tr(retry ? '重新加载' : '选择 Provider')}：$label',
      child: TextButton(
        key: const ValueKey('session-provider-selector'),
        onPressed: onPressed,
        style: TextButton.styleFrom(
          minimumSize: const Size(0, 36),
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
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
            const SizedBox(width: 3),
            if (loading)
              const SizedBox.square(
                dimension: 14,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            else
              Icon(
                retry ? Icons.refresh_rounded : Icons.expand_more_rounded,
                size: 18,
              ),
          ],
        ),
      ),
    );
  }
}
