import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';

void main() {
  testWidgets('弹窗拖拽条上方 10dp、下方保留 14dp 内容安全距离', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: AppBottomSheetChrome(
          child: const SizedBox(
            key: ValueKey('sheet-content'),
            height: 80,
            width: double.infinity,
          ),
        ),
      ),
    );

    final handle = tester.getRect(
      find.byKey(const ValueKey('app-bottom-sheet-handle')),
    );
    final content = tester.getRect(find.byKey(const ValueKey('sheet-content')));
    expect(handle.top, 10);
    expect(handle.height, 4);
    expect(content.top - handle.bottom, 14);
  });

  testWidgets('统一弹窗入口关闭 Material 默认拖拽条', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showAppModalBottomSheet<void>(
                context: context,
                builder: (_) => const SizedBox(height: 80),
              ),
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    final sheet = tester.getRect(
      find.byKey(const ValueKey('app-modal-sheet-surface')),
    );
    final handleFinder = find.byKey(const ValueKey('app-bottom-sheet-handle'));
    final handle = tester.getRect(handleFinder);
    expect(handleFinder, findsOneWidget);
    expect(handle.top - sheet.top, 10);
    expect(handle.height, 4);
  });

  for (final width in [390.0, 900.0]) {
    testWidgets('默认底部弹窗在${width.toInt()}宽度左右贴边且短内容不收窄', (tester) async {
      tester.view.physicalSize = Size(width, 1000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showAppModalBottomSheet<void>(
                  context: context,
                  builder: (_) => const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 16),
                    child: SizedBox(
                      key: ValueKey('default-sheet-content'),
                      height: 80,
                      width: 40,
                    ),
                  ),
                ),
                child: const Text('打开'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('打开'));
      await tester.pumpAndSettle();
      final surface = tester.getRect(
        find.byKey(const ValueKey('app-modal-sheet-surface')),
      );
      final content = tester.getRect(
        find.byKey(const ValueKey('default-sheet-content')),
      );
      expect(surface.left, 0);
      expect(surface.right, width);
      expect(content.left, 16);
      expect(content.right, width - 16);
      expect(tester.takeException(), isNull);
    });
  }

  for (final fullWidth in [false, true]) {
    for (final keyboard in [false, true]) {
      testWidgets(
        '${fullWidth ? '全宽' : '悬浮'}弹层消耗一次${keyboard ? '键盘' : '底部安全区'}并保留边距',
        (tester) async {
          tester.view.physicalSize = const Size(390, 800);
          tester.view.devicePixelRatio = 1;
          tester.view.padding = const FakeViewPadding(top: 24, bottom: 16);
          tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 16);
          tester.view.viewInsets = FakeViewPadding(bottom: keyboard ? 300 : 0);
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          addTearDown(tester.view.resetPadding);
          addTearDown(tester.view.resetViewPadding);
          addTearDown(tester.view.resetViewInsets);
          late MediaQueryData contentMedia;
          await tester.pumpWidget(
            MaterialApp(
              home: Scaffold(
                body: Builder(
                  builder: (context) => TextButton(
                    onPressed: () => showAppModalBottomSheet<void>(
                      context: context,
                      isScrollControlled: true,
                      fullWidth: fullWidth,
                      builder: (context) {
                        contentMedia = MediaQuery.of(context);
                        return SafeArea(
                          child: Padding(
                            padding: EdgeInsets.only(
                              bottom: contentMedia.viewInsets.bottom,
                            ),
                            child: const SizedBox(
                              height: 80,
                              width: double.infinity,
                            ),
                          ),
                        );
                      },
                    ),
                    child: const Text('打开'),
                  ),
                ),
              ),
            ),
          );
          await tester.tap(find.text('打开'));
          await tester.pumpAndSettle();
          final rect = tester.getRect(
            find.byKey(const ValueKey('app-modal-sheet-surface')),
          );
          expect(rect.left, fullWidth ? 0 : 12);
          expect(rect.right, fullWidth ? 390 : 378);
          expect(rect.bottom, keyboard ? 488 : 772);
          expect(rect.height, 108);
          expect(contentMedia.padding.bottom, 0);
          expect(contentMedia.viewPadding.bottom, 0);
          expect(contentMedia.viewInsets.bottom, 0);
          expect(tester.takeException(), isNull);
        },
      );
    }
  }
}
