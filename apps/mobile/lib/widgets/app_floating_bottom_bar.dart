import 'package:flutter/material.dart';

import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_system_ui.dart';
import '../theme/app_theme_tokens.dart';

/// 底部操作共用反向渐隐；输入法出现时把操作抬到键盘上方，收起时兼容双端底部手势横条。
class AppFloatingBottomBar extends StatelessWidget {
  const AppFloatingBottomBar({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final bottomSafe = AppSystemUi.bottomSafeInset(context);
    return DecoratedBox(
      decoration: AppFloatingStyle.edgeFade(
        context.appThemeTokens,
        fromBottom: true,
      ),
      child: SafeArea(
        top: false,
        bottom: false,
        child: Padding(
          // Scaffold 会把整个底栏计入正文占用高度，不能再在正文重复补偿键盘。
          padding: EdgeInsets.fromLTRB(
            AppLayoutTokens.spaceLg,
            AppLayoutTokens.spaceSm,
            AppLayoutTokens.spaceLg,
            AppLayoutTokens.spaceMd +
                bottomSafe +
                MediaQuery.viewInsetsOf(context).bottom,
          ),
          child: child,
        ),
      ),
    );
  }
}
