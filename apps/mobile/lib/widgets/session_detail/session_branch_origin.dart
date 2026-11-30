import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/remote_session.dart';
import '../../theme/app_theme_tokens.dart';

class SessionBranchOrigin extends StatelessWidget {
  const SessionBranchOrigin({
    super.key,
    required this.session,
    this.onOpenSource,
  });

  final RemoteSessionModel session;
  final VoidCallback? onOpenSource;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      key: const ValueKey('session-branch-origin'),
      padding: const EdgeInsets.symmetric(vertical: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Divider(color: tokens.textMuted.withValues(alpha: 0.18)),
          InkWell(
            onTap: onOpenSource,
            borderRadius: BorderRadius.circular(8),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 4),
              child: Row(
                children: [
                  Icon(
                    Icons.call_split_rounded,
                    size: 18,
                    color: tokens.textSecondary,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      '${context.tr('分支自')} ${session.forkedFromTitle ?? context.tr('原聊天')}',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                      ),
                    ),
                  ),
                  if (onOpenSource != null) ...[
                    const SizedBox(width: 8),
                    Icon(
                      Icons.arrow_outward_rounded,
                      size: 16,
                      color: tokens.textMuted,
                    ),
                  ],
                ],
              ),
            ),
          ),
          if (!session.isAssistant)
            Padding(
              padding: const EdgeInsets.only(left: 30),
              child: Text(
                context.tr('共用当前工作目录'),
                style: Theme.of(
                  context,
                ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
              ),
            ),
        ],
      ),
    );
  }
}
