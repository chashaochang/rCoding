import 'package:flutter/material.dart';

import 'app_dialog.dart';
import 'app_sheet_content.dart';

import '../l10n/app_text.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_settings_theme.dart';
import '../theme/app_theme_tokens.dart';
import 'app_floating_scaffold.dart';
import 'settings_surface.dart';

enum SettingsNoticeTone { info, success, warning, danger }

class SettingsPageBody extends StatelessWidget {
  const SettingsPageBody({
    super.key,
    required this.children,
    this.onRefresh,
    this.controller,
    this.physics,
    this.topPadding,
    this.bottomPadding,
  });

  final List<Widget> children;
  final Future<void> Function()? onRefresh;
  final ScrollController? controller;
  final ScrollPhysics? physics;
  final double? topPadding;
  final double? bottomPadding;

  @override
  Widget build(BuildContext context) {
    final compact = MediaQuery.sizeOf(context).width <= 380;
    final floatingInsets = AppFloatingBodyInsets.maybeOf(context);
    final navigationInset = floatingInsets?.topInset ?? 0;
    final availableWidth =
        MediaQuery.sizeOf(context).width -
        MediaQuery.paddingOf(context).horizontal;
    final horizontalPadding =
        ((availableWidth - AppSettingsStyle.contentMaxWidth) / 2).clamp(
          compact ? 16.0 : 20.0,
          double.infinity,
        );
    final contentPadding = EdgeInsets.fromLTRB(
      horizontalPadding,
      topPadding ?? (floatingInsets == null ? (compact ? 12 : 20) : 12),
      horizontalPadding,
      bottomPadding ?? 24,
    );
    final effectivePhysics =
        physics ??
        (onRefresh == null ? null : const AlwaysScrollableScrollPhysics());
    final Widget list = navigationInset == 0
        ? ListView(
            controller: controller,
            physics: effectivePhysics,
            padding: contentPadding,
            children: children,
          )
        : CustomScrollView(
            controller: controller,
            physics: effectivePhysics,
            slivers: [
              // 告知 viewport 顶部实际被导航占用的高度，ensureVisible 和键盘
              // 自动定位才能避开浮层；透明占位不拦截触摸，也不重复绘制背景。
              SliverPersistentHeader(
                pinned: true,
                delegate: _FloatingNavigationSpacer(navigationInset),
              ),
              SliverPadding(
                padding: contentPadding,
                sliver: SliverList.list(children: children),
              ),
            ],
          );

    return SafeArea(
      // 导航安全高度已放入可滚动内容，避免 SafeArea 再次补偿状态栏。
      top: navigationInset == 0,
      child: MediaQuery.removePadding(
        context: context,
        // 顶部高度已由 pinned sliver 消费，内层 shrinkWrap 列表不能再次
        // 继承 Scaffold 注入的导航 padding，否则会多出整条导航栏的空白。
        removeTop: navigationInset > 0,
        child: onRefresh == null
            ? list
            : RefreshIndicator(onRefresh: onRefresh!, child: list),
      ),
    );
  }
}

class _FloatingNavigationSpacer extends SliverPersistentHeaderDelegate {
  _FloatingNavigationSpacer(this.extent);

  final double extent;

  @override
  double get minExtent => extent;

  @override
  double get maxExtent => extent;

  @override
  Widget build(
    BuildContext context,
    double shrinkOffset,
    bool overlapsContent,
  ) => const IgnorePointer(child: SizedBox.expand());

  @override
  bool shouldRebuild(_FloatingNavigationSpacer oldDelegate) =>
      extent != oldDelegate.extent;
}

class SettingsSectionLabel extends StatelessWidget {
  const SettingsSectionLabel(this.label, {super.key});

  final String label;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final plainRows =
        Theme.of(context).extension<AppSettingsTheme>()?.plainRows == true;
    return Padding(
      padding: const EdgeInsets.fromLTRB(8, 0, 8, 12),
      child: Text(
        label,
        style:
            (plainRows
                    ? Theme.of(context).textTheme.bodyMedium
                    : Theme.of(context).textTheme.labelMedium)
                ?.copyWith(
                  color: colorScheme.onSurfaceVariant,
                  fontWeight: plainRows ? FontWeight.w500 : FontWeight.w600,
                ),
      ),
    );
  }
}

