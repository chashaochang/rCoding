import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import '../theme/app_theme_tokens.dart';

/// 登录页和空状态共用的静态轨道插画，保持品牌视觉一致且避免全屏逐帧动画。
class AppBrandOrbitArtwork extends StatelessWidget {
  const AppBrandOrbitArtwork({
    super.key,
    this.width = 360,
    this.height = 220,
    this.opacity = 0.32,
  });

  static const assetName = 'assets/branding/rcoding-orbit.svg';

  final double width;
  final double height;
  final double opacity;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ExcludeSemantics(
      child: IgnorePointer(
        child: Opacity(
          opacity: opacity,
          child: SvgPicture.asset(
            assetName,
            key: const ValueKey('rcoding-brand-orbit-artwork'),
            width: width,
            height: height,
            fit: BoxFit.contain,
            colorFilter: ColorFilter.mode(tokens.primary, BlendMode.srcIn),
          ),
        ),
      ),
    );
  }
}
