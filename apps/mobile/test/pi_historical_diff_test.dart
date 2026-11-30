import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/pi_historical_diff.dart';
import 'package:remote_vibecoding_mobile/widgets/code_document_view.dart';
import 'support/code_reader_test_support.dart';

void main() {
  testWidgets('历史补丁单页替换、失败重试及不完整文本不启用差异行号', (tester) async {
    final offsets = <int>[];
    var fail = true;
    await tester.pumpWidget(MaterialApp(home: PiHistoricalDiffPage(contentRef: 'ref', path: 'x', load: (ref, offset) async {
      offsets.add(offset);
      if (offset == 0 && fail) { fail = false; throw Exception('offline'); }
      return {'contentRef': ref, 'text': offset == 0 ? '+first\n' : '+last\n',
        'startByte': offset, 'endByte': offset + 7, 'nextOffset': offset == 0 ? 7 : null,
        'omittedBytes': offset == 0 ? 0 : 10};
    })));
    await tester.pumpAndSettle();
    expect(find.text('加载失败，请重试'), findsOneWidget);
    await tester.tap(find.text('重试'));
    await tester.pump(); await settleCodeReader(tester);
    expect(tester.widget<CodeDocumentView>(find.byType(CodeDocumentView)).isDiff, isFalse);
    await tester.tap(find.text('下一页'));
    await tester.pump(); await settleCodeReader(tester);
    expect(find.text('部分历史补丁已回收'), findsOneWidget);
    expect(tester.widget<CodeDocumentView>(find.byType(CodeDocumentView)).content, '+last\n');
    expect(offsets, [0, 0, 7]);
    await tester.tap(find.text('上一页'));
    await tester.pump(); await settleCodeReader(tester);
    expect(tester.widget<CodeDocumentView>(find.byType(CodeDocumentView)).content, '+first\n');
  });
}
