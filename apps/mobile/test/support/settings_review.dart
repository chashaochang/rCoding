import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

Future<void> loadSettingsReviewFonts() async {
  final font = FontLoader('AlibabaPuHuiTi');
  for (final weight in ['55-Regular', '65-Medium', '75-SemiBold', '85-Bold']) {
    font.addFont(
      rootBundle.load(
        'assets/fonts/alibaba-puhuiti-2/AlibabaPuHuiTi-2-$weight.ttf',
      ),
    );
  }
  await font.load();
  await (FontLoader(
    'MaterialIcons',
  )..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'))).load();
}

/// 仅显式指定目录时保存真实 Flutter 渲染，用于本地目视检查。
Future<void> captureSettingsReview(
  WidgetTester tester,
  GlobalKey key,
  String name,
) async {
  final output = Platform.environment['RCODING_SETTINGS_REVIEW_DIR'];
  if (output == null) return;
  final boundary =
      key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
  await tester.runAsync(() async {
    await Directory(output).create(recursive: true);
    final image = await boundary.toImage(pixelRatio: 2);
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    await File('$output/$name.png').writeAsBytes(bytes!.buffer.asUint8List());
    image.dispose();
  });
}
