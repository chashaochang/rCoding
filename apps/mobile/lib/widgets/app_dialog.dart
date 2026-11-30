import 'package:flutter/material.dart';

import '../theme/app_modal_style.dart';
import '../theme/app_theme_tokens.dart';

/// 复用 Material 的滚动、按钮换行和无障碍语义，统一中心弹窗的视觉层级。
class AppDialog extends StatelessWidget {
  const AppDialog({
    super.key,
    required this.title,
    this.icon,
    this.destructive = false,
    this.preserveContentInsets = false,
    this.content,
    this.actions = const [],
  });

  final Widget title;
  final IconData? icon;
  final bool destructive;
  final bool preserveContentInsets;
  final Widget? content;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    const titleInsets = EdgeInsets.fromLTRB(20, 20, 20, 0);
    const contentInsets = EdgeInsets.fromLTRB(20, 12, 20, 8);
    // AlertDialog 会随大字号收缩内边距；表单需保持安全距离，由子级实际留白。
    Widget inset(Widget child, EdgeInsets padding) =>
        preserveContentInsets ? Padding(padding: padding, child: child) : child;
    return Theme(
      data: AppModalStyle.contentTheme(Theme.of(context), tokens),
      child: AlertDialog(
        scrollable: true,
        titlePadding: preserveContentInsets ? EdgeInsets.zero : titleInsets,
        contentPadding: preserveContentInsets ? EdgeInsets.zero : contentInsets,
        actionsPadding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
        buttonPadding: const EdgeInsets.symmetric(horizontal: 4),
        actionsOverflowButtonSpacing: 8,
        title: inset(
          Row(
            children: [
              if (icon != null) ...[
                Container(
                  width: 32,
                  height: 32,
                  decoration: BoxDecoration(
                    color: destructive ? tokens.dangerSoft : tokens.surfaceSoft,
                    shape: BoxShape.circle,
                  ),
                  child: Icon(
                    icon,
                    size: 18,
                    color: destructive ? tokens.danger : tokens.textSecondary,
                  ),
                ),
                const SizedBox(width: 10),
              ],
              Flexible(child: title),
            ],
          ),
          titleInsets,
        ),
        content: content == null ? null : inset(content!, contentInsets),
        actions: actions,
      ),
    );
  }
}
