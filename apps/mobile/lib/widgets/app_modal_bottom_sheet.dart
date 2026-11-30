import 'package:flutter/material.dart';

import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_system_ui.dart';
import '../theme/app_theme_tokens.dart';

/// 统一弹窗顶部拖拽条与内容留白，键盘安全区仍只在外壳消耗一次。
class AppBottomSheetChrome extends StatelessWidget {
  const AppBottomSheetChrome({
    super.key,
    required this.child,
    this.showHandle = true,
  });

  final Widget child;
  final bool showHandle;

  @override
  Widget build(BuildContext context) {
    if (!showHandle) {
      return child;
    }
    return Stack(
      fit: StackFit.passthrough,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: AppModalStyle.sheetContentTop),
          child: child,
        ),
        Positioned(
          top: AppModalStyle.sheetHandleTop,
          left: 0,
          right: 0,
          child: Center(
            child: Semantics(
              container: true,
              label: MaterialLocalizations.of(context).bottomSheetLabel,
              child: Container(
                key: const ValueKey('app-bottom-sheet-handle'),
                width: 32,
                height: AppModalStyle.sheetHandleHeight,
                decoration: BoxDecoration(
                  color:
                      Theme.of(context).bottomSheetTheme.dragHandleColor ??
                      Theme.of(context).colorScheme.outline,
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

Future<T?> showAppModalBottomSheet<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  Color? backgroundColor,
  String? barrierLabel,
  double? elevation,
  ShapeBorder? shape,
  Clip? clipBehavior,
  BoxConstraints? constraints,
  Color? barrierColor,
  bool isScrollControlled = false,
  double scrollControlDisabledMaxHeightRatio = 9.0 / 16.0,
  bool useRootNavigator = false,
  bool isDismissible = true,
  bool enableDrag = true,
  bool? showDragHandle,
  bool fullWidth = true,
  bool useSafeArea = true,
  RouteSettings? routeSettings,
  AnimationController? transitionAnimationController,
  Offset? anchorPoint,
  AnimationStyle? sheetAnimationStyle,
  bool? requestFocus,
}) {
  return showModalBottomSheet<T>(
    context: context,
    builder: (sheetContext) {
      final media = MediaQuery.of(sheetContext);
      final tokens = sheetContext.appThemeTokens;
      final bottomSafeArea = AppSystemUi.bottomSafeInset(sheetContext);
      return Padding(
        padding: EdgeInsets.fromLTRB(
          fullWidth ? 0 : AppFloatingStyle.navigationInset,
          0,
          fullWidth ? 0 : AppFloatingStyle.navigationInset,
          AppFloatingStyle.navigationInset +
              bottomSafeArea +
              media.viewInsets.bottom,
        ),
        // 已在表面外消耗键盘与底部安全区，正文的既有 Padding/SafeArea 不再重复补偿。
        child: MediaQuery(
          data: media.copyWith(
            padding: media.padding.copyWith(bottom: 0),
            viewPadding: media.viewPadding.copyWith(bottom: 0),
            viewInsets: media.viewInsets.copyWith(bottom: 0),
          ),
          child: Theme(
            data: AppModalStyle.contentTheme(Theme.of(sheetContext), tokens),
            child: Material(
              key: const ValueKey('app-modal-sheet-surface'),
              color: backgroundColor ?? AppModalStyle.surface(tokens),
              surfaceTintColor: Colors.transparent,
              shadowColor: AppModalStyle.shadowColor(tokens),
              elevation: elevation ?? AppModalStyle.elevation,
              shape: shape ?? AppModalStyle.shape(tokens),
              clipBehavior: clipBehavior ?? Clip.antiAlias,
              child: SizedBox(
                // 弹窗默认左右贴边，短内容也撑满表面；正文仍保留各自的内边距。
                width: fullWidth ? double.infinity : null,
                child: AppBottomSheetChrome(
                  showHandle: showDragHandle ?? true,
                  child: Builder(builder: builder),
                ),
              ),
            ),
          ),
        ),
      );
    },
    backgroundColor: Colors.transparent,
    barrierLabel: barrierLabel,
    elevation: 0,
    shape: const RoundedRectangleBorder(),
    clipBehavior: Clip.none,
    constraints:
        constraints ??
        (fullWidth
            ? const BoxConstraints(maxWidth: double.infinity)
            : const BoxConstraints(
                maxWidth:
                    AppLayoutTokens.contentMaxWidth +
                    2 * AppFloatingStyle.navigationInset,
              )),
    barrierColor: barrierColor ?? AppModalStyle.barrier(context.appThemeTokens),
    isScrollControlled: isScrollControlled,
    scrollControlDisabledMaxHeightRatio: scrollControlDisabledMaxHeightRatio,
    useRootNavigator: useRootNavigator,
    isDismissible: isDismissible,
    enableDrag: enableDrag,
    // Material 默认拖拽条占 48dp 高度；视觉拖拽条由 AppBottomSheetChrome 提供。
    showDragHandle: false,
    useSafeArea: useSafeArea,
    routeSettings: routeSettings,
    transitionAnimationController: transitionAnimationController,
    anchorPoint: anchorPoint,
    sheetAnimationStyle: sheetAnimationStyle,
    requestFocus: requestFocus,
  );
}
