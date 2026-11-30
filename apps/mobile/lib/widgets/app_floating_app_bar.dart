import 'package:flutter/material.dart';

import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_system_ui.dart';
import '../theme/app_theme_tokens.dart';
import 'app_floating_surface.dart';

/// 页面只提供原有标题与操作；返回仍走 maybePop，保留未保存表单的拦截。
class AppFloatingAppBar extends StatelessWidget implements PreferredSizeWidget {
  const AppFloatingAppBar({
    super.key,
    required this.title,
    this.leading,
    this.actions = const [],
    this.bottom,
    this.automaticallyImplyLeading = true,
  });

  final Widget title;
  final Widget? leading;
  final List<Widget> actions;
  final PreferredSizeWidget? bottom;
  final bool automaticallyImplyLeading;

  @override
  Size get preferredSize => Size.fromHeight(
    AppFloatingStyle.toolbarHeight + (bottom?.preferredSize.height ?? 0),
  );

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final effectiveLeading =
        leading ??
        (automaticallyImplyLeading && Navigator.canPop(context)
            ? const BackButton()
            : null);
    final buttonTheme = IconButtonThemeData(
      style: IconButton.styleFrom(
        minimumSize: const Size.square(AppFloatingStyle.controlHeight),
        maximumSize: const Size.square(AppFloatingStyle.controlHeight),
        padding: EdgeInsets.zero,
        visualDensity: VisualDensity.standard,
      ),
    );
    return AppBar(
      automaticallyImplyLeading: false,
      toolbarHeight: AppFloatingStyle.toolbarHeight,
      centerTitle: false,
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      shadowColor: Colors.transparent,
      elevation: 0,
      scrolledUnderElevation: 0,
      foregroundColor: tokens.textPrimary,
      systemOverlayStyle: AppSystemUi.overlayStyleFor(tokens),
      flexibleSpace: const SizedBox.expand(
        child: AppFloatingEdgeFade(key: ValueKey('app-floating-app-bar-fade')),
      ),
      leadingWidth: effectiveLeading == null ? 0 : 68,
      leading: effectiveLeading == null
          ? null
          : Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
              child: AppFloatingSurface(
                circular: true,
                child: IconButtonTheme(
                  data: buttonTheme,
                  child: effectiveLeading,
                ),
              ),
            ),
      titleSpacing: effectiveLeading == null
          ? AppFloatingStyle.navigationInset
          : 0,
      title: Align(
        alignment: Alignment.centerLeft,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 220),
          child: AppFloatingSurface(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Align(
                widthFactor: 1,
                child: DefaultTextStyle.merge(
                  style: Theme.of(context).textTheme.titleSmall?.copyWith(
                    color: tokens.textPrimary,
                    fontWeight: FontWeight.w600,
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  child: title,
                ),
              ),
            ),
          ),
        ),
      ),
      actions: actions.isEmpty
          ? null
          : [
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 8, 12, 8),
                child: AppFloatingSurface(
                  child: IconButtonTheme(
                    data: buttonTheme,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: actions,
                    ),
                  ),
                ),
              ),
            ],
      bottom: bottom == null
          ? null
          : PreferredSize(
              preferredSize: bottom!.preferredSize,
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: AppLayoutTokens.spaceLg,
                ),
                child: bottom,
              ),
            ),
    );
  }
}
