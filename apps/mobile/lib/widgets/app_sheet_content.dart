import 'package:flutter/material.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';

/// 底部弹层共用标题层级，留白由弹层外壳及这里的底部间距分别负责。
class AppSheetHeader extends StatelessWidget {
  const AppSheetHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.leading,
    this.trailing,
    this.padding = const EdgeInsets.fromLTRB(20, 0, 20, 16),
  });
  final String title;
  final String? subtitle;
  final Widget? leading;
  final Widget? trailing;
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final heading = Semantics(
      header: true,
      child: Text(
        title,
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
          fontSize: 18,
          fontWeight: FontWeight.w600,
          color: tokens.textPrimary,
        ),
      ),
    );
    return Padding(
      padding: padding,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              if (leading != null) ...[leading!, const SizedBox(width: 12)],
              Expanded(child: heading),
              if (trailing != null) ...[const SizedBox(width: 8), trailing!],
            ],
          ),
          if (subtitle != null) ...[
            const SizedBox(height: 8),
            Text(
              subtitle!,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.textSecondary,
                height: 1.45,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

/// 选择列表使用柔和实体底色和选中填充，不叠加描边与投影。
class AppSheetOption extends StatelessWidget {
  const AppSheetOption({
    super.key,
    required this.title,
    this.subtitle,
    this.leading,
    this.selected = false,
    this.enabled = true,
    this.onTap,
  });
  final Widget title;
  final Widget? subtitle;
  final Widget? leading;
  final bool selected;
  final bool enabled;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: selected ? tokens.primarySoft : tokens.surfaceSoft,
        borderRadius: AppSettingsStyle.controlRadius,
        clipBehavior: Clip.antiAlias,
        child: ListTile(
          title: title,
          subtitle: subtitle,
          leading: leading,
          selected: selected,
          enabled: enabled,
          onTap: onTap,
          selectedColor: tokens.primary,
          iconColor: selected ? tokens.primary : tokens.textSecondary,
          titleTextStyle: Theme.of(
            context,
          ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
          subtitleTextStyle: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: tokens.textSecondary,
            height: 1.4,
          ),
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 16,
            vertical: 6,
          ),
          trailing: selected
              ? Icon(
                  Icons.check_circle_rounded,
                  color: tokens.primary,
                  size: 20,
                )
              : null,
        ),
      ),
    );
  }
}
