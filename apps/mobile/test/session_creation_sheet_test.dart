import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_creation_sheet.dart';

void main() {
  testWidgets('展开动画结束才自动聚焦，开场不弹键盘', (tester) async {
    final harness = await _open(tester);
    await tester.pump(const Duration(milliseconds: 100));
    expect(harness.focus.hasFocus, isFalse);
    expect(tester.testTextInput.isVisible, isFalse);
    await tester.pumpAndSettle();
    expect(harness.focus.hasFocus, isTrue);
    expect(tester.testTextInput.isVisible, isTrue);
  });

  testWidgets('快速关闭不产生迟到的自动焦点', (tester) async {
    final harness = await _open(tester);
    await tester.pump(const Duration(milliseconds: 16));
    harness.navigator.currentState!.pop();
    await tester.pumpAndSettle();
    expect(harness.focus.hasFocus, isFalse);
    expect(tester.testTextInput.isVisible, isFalse);
    expect(tester.takeException(), isNull);
  });

  testWidgets('入场期间另开弹层不抢焦点，返回后才聚焦', (tester) async {
    final harness = await _open(tester);
    await tester.pump(const Duration(milliseconds: 50));
    unawaited(
      showModalBottomSheet<void>(
        context: harness.navigator.currentContext!,
        builder: (_) => const SizedBox(height: 100, child: Text('其他设置')),
      ),
    );
    await tester.pumpAndSettle();
    expect(harness.focus.hasFocus, isFalse);
    expect(tester.testTextInput.isVisible, isFalse);
    harness.navigator.currentState!.pop();
    await tester.pumpAndSettle();
    expect(harness.focus.hasFocus, isTrue);
  });

  testWidgets('表单通知仅重建弹窗，收起键盘后不反复自动聚焦', (tester) async {
    var backgroundBuilds = 0;
    var composerBuilds = 0;
    final harness = await _open(
      tester,
      onBackgroundBuild: () => backgroundBuilds++,
      onComposerBuild: () => composerBuilds++,
    );
    await tester.pumpAndSettle();
    final previousBackground = backgroundBuilds;
    final previousComposer = composerBuilds;
    harness.focus.unfocus();
    harness.revision.value += 1;
    await tester.pumpAndSettle();
    expect(backgroundBuilds, previousBackground);
    expect(composerBuilds, greaterThan(previousComposer));
    expect(harness.focus.hasFocus, isFalse);
  });

  testWidgets('减少动画时仍自动聚焦，键盘布局不叠加AnimatedPadding', (tester) async {
    final harness = await _open(tester, reducedMotion: true);
    await tester.pumpAndSettle();
    expect(harness.focus.hasFocus, isTrue);
    expect(
      find.descendant(
        of: find.byType(SessionCreationSheet),
        matching: find.byType(AnimatedPadding),
      ),
      findsNothing,
    );
  });

  for (final size in [const Size(320, 640), const Size(720, 360)]) {
    testWidgets('${size.width}宽大字号与键盘可滚动且不溢出', (tester) async {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetViewInsets);
      await _open(tester, largeText: true);
      await tester.pumpAndSettle();
      tester.view.viewInsets = FakeViewPadding(bottom: size.height * 0.4);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      final scroll = find.descendant(
        of: find.byType(SessionCreationSheet),
        matching: find.byType(SingleChildScrollView),
      );
      expect(scroll, findsOneWidget);
      final rect = tester.getRect(scroll);
      expect(rect.bottom, lessThanOrEqualTo(size.height * 0.6 + 1));
      await tester.drag(scroll, const Offset(0, -180));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    });
  }
}

class _Harness {
  final focus = FocusNode();
  final revision = ValueNotifier(0);
  final navigator = GlobalKey<NavigatorState>();
}

Future<_Harness> _open(
  WidgetTester tester, {
  bool reducedMotion = false,
  bool largeText = false,
  VoidCallback? onBackgroundBuild,
  VoidCallback? onComposerBuild,
}) async {
  final harness = _Harness();
  addTearDown(() async {
    await tester.pumpWidget(const SizedBox());
    await tester.pumpAndSettle();
    harness.focus.dispose();
    harness.revision.dispose();
  });
  await tester.pumpWidget(
    MaterialApp(
      navigatorKey: harness.navigator,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          disableAnimations: reducedMotion,
          textScaler: TextScaler.linear(largeText ? 2 : 1),
        ),
        child: child!,
      ),
      home: Builder(
        builder: (context) {
          onBackgroundBuild?.call();
          return Scaffold(
            body: Center(
              child: TextButton(
                child: const Text('新会话'),
                onPressed: () => unawaited(
                  showAppModalBottomSheet<void>(
                    context: context,
                    isScrollControlled: true,
                    fullWidth: true,
                    showDragHandle: true,
                    sheetAnimationStyle: reducedMotion
                        ? AnimationStyle.noAnimation
                        : null,
                    builder: (_) => SessionCreationSheet(
                      focusNode: harness.focus,
                      revision: harness.revision,
                      builder: (_) {
                        onComposerBuild?.call();
                        return Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Text('新建会话'),
                            TextField(focusNode: harness.focus),
                            for (var i = 0; i < 16; i++) Text('表单选项 $i'),
                          ],
                        );
                      },
                    ),
                  ),
                ),
              ),
            ),
          );
        },
      ),
    ),
  );
  await tester.tap(find.text('新会话'));
  await tester.pump();
  return harness;
}
