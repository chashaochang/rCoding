import 'package:flutter/material.dart';

import '../l10n/app_text.dart';

/// 会话提供设置入口，工具卡只展示明确的拒绝信息，不修改权限或重试工具。
class PermissionSettingsScope extends InheritedWidget {
  const PermissionSettingsScope({
    super.key,
    required this.onOpenSettings,
    required super.child,
  });

  final VoidCallback onOpenSettings;

  @override
  bool updateShouldNotify(PermissionSettingsScope oldWidget) =>
      onOpenSettings != oldWidget.onOpenSettings;
}

class PermissionDeniedNotice extends StatelessWidget {
  const PermissionDeniedNotice({super.key, required this.denial});

  final Map<String, dynamic> denial;

  @override
  Widget build(BuildContext context) {
    final openSettings = context
        .dependOnInheritedWidgetOfExactType<PermissionSettingsScope>()
        ?.onOpenSettings;
    final mode = denial['mode']?.toString().trim() ?? '';
    final reason = denial['reason']?.toString().trim() ?? '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(context.tr('未获授权')),
        if (mode.isNotEmpty) Text('${context.tr('权限模式')}：$mode'),
        if (reason.isNotEmpty) SelectableText(reason),
        TextButton.icon(
          icon: const Icon(Icons.shield_outlined),
          label: Text(context.tr('处理权限')),
          onPressed: () async {
            final viewSettings = await showDialog<bool>(
              context: context,
              builder: (context) => AlertDialog(
                title: Text(context.tr('处理权限')),
                content: Text(
                  context.tr(
                    '此工具未获授权，当前没有待处理的授权请求。请检查 Provider 的权限模式与允许规则。修改设置后，请新建会话或切换 Provider，再重新发起任务；已有会话可能仍使用原配置。此操作不会自动重试工具。',
                  ),
                ),
                actions: [
                  TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: Text(context.tr('关闭')),
                  ),
                  if (openSettings != null)
                    FilledButton(
                      onPressed: () => Navigator.pop(context, true),
                      child: Text(context.tr('查看设置')),
                    ),
                ],
              ),
            );
            if (viewSettings == true && context.mounted) openSettings?.call();
          },
        ),
      ],
    );
  }
}
