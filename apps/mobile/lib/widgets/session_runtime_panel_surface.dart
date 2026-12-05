import 'dart:ui' show DisplayFeature, DisplayFeatureState, DisplayFeatureType;

import 'package:flutter/material.dart';

import '../theme/app_settings_style.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_theme_tokens.dart';

/// 恢复 Scaffold 正文移除的键盘边距，让锚定浮层随真实视口变化重建。
class SessionRuntimePanelViewport extends StatelessWidget {
  const SessionRuntimePanelViewport({super.key, required this.builder});

  final WidgetBuilder builder;

  @override
  Widget build(BuildContext context) {
    final inherited = MediaQuery.of(context);
    return MediaQuery.fromView(
      view: View.of(context),
      child: Builder(
        builder: (viewportContext) {
          final viewport = MediaQuery.of(viewportContext);
          final keyboardHeight = viewport.viewInsets.bottom.clamp(
            0.0,
            viewport.size.height,
          );
          return MediaQuery(
            // 保留应用字号与减少动画设置，只恢复平台安全区和键盘信息。
            data: inherited.copyWith(
              padding: viewport.padding,
              viewPadding: viewport.viewPadding,
              viewInsets: viewport.viewInsets,
              // 鸿蒙 MenuAnchor 只按遮挡区域定位，需在局部视口补入键盘边界。
              // 保留真实折叠屏信息，避免面板在大字号下落入键盘区域。
              displayFeatures: [
                ...viewport.displayFeatures,
                if (keyboardHeight > 0)
                  DisplayFeature(
                    bounds: Rect.fromLTWH(
                      0,
                      viewport.size.height - keyboardHeight,
                      viewport.size.width,
                      keyboardHeight,
                    ),
                    type: DisplayFeatureType.unknown,
                    state: DisplayFeatureState.unknown,
                  ),
              ],
            ),
            child: Builder(builder: builder),
          );
        },
      ),
    );
  }
}

/// 模型与思考强度共用全局悬浮材质，切换内容时保持圆角和表面一致。
class SessionRuntimePanelSurface extends StatelessWidget {
  const SessionRuntimePanelSurface({
    super.key,
    required this.child,
    this.decorate = true,
    this.contentPadding = padding,
  });

  static const borderRadius = AppSettingsStyle.panelRadius;
  static const padding = EdgeInsets.fromLTRB(12, 4, 12, 12);

  final Widget child;
  final bool decorate;
  final EdgeInsets contentPadding;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final content = Padding(padding: contentPadding, child: child);
    return SizedBox(
      width: double.infinity,
      child: decorate
          ? DecoratedBox(
              key: const ValueKey('session-runtime-menu-background'),
              decoration: AppModalStyle.menuDecoration(tokens),
              child: content,
            )
          : content,
    );
  }
}
