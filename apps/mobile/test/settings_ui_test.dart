import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_scaffold.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

void main() {
  for (final theme in [
    AppThemeFactory.professionalLight(),
    AppThemeFactory.paseoLight(),
    AppThemeFactory.developerDark(),
  ]) {
    testWidgets(
      '设置按钮在 ${theme.brightness} ${theme.colorScheme.primary} 下实际绘制胶囊并保留触控高度',
      (tester) async {
        var tapped = 0;
        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            home: SettingsScaffold(
              body: Column(
                children: [
                  FilledButton(
                    onPressed: () => tapped++,
                    child: const Text('保存'),
                  ),
                  TextButton(
                    onPressed: () => tapped++,
                    child: const Text('取消'),
                  ),
                ],
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        for (final label in ['保存', '取消']) {
          final button = label == '保存'
              ? find.byType(FilledButton)
              : find.byType(TextButton);
          final material = tester.widget<Material>(
            find.descendant(of: button, matching: find.byType(Material)),
          );
          expect(material.shape, isA<StadiumBorder>());
          expect(tester.getSize(button).height, greaterThanOrEqualTo(48));
          await tester.tap(button);
        }
        expect(tapped, 2);
      },
    );
  }

  testWidgets('窄屏设置页面保留安全边距', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: SettingsPageBody(children: [Text('内容')])),
      ),
    );

    final list = tester.widget<ListView>(find.byType(ListView));
    expect(list.padding, const EdgeInsets.fromLTRB(16, 12, 16, 24));
  });

  testWidgets('设置操作行支持说明、尾部图标和点击', (tester) async {
    var tapped = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SettingsActionRow(
            icon: Icons.tune_rounded,
            title: '体验偏好',
            subtitle: '显示与声音',
            onTap: () => tapped = true,
          ),
        ),
      ),
    );

    await tester.tap(find.text('体验偏好'));

    expect(tapped, isTrue);
    expect(find.byIcon(Icons.chevron_right_rounded), findsOneWidget);
  });

  testWidgets('窄屏设置信息行将长值置于标题下方', (tester) async {
    tester.view.physicalSize = const Size(320, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    const value = 'https://gateway.example.com:8787/very/long/path';
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SettingsInfoRow(
            icon: Icons.cloud_outlined,
            title: '网关',
            value: value,
          ),
        ),
      ),
    );

    final valueText = tester.widget<Text>(find.text(value));
    expect(valueText.textAlign, TextAlign.start);
    expect(valueText.maxLines, isNull);
    expect(
      tester.getTopLeft(find.text(value)).dy,
      greaterThan(tester.getBottomLeft(find.text('网关')).dy),
    );
    expect(tester.getSize(find.text(value)).width, greaterThan(170));
    expect(tester.takeException(), isNull);
  });

  testWidgets('设置开关行透传切换值', (tester) async {
    bool? changed;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SettingsSwitchRow(
            icon: Icons.notifications_outlined,
            title: '提示音',
            subtitle: '任务状态变化时播放提示音',
            value: false,
            onChanged: (value) => changed = value,
          ),
        ),
      ),
    );

    await tester.tap(find.byType(Switch));
    expect(changed, isTrue);
  });

  testWidgets('错误状态提供重试入口', (tester) async {
    var retried = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SettingsErrorState(
            title: '无法读取信息',
            onRetry: () => retried = true,
          ),
        ),
      ),
    );

    await tester.tap(find.text('重新加载'));
    expect(retried, isTrue);
  });
}
