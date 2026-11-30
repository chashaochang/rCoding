import 'package:remote_vibecoding_mobile/widgets/pi_historical_diff.dart';
import 'support/code_reader_test_support.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_pi_events.dart';
import 'package:remote_vibecoding_mobile/widgets/system_event_card.dart';
import 'package:remote_vibecoding_mobile/widgets/code_document_view.dart';

void main() {
  test('Pi write 显示新建、原样和无法比较，不冒充补丁', () {
    for (final kind in ['created', 'unchanged', 'unavailable']) {
      final message = piEventMessage('pi-agent/toolSnapshot', {
        'turnId': 't', 'itemId': kind, 'toolName': 'write', 'status': 'completed',
        'fileChangeKind': kind, 'diffUnavailable': kind == 'unavailable',
      }, '')!;
      final text = message.details!.map((d) => d.body).join('\n');
      expect(text, contains(kind == 'created' ? '新建文件' : kind == 'unchanged' ? '文件内容未变化' : '文件已写入，无法提供可靠差异'));
      expect(message.details!.any((d) => d.isDiff), isFalse);
    }
  });
  testWidgets('Pi 编辑卡默认折叠，展开后创建差异阅读器并显示截断提示', (tester) async {
    final message = piEventMessage('pi-agent/toolSnapshot', {
      'turnId': 't', 'itemId': 'e', 'toolName': 'edit', 'path': 'a.txt',
      'status': 'completed', 'fileChanged': true, 'diffFormat': 'unified',
      'diff': '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new',
      'diffTruncated': true,
      'diffContent': {'contentRef': 'historical'},
    }, '2026-10-27T00:00:00Z')!;
    expect(message.details!.where((d) => d.isDiff).single.filePath, 'a.txt');
    var reads = 0;
    await tester.pumpWidget(MaterialApp(home: HistoricalDiffScope(load: (ref, offset) async {
      reads++;
      return {'contentRef': ref, 'text': '+saved\n', 'startByte': 0, 'endByte': 7, 'omittedBytes': 0};
    }, child: Scaffold(body: SingleChildScrollView(child: SystemEventCard(message: message))))));
    expect(find.byType(CodeDocumentView), findsNothing);
    await tester.tap(find.textContaining('a.txt').first);
    await tester.pump();
    await settleCodeReader(tester);
    expect(find.byType(CodeDocumentView), findsOneWidget);
    expect(find.text('差异预览已截断'), findsOneWidget);
    expect(reads, 0);
    await tester.ensureVisible(find.text('查看历史补丁'));
    await tester.tap(find.text('查看历史补丁'));
    await tester.pump(); await settleCodeReader(tester);
    expect(reads, 1);
    expect(find.byType(PiHistoricalDiffPage), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
