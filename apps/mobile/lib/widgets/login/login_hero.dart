import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_layout_tokens.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_brand_artwork.dart';
import '../app_brand_mark.dart';

class LoginHero extends StatelessWidget {
  const LoginHero({super.key, required this.compact});

  final bool compact;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ConstrainedBox(
      key: const ValueKey('login-hero'),
      // 大字号时让品牌与说明撑开，避免固定高度压住下方登录表单。
      constraints: BoxConstraints(minHeight: compact ? 168 : 196),
      child: Stack(
        alignment: Alignment.center,
        children: [
          Positioned.fill(
            child: AppBrandOrbitArtwork(
              opacity: Theme.of(context).brightness == Brightness.dark
                  ? 0.22
                  : 0.18,
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                AppBrandMark(size: compact ? 62 : 72),
                const SizedBox(height: AppLayoutTokens.spaceMd),
                Text(
                  'rCoding',
                  style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                    color: tokens.textPrimary,
                    letterSpacing: -0.5,
                  ),
                ),
                const SizedBox(height: AppLayoutTokens.spaceXs),
                Text(
                  context.tr('连接你的开发空间，随时继续当前任务。'),
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: tokens.textMuted,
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
