import 'package:flutter/material.dart';

import '../l10n/app_text.dart';

class HarmonySelfUpdateDialog extends StatelessWidget {
  const HarmonySelfUpdateDialog({super.key});

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    child: AlertDialog(
      scrollable: true,
      title: Text(context.tr('即将更新 rCoding')),
      content: Text(
        context.tr('安装包已准备就绪。安装更新时本应用将关闭，请等待安装完成后重新打开。\n\n是否现在安装？'),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, false),
          child: Text(context.tr('暂不安装')),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, true),
          child: Text(context.tr('继续安装')),
        ),
      ],
    ),
  );
}
