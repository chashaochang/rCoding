import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_theme_tokens.dart';

class SessionDrawerFloatingHeader extends StatelessWidget {
  const SessionDrawerFloatingHeader({
    super.key,
    required this.brand,
    required this.status,
    this.onOpenQuota,
  });

  final Widget brand;
  final String status;
  final ValueChanged<BuildContext>? onOpenQuota;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(22, 8, 14, 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Row(
              children: [
                Expanded(
                  child: Row(
                    children: [
                      SizedBox.square(dimension: 28, child: brand),
                      const SizedBox(width: AppLayoutTokens.spaceSm),
                      Expanded(
                        // 品牌标识仅在空间不足时缩小；不限制状态和操作文字的系统字号。
                        child: FittedBox(
                          fit: BoxFit.scaleDown,
                          alignment: Alignment.centerLeft,
                          child: Text(
                            'rCoding',
                            maxLines: 1,
                            style: Theme.of(context).textTheme.titleMedium
                                ?.copyWith(fontWeight: FontWeight.w600),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                if (onOpenQuota != null)
                  Builder(
                    builder: (buttonContext) => IconButton(
                      key: const ValueKey('drawer-quota-button'),
                      tooltip: context.tr('模型额度'),
                      onPressed: () => onOpenQuota!(buttonContext),
                      icon: Icon(
                        Icons.account_balance_wallet_outlined,
                        size: 20,
                        color: tokens.textSecondary,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          // 状态单独排布，避免长连接名称挤占品牌区域。
          Padding(
            padding: const EdgeInsets.only(top: 4, right: 8),
            child: Text(
              status,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
            ),
          ),
        ],
      ),
    );
  }
}
