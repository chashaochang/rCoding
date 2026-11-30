import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_bubble.dart';
import 'package:remote_vibecoding_mobile/widgets/markdown_message_content.dart';

import 'support/settings_review.dart';

const comparison = '''
下表对比三种常见的群聊检索需求。

| 你希望机器人做到的事 | 我的判断 |
| --- | --- |
| **记住群友**：“小林以前玩什么，后来又换了什么？” | **把同一个人的发言按时间连起来。** 先找到相关消息，再核对发言人和日期。完整记录见 `app/services/ai_memory.py:186`。 |
| **懂群梗**：“为什么大家叫他校长？” | **先找这个称呼第一次出现的对话。** 如果大家只用过这个称呼，就不应该编一个起源。 |
| **找历史原话**：“上周谁发了那个教程？” | **返回原始消息。** 给出发言人、日期和链接，便于回到群聊核对。 |
''';

Future<void> showBubble(
  WidgetTester tester,
  String text, {
  required double width,
  double scale = 1,
  GlobalKey? preview,
}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = Size(width, 900);
  await tester.pumpWidget(
    MaterialApp(
      theme: AppThemeFactory.developerDark(),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(scale)),
        child: child!,
      ),
      home: Scaffold(
        body: SingleChildScrollView(
          child: RepaintBoundary(
            key: preview,
            child: ColoredBox(
              color: AppThemeFactory.developerDark().scaffoldBackgroundColor,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: ChatMessageBubble(
                  message: ChatMessageModel(
                    id: 'comparison',
                    timestamp: '',
                    type: 'assistant',
                    text: text,
                    isComplete: true,
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pump();
}

void main() {
  setUpAll(() async {
    await loadSettingsReviewFonts();
    await (FontLoader('monospace')..addFont(
          rootBundle.load(
            'assets/fonts/jetbrains-mono/JetBrainsMono-Regular.ttf',
          ),
        ))
        .load();
  });
  tearDown(() {
    final view =
        TestWidgetsFlutterBinding.instance.platformDispatcher.views.first;
    view.resetPhysicalSize();
    view.resetDevicePixelRatio();
  });

  testWidgets('两列对照表与助手正文左右对齐，长说明列得到更多空间', (tester) async {
    final key = GlobalKey();
    for (final width in [500.0, 390.0, 320.0, 760.0]) {
      await showBubble(tester, comparison, width: width, preview: key);
      if (width == 500) await captureSettingsReview(tester, key, 'comparison');
      final table = tester.getRect(find.byType(Table));
      final body = tester.getRect(find.byType(MarkdownMessageContent));
      expect(table.left, closeTo(body.left, 0.01));
      expect(table.right, closeTo(body.right, 0.01), reason: '屏宽 $width');
      final cells = tester
          .widget<Table>(find.byType(Table))
          .children
          .first
          .children;
      expect(
        tester.getSize(find.byWidget(cells[1])).width,
        greaterThan(tester.getSize(find.byWidget(cells[0])).width),
      );
      expect(find.textContaining('回到群聊核对'), findsOneWidget);
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('同一条消息逐表布局，宽表可横滑到末列且不移动正文', (tester) async {
    const mixed = '''
| 单列 |
| --- |
| 摘要 |

| 甲 | 乙 | 丙 | 丁 | 戊 |
| --- | --- | --- | --- | --- |
| 一 | 二 | 三 | 四 | 最后一项 |
''';
    await showBubble(tester, mixed, width: 390, scale: 1.4);
    final body = tester.getRect(find.byType(MarkdownMessageContent));
    final tables = find.byType(Table);
    expect(tester.getRect(tables.first).width, closeTo(body.width, .01));
    final horizontal = find.byWidgetPredicate(
      (w) =>
          w is Scrollable &&
          axisDirectionToAxis(w.axisDirection) == Axis.horizontal,
    );
    final scroll = tester.state<ScrollableState>(
      find.ancestor(of: tables.last, matching: horizontal).first,
    );
    expect(scroll.position.maxScrollExtent, greaterThan(0));
    await tester.dragFrom(
      tester.getRect(horizontal.last).center,
      const Offset(-1500, 0),
    );
    await tester.pumpAndSettle();
    expect(scroll.position.extentAfter, closeTo(0, .01));
    expect(
      tester.getRect(find.text('最后一项')).center.dx,
      inInclusiveRange(body.left, body.right),
    );
    expect(tester.getRect(tables.first).left, body.left);
    expect(tester.takeException(), isNull);
  });

  testWidgets('引用内的表格按引用宽度排版并保留行内链接', (tester) async {
    await showBubble(tester, '''
> | 名称 | 说明 |
> | --- | --- |
> | 文件 | [`readme.md`](/workspace/readme.md) |

| 对照 |
| --- |
| 全宽 |
''', width: 390);
    final tables = find.byType(Table);
    final quoted = tester.getRect(tables.first);
    final regular = tester.getRect(tables.last);
    expect(quoted.left, greaterThan(regular.left));
    expect(quoted.right, lessThan(regular.right));
    expect(find.text('readme.md'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('长表追加行保留列宽和最后一行，不按整表重新测字', (tester) async {
    const head = '| 说明 | 状态 | 编号 | 日期 |\n| --- | --- | --- | --- |\n';
    final rows = List.generate(
      120,
      (i) => '| 需要保留的说明文字 | ${i == 119 ? '追加后很长的状态' * 9 : '完成'} | $i | 今天 |',
    );
    List<double> cellWidths() => tester
        .widget<Table>(find.byType(Table))
        .children
        .first
        .children
        .map((w) => tester.getSize(find.byWidget(w)).width)
        .toList();
    await showBubble(tester, head + rows.take(5).join('\n'), width: 760);
    final initial = cellWidths();
    expect(initial[0], greaterThan(initial[1]));
    await showBubble(tester, head + rows.join('\n'), width: 760);
    expect(cellWidths(), initial);
    expect(tester.widget<Table>(find.byType(Table)).children.length, 121);
    expect(find.text('119'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