class SettingsSectionGap extends StatelessWidget {
  const SettingsSectionGap({super.key});

  @override
  Widget build(BuildContext context) {
    return const SizedBox(height: 24);
  }
}

class SettingsPanel extends StatelessWidget {
  const SettingsPanel({super.key, required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final content = _SettingsPanelScope(
      child: Column(mainAxisSize: MainAxisSize.min, children: children),
    );
    // 保留 Codex 主题的扁平分组；其余主题沿用统一圆角表面。
    if (Theme.of(context).extension<AppSettingsTheme>()?.plainRows == true) {
      return content;
    }
    return SettingsSurface(padding: const EdgeInsets.all(4), child: content);
  }
}

/// 组内以留白分隔，独立卡片之间保留更大的间距。
class SettingsItemGap extends StatelessWidget {
  const SettingsItemGap({super.key});

  @override
  Widget build(BuildContext context) {
    return SizedBox(height: _SettingsPanelScope.contains(context) ? 4 : 12);
  }
}

class _SettingsPanelScope extends InheritedWidget {
  const _SettingsPanelScope({required super.child});

  static bool contains(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_SettingsPanelScope>() != null;

  @override
  bool updateShouldNotify(_SettingsPanelScope oldWidget) => false;
}

class SettingsInfoRow extends StatelessWidget {
  const SettingsInfoRow({
    super.key,
    required this.icon,
    required this.title,
    this.subtitle,
    this.value,
    this.trailing,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final String? value;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return _SettingsRowShell(
      icon: icon,
      title: title,
      subtitle: subtitle,
      value: value,
      trailing: trailing,
    );
  }
}

class SettingsActionRow extends StatelessWidget {
  const SettingsActionRow({
    super.key,
    required this.icon,
    required this.title,
    required this.onTap,
    this.subtitle,
    this.value,
    this.trailing,
    this.destructive = false,
    this.showChevron = true,
    this.enabled = true,
    this.loading = false,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final String? value;
  final VoidCallback? onTap;
  final Widget? trailing;
  final bool destructive;
  final bool showChevron;
  final bool enabled;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final actionColor = destructive ? colorScheme.error : colorScheme.primary;
    final effectiveTrailing =
        trailing ??
        (loading
            ? SizedBox.square(
                dimension: 18,
                child: CircularProgressIndicator(
                  strokeWidth: 2,
                  color: actionColor,
                ),
              )
            : showChevron
            ? Icon(
                Icons.chevron_right_rounded,
                color: destructive
                    ? colorScheme.error.withValues(alpha: 0.72)
                    : colorScheme.onSurfaceVariant,
              )
            : null);

    return _SettingsRowShell(
      icon: icon,
      title: title,
      subtitle: subtitle,
      value: value,
      trailing: effectiveTrailing,
      onTap: enabled && !loading ? onTap : null,
      destructive: destructive,
      enabled: enabled,
    );
  }
}

class SettingsSwitchRow extends StatelessWidget {
  const SettingsSwitchRow({
    super.key,
    required this.icon,
    required this.title,
    required this.value,
    required this.onChanged,
    this.subtitle,
    this.enabled = true,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final bool value;
  final ValueChanged<bool>? onChanged;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    return _SettingsRowShell(
      icon: icon,
      title: title,
      subtitle: subtitle,
      enabled: enabled,
      onTap: enabled && onChanged != null ? () => onChanged!(!value) : null,
      trailing: Switch(value: value, onChanged: enabled ? onChanged : null),
    );
  }
}

class SettingsFormBlock extends StatelessWidget {
  const SettingsFormBlock({
    super.key,
    required this.child,
    this.label,
    this.description,
    this.padding,
  });

