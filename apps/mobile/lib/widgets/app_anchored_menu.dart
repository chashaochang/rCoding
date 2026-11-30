import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_modal_style.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';

/// 与入口等宽的轻量菜单；短屏或键盘展开时选空间较大的一侧。
Future<T?> showAppAnchoredMenu<T>({
  required BuildContext context,
  required Key menuKey,
  required WidgetBuilder builder,
}) {
  final navigator = Navigator.of(context, rootNavigator: true);
  final overlay = navigator.overlay!.context.findRenderObject()! as RenderBox;
  Rect? readAnchor() {
    if (!context.mounted) return null;
    final box = context.findRenderObject();
    if (box is! RenderBox || !box.attached || !box.hasSize) return null;
    return box.localToGlobal(Offset.zero, ancestor: overlay) & box.size;
  }

  final initialAnchor = readAnchor();
  if (initialAnchor == null) return Future.value();
  final themes = InheritedTheme.capture(from: context, to: navigator.context);
  return showGeneralDialog<T>(
    context: context,
    barrierDismissible: true,
    barrierLabel: MaterialLocalizations.of(context).menuDismissLabel,
    barrierColor: Colors.transparent,
    transitionDuration: AppMotion.disabled(context)
        ? Duration.zero
        : const Duration(milliseconds: 120),
    pageBuilder: (menuContext, _, _) => themes.wrap(
      LayoutBuilder(
        builder: (context, constraints) {
          final media = MediaQuery.of(context);
          final leftEdge = math.min(
            media.padding.left + 12,
            constraints.maxWidth,
          );
          final topEdge = math.min(
            media.padding.top + 12,
            constraints.maxHeight,
          );
          final safe = Rect.fromLTRB(
            leftEdge,
            topEdge,
            math.max(leftEdge, constraints.maxWidth - media.padding.right - 12),
            math.max(
              topEdge,
              constraints.maxHeight -
                  math.max(media.padding.bottom, media.viewInsets.bottom) -
                  12,
            ),
          );
          final anchor = readAnchor() ?? initialAnchor;
          final width = math.min(anchor.width, safe.width);
          // 键盘或旋转可能让入口移出安全区，定位与高度必须一起约束。
          final lowerEdge = (anchor.bottom + 6).clamp(safe.top, safe.bottom);
          final upperEdge = (anchor.top - 6).clamp(safe.top, safe.bottom);
          final below = safe.bottom - lowerEdge;
          final above = upperEdge - safe.top;
          final downward = below >= 240 || below >= above;
          final tokens = context.appThemeTokens;
          final shape = AppModalStyle.shape(tokens);
          return Stack(
            children: [
              Positioned(
                left: anchor.left.clamp(safe.left, safe.right - width),
                top: downward ? lowerEdge : null,
                bottom: downward ? null : constraints.maxHeight - upperEdge,
                width: width,
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxHeight: math.min(360.0, downward ? below : above),
                  ),
                  child: DecoratedBox(
                    key: menuKey,
                    decoration: AppModalStyle.menuDecoration(tokens).copyWith(
                      color: tokens.surface,
                      borderRadius: shape.borderRadius,
                    ),
                    child: Material(
                      type: MaterialType.transparency,
                      shape: shape,
                      clipBehavior: Clip.antiAlias,
                      child: Builder(builder: builder),
                    ),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    ),
  );
}
