import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/code_document_view.dart';
import 'package:remote_vibecoding_mobile/widgets/code_page_content.dart';
import 'support/code_reader_test_support.dart';

void main() {
  tearDown(AppToast.dismiss);

  Future<void> mount(WidgetTester tester, String source) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: CodeDocumentView(content: source, path: 'main.dart'),
        ),
      ),
    );
    await settleCodeReader(tester);
  }

  testWidgets('分页覆盖全文，复制全文不受当前页影响', (tester) async {
    final source = List.generate(450, (i) => 'final value$i = $i;\n').join();
    String? clipboard;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          clipboard = (call.arguments as Map)['text'] as String;
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    await mount(tester, source);
    expect(
      tester
          .widget<CodePageContent>(find.byType(CodePageContent))
          .document
          .tokens,
      isNotEmpty,
    );
    expect(
      tester
          .widget<Text>(find.byKey(const ValueKey('code-page-text')))
          .textSpan!
          .toPlainText(),
      contains('value199'),
    );
    expect(
      tester
          .widget<Text>(find.byKey(const ValueKey('code-page-text')))
          .textSpan!
          .toPlainText(),
      isNot(contains('value200')),
    );
    await tester.tap(find.byTooltip('下一页'));
    await tester.pumpAndSettle();
    expect(
      tester
          .widget<Text>(find.byKey(const ValueKey('code-page-text')))
          .textSpan!
          .toPlainText(),
      startsWith('final value200'),
    );
    await tester.tap(find.byTooltip('复制全文'));
    await tester.pump();
    expect(clipboard, source);
    expect(tester.takeException(), isNull);
    AppToast.dismiss();
    await tester.pump();
  });

  testWidgets('原生选区复制保留代码且不混入行号', (tester) async {
    const source = 'void main() {\n  print("你好");\n}\n';
    String? clipboard;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          clipboard = (call.arguments as Map)['text'] as String;
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    await mount(tester, source);
    final state = tester.state<SelectableRegionState>(
      find.byType(SelectableRegion),
    );
    state.selectAll(SelectionChangedCause.toolbar);
    state.contextMenuButtonItems
        .firstWhere((item) => item.type == ContextMenuButtonType.copy)
        .onPressed!();
    await tester.pump();
    expect(clipboard, source);
  });

  for (final platform in [TargetPlatform.android, TargetPlatform.iOS]) {
    testWidgets('$platform点击和长按代码保持当前阅读位置', (tester) async {
      debugDefaultTargetPlatformOverride = platform;
      addTearDown(() => debugDefaultTargetPlatformOverride = null);
      final source = List.generate(180, (i) => 'final value$i = $i;\n').join();
      await mount(tester, source);
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(platform: platform),
          home: Scaffold(
            body: CodeDocumentView(content: source, path: 'main.dart'),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.drag(
        find.byKey(const ValueKey('code-vertical-scroll')),
        const Offset(0, -650),
      );
      await tester.pumpAndSettle();
      final scroll = tester
          .widget<SingleChildScrollView>(
            find.byKey(const ValueKey('code-vertical-scroll')),
          )
          .controller!;
      final before = scroll.offset;
      expect(before, greaterThan(0));
      await tester.tapAt(const Offset(170, 260));
      await tester.pumpAndSettle();
      expect(scroll.offset, closeTo(before, 1));
      await tester.longPressAt(const Offset(170, 260));
      await tester.pumpAndSettle();
      expect(scroll.offset, closeTo(before, 1));
      expect(tester.takeException(), isNull);
      debugDefaultTargetPlatformOverride = null;
    });
  }

  testWidgets('翻页与页码跳转后可继续阅读', (tester) async {
    await mount(tester, List.generate(410, (i) => 'line $i\n').join());
    await tester.tap(find.text('1 / 3'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '999');
    await tester.tap(find.text('跳转'));
    await tester.pumpAndSettle();
    expect(find.text('请输入有效页码'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '3');
    await tester.tap(find.text('跳转'));
    await tester.pumpAndSettle();
    expect(find.text('3 / 3'), findsOneWidget);
    expect(
      tester
          .widget<Text>(find.byKey(const ValueKey('code-page-text')))
          .textSpan!
          .toPlainText(),
      startsWith('line 400'),
    );
    expect(tester.takeException(), isNull);
  });
}