  final Widget child;
  final String? label;
  final String? description;
  final EdgeInsetsGeometry? padding;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Padding(
      padding: padding ?? const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (label != null) ...[
            Text(
              label!,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 8),
          ],
          child,
          if (description != null) ...[
            const SizedBox(height: 6),
            Text(
              description!,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: colorScheme.onSurfaceVariant,
                height: 1.35,
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class SettingsNotice extends StatelessWidget {
  const SettingsNotice({
    super.key,
    required this.message,
    this.title,
    this.tone = SettingsNoticeTone.info,
    this.icon,
  });

  final String? title;
  final String message;
  final SettingsNoticeTone tone;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final colors = _noticeColors(context, tone);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: colors.background,
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon ?? _noticeIcon(tone), color: colors.foreground, size: 18),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (title != null) ...[
                  Text(
                    title!,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: colors.foreground,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 2),
                ],
                Text(
                  message,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: colors.foreground,
                    height: 1.4,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class SettingsErrorState extends StatelessWidget {
  const SettingsErrorState({
    super.key,
    required this.title,
    this.message,
    this.onRetry,
    this.retryLabel,
    this.icon = Icons.error_outline_rounded,
  });

  final String title;
  final String? message;
  final VoidCallback? onRetry;
  final String? retryLabel;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return SafeArea(
      child: Center(
        child: SingleChildScrollView(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 360),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, size: 40, color: colorScheme.primary),
                  const SizedBox(height: 12),
                  Text(
                    title,
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  if (message != null) ...[
                    const SizedBox(height: 6),
                    Text(
                      message!,
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        height: 1.4,
                      ),
                    ),
                  ],
                  if (onRetry != null) ...[
                    const SizedBox(height: 14),
                    FilledButton.icon(
                      onPressed: onRetry,
                      icon: const Icon(Icons.refresh_rounded),
                      label: Text(retryLabel ?? context.tr('重新加载')),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class SettingsLoadingState extends StatelessWidget {
  const SettingsLoadingState({super.key, this.label});

  final String? label;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Center(
        child: SingleChildScrollView(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const CircularProgressIndicator(),
                if (label != null) ...[
                  const SizedBox(height: 12),
                  Text(
                    label!,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class SettingsBottomSheetFrame extends StatelessWidget {
  const SettingsBottomSheetFrame({
    super.key,
    required this.title,
    required this.child,
    this.subtitle,
    this.actions = const [],
    this.scrollable = true,
  });

  final String title;
  final String? subtitle;
  final Widget child;
  final List<Widget> actions;
  final bool scrollable;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final compact = media.size.width <= 380;
    final content = Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 16 : 20,
        4,
        compact ? 16 : 20,
        media.viewInsets.bottom + media.padding.bottom + 16,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AppSheetHeader(
            title: title,
            subtitle: subtitle,
            padding: const EdgeInsets.only(bottom: 16),
            trailing: actions.isEmpty
                ? null
                : Wrap(spacing: 8, children: actions),
          ),
          child,
        ],
      ),
    );

    return Theme(
      data: AppSettingsStyle.theme(Theme.of(context), context.appThemeTokens),
      child: scrollable ? SingleChildScrollView(child: content) : content,
    );
  }
}

Future<bool> showSettingsConfirmDialog({
  required BuildContext context,
  required String title,
  required String message,
  required String confirmLabel,
  String? cancelLabel,
  bool destructive = false,
  IconData? icon,
}) async {
  final colorScheme = Theme.of(context).colorScheme;
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => AppDialog(
      icon:
          icon ??
          (destructive
              ? Icons.warning_amber_rounded
              : Icons.help_outline_rounded),
      destructive: destructive,
      title: Text(title),
      content: Text(message),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(false),
          child: Text(cancelLabel ?? dialogContext.tr('取消')),
        ),
        FilledButton(
          style: destructive
              ? FilledButton.styleFrom(
                  backgroundColor: colorScheme.error,
                  foregroundColor: colorScheme.onError,
                )
              : null,
          onPressed: () => Navigator.of(dialogContext).pop(true),
          child: Text(confirmLabel),
        ),
      ],
    ),
  );
  return confirmed ?? false;
}

class _SettingsRowShell extends StatelessWidget {
  const _SettingsRowShell({
    required this.icon,
    required this.title,
    this.subtitle,
    this.value,
    this.trailing,
    this.onTap,
    this.destructive = false,
    this.enabled = true,
  });

  final IconData icon;
  final String title;
  final String? subtitle;
  final String? value;
  final Widget? trailing;
  final VoidCallback? onTap;
  final bool destructive;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final accentColor = destructive ? colorScheme.error : colorScheme.primary;
    final plainRows =
        Theme.of(context).extension<AppSettingsTheme>()?.plainRows == true;
    final grouped = _SettingsPanelScope.contains(context);
    final row = Opacity(
      opacity: enabled ? 1 : 0.46,
      child: InkWell(
        onTap: onTap,
        borderRadius: plainRows
            ? BorderRadius.zero
            : AppSettingsStyle.controlRadius,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56),
          child: Padding(
            padding: plainRows
                ? const EdgeInsets.symmetric(horizontal: 2, vertical: 13)
                : const EdgeInsets.all(16),
            child: LayoutBuilder(
              builder: (context, constraints) {
                // 窄屏、长值与放大文字改为上下排，避免挤压标题和操作区。
                final stacked =
                    constraints.maxWidth < 320 ||
                    MediaQuery.textScalerOf(context).scale(1) > 1.25 ||
                    subtitle != null ||
                    (value?.length ?? 0) > 22;
                final valueText = value == null
                    ? null
                    : Text(
                        value!,
                        textAlign: stacked ? TextAlign.start : TextAlign.end,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: colorScheme.onSurfaceVariant,
                          height: 1.4,
                        ),
                      );
                return Row(
                  children: [
                    Container(
                      width: plainRows ? 34 : 32,
                      height: plainRows ? 34 : 32,
                      decoration: plainRows
                          ? null
                          : BoxDecoration(
                              color: accentColor.withValues(alpha: 0.08),
                              borderRadius: AppSettingsStyle.controlRadius,
                            ),
                      child: Icon(
                        icon,
                        color: plainRows && !destructive
                            ? colorScheme.onSurfaceVariant
                            : accentColor,
                        size: plainRows ? 24 : 18,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            title,
                            style: Theme.of(context).textTheme.bodyMedium
                                ?.copyWith(
                                  color: destructive ? colorScheme.error : null,
                                  fontWeight: FontWeight.w600,
                                ),
                          ),
                          if (subtitle != null) ...[
                            const SizedBox(height: 4),
                            Text(
                              subtitle!,
                              // 远端扩展说明可能很长，限制副文案行数以保持列表浏览密度。
                              maxLines: 4,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.bodySmall
                                  ?.copyWith(
                                    color: colorScheme.onSurfaceVariant,
                                    height: 1.4,
                                  ),
                            ),
                          ],
                          if (stacked && valueText != null) ...[
                            const SizedBox(height: 4),
                            valueText,
                          ],
                        ],
                      ),
                    ),
                    if (!stacked && valueText != null) ...[
                      const SizedBox(width: 16),
                      Flexible(child: valueText),
                    ],
                    if (trailing != null) ...[
                      const SizedBox(width: 12),
                      trailing!,
                    ],
                  ],
                );
              },
            ),
          ),
        ),
      ),
    );
    return grouped || plainRows
        ? row
        : SettingsSurface(padding: EdgeInsets.zero, child: row);
  }
}

({Color foreground, Color background}) _noticeColors(
  BuildContext context,
  SettingsNoticeTone tone,
) {
  final colors = context.appThemeTokens;
  return switch (tone) {
    SettingsNoticeTone.success => (
      foreground: colors.success,
      background: colors.successSoft,
    ),
    SettingsNoticeTone.warning => (
      foreground: colors.warning,
      background: colors.warningSoft,
    ),
    SettingsNoticeTone.danger => (
      foreground: colors.danger,
      background: colors.dangerSoft,
    ),
    SettingsNoticeTone.info => (
      foreground: colors.primary,
      background: colors.primarySoft,
    ),
  };
}

IconData _noticeIcon(SettingsNoticeTone tone) {
  return switch (tone) {
    SettingsNoticeTone.success => Icons.check_circle_outline_rounded,
    SettingsNoticeTone.warning => Icons.warning_amber_rounded,
    SettingsNoticeTone.danger => Icons.error_outline_rounded,
    SettingsNoticeTone.info => Icons.info_outline_rounded,
  };
}
