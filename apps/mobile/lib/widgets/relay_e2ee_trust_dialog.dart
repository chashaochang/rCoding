import 'package:flutter/material.dart';

import '../l10n/app_text.dart';

Future<bool> showRelayE2eeVerifyDialog({
  required GlobalKey<NavigatorState> navigatorKey,
  required String gatewayId,
  required String safetyNumber,
}) async {
  final context = navigatorKey.currentContext;
  if (context == null) {
    return false;
  }
  final result = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (dialogContext) {
      return AlertDialog(
        title: Text(AppText.current('确认远程 Gateway 安全码')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              '${AppText.current('首次通过中继连接此 Gateway，请核对本机控制台显示的端到端安全码一致后再继续。')}\n\nGateway ID: $gatewayId',
            ),
            const SizedBox(height: 12),
            SelectableText(
              safetyNumber,
              style: const TextStyle(
                fontFamily: 'JetBrainsMono',
                fontWeight: FontWeight.w600,
                fontSize: 14,
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(AppText.current('取消')),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(AppText.current('确认并信任')),
          ),
        ],
      );
    },
  );
  return result == true;
}

Future<bool> showRelayE2eeKeyMismatchDialog({
  required GlobalKey<NavigatorState> navigatorKey,
  required String gatewayId,
  required String expectedSafetyNumber,
  required String receivedSafetyNumber,
}) async {
  final context = navigatorKey.currentContext;
  if (context == null) {
    return false;
  }
  final result = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (dialogContext) {
      final colorScheme = Theme.of(dialogContext).colorScheme;
      return AlertDialog(
        title: Text(AppText.current('检测到 Gateway 身份密钥变更')),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              AppText.current(
                '此 Gateway 的端到端加密公钥与此前记录不一致，可能存在中间人攻击或 Gateway 已被重新安装。如非您本人重装 Gateway，请立即取消。',
              ),
            ),
            const SizedBox(height: 12),
            Text('${AppText.current('Gateway ID')}: $gatewayId'),
            const SizedBox(height: 8),
            Text(
              '${AppText.current('原安全码')}：$expectedSafetyNumber',
              style: const TextStyle(fontFamily: 'JetBrainsMono', fontSize: 12),
            ),
            const SizedBox(height: 4),
            Text(
              '${AppText.current('当前安全码')}：$receivedSafetyNumber',
              style: TextStyle(
                fontFamily: 'JetBrainsMono',
                fontSize: 12,
                color: colorScheme.error,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: Text(AppText.current('取消')),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: colorScheme.error,
              foregroundColor: colorScheme.onError,
            ),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(AppText.current('仍要更新信任')),
          ),
        ],
      );
    },
  );
  return result == true;
}
