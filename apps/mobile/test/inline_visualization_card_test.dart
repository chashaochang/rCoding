import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/assistant_content_block.dart';
import 'package:remote_vibecoding_mobile/screens/inline_visualization_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/inline_visualization_card.dart';

void main() {
  const block = AssistantInlineVisualizationBlockModel(
    file: 'reports/theme.html',
    displayName: 'theme.html',
  );

  testWidgets('可视化卡片构建时不加载，点击后才触发打开', (tester) async {
    var openCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: InlineVisualizationCard(
            block: block,
            onOpen: () async => openCount += 1,
          ),
        ),
      ),
    );

    expect(openCount, 0);
    expect(find.text('theme.html'), findsOneWidget);
    await tester.tap(
      find.byKey(
        const ValueKey('open-inline-visualization-reports/theme.html'),
      ),
    );
    await tester.pump();
    expect(openCount, 1);
  });

  test('可视化导航只允许当前内联文档', () {
    expect(InlineVisualizationNavigationPolicy.allows('about:blank'), isTrue);
    expect(
      InlineVisualizationNavigationPolicy.allows('about:blank#section'),
      isTrue,
    );
    expect(
      InlineVisualizationNavigationPolicy.allows('data:text/html,ok'),
      isTrue,
    );
    expect(
      InlineVisualizationNavigationPolicy.allows('https://example.com'),
      isFalse,
    );
    expect(
      InlineVisualizationNavigationPolicy.allows('file:///tmp/report.html'),
      isFalse,
    );
    expect(
      InlineVisualizationNavigationPolicy.allows('javascript:alert(1)'),
      isFalse,
    );
  });
}
