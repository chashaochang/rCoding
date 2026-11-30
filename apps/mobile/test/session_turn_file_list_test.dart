import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_turn_file_list.dart';

void main() {
  testWidgets('默认显示 5 个文件并支持展开和收起', (tester) async {
    var expanded = false;
    late StateSetter setHostState;

    await tester.pumpWidget(
      _host(
        StatefulBuilder(
          builder: (context, setState) {
            setHostState = setState;
            return SessionTurnFileList(
              turnId: 'turn-1',
              totalCount: 8,
              summary: _summary(8),
              expanded: expanded,
              onToggle: () => setHostState(() => expanded = !expanded),
              onOpenFile: (_) {},
              onReviewAll: () {},
            );
          },
        ),
      ),
    );

    expect(find.byKey(const ValueKey('turn-file-row-0')), findsOneWidget);
    expect(find.byKey(const ValueKey('turn-file-row-4')), findsOneWidget);
    expect(find.byKey(const ValueKey('turn-file-row-5')), findsNothing);
    expect(find.text('展开其余 3 个文件'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('turn-file-toggle')));
    await tester.pump();

    expect(find.byKey(const ValueKey('turn-file-row-7')), findsOneWidget);
    expect(find.text('收起文件清单'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('turn-file-toggle')));
    await tester.pump();
    expect(find.byKey(const ValueKey('turn-file-row-5')), findsNothing);
  });

  testWidgets('最多展示 32 个并提示未下发文件', (tester) async {
    var reviewAllTapped = false;

    await tester.pumpWidget(
      _host(
        SessionTurnFileList(
          turnId: 'turn-1',
          totalCount: 35,
          summary: _summary(40, totalCount: 35),
          expanded: true,
          onToggle: () {},
          onOpenFile: (_) {},
          onReviewAll: () => reviewAllTapped = true,
        ),
      ),
    );

    expect(find.byKey(const ValueKey('turn-file-row-31')), findsOneWidget);
    expect(find.byKey(const ValueKey('turn-file-row-32')), findsNothing);
    expect(find.text('另有 3 个文件'), findsOneWidget);

    await tester.ensureVisible(
      find.byKey(const ValueKey('turn-file-review-all')),
    );
    await tester.tap(find.byKey(const ValueKey('turn-file-review-all')));
    expect(reviewAllTapped, isTrue);
  });

  testWidgets('窄屏不溢出且点击文件返回正确模型', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 800);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    SessionChangedFileModel? openedFile;

    await tester.pumpWidget(
      _host(
        SessionTurnFileList(
          turnId: 'turn-1',
          totalCount: 1,
          summary: _summary(1, longPath: true),
          expanded: false,
          onToggle: () {},
          onOpenFile: (file) => openedFile = file,
          onReviewAll: () {},
        ),
      ),
    );

    expect(tester.takeException(), isNull);
    await tester.tap(find.byKey(const ValueKey('turn-file-row-0')));
    expect(openedFile?.path, contains('very_long_feature_directory'));
  });

  testWidgets('只有数量时显示轻量查看入口', (tester) async {
    var reviewAllTapped = false;

    await tester.pumpWidget(
      _host(
        SessionTurnFileList(
          turnId: 'turn-1',
          totalCount: 4,
          summary: null,
          expanded: false,
          onToggle: () {},
          onOpenFile: (_) {},
          onReviewAll: () => reviewAllTapped = true,
        ),
      ),
    );

    expect(find.text('本轮改动 · 4'), findsOneWidget);
    expect(find.byKey(const ValueKey('turn-file-row-0')), findsNothing);
    await tester.tap(find.byKey(const ValueKey('turn-file-review-all')));
    expect(reviewAllTapped, isTrue);
  });
}

Widget _host(Widget child) {
  return MaterialApp(
    theme: ThemeData(
      colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF6D5CE7)),
      useMaterial3: true,
    ),
    home: Scaffold(
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: child,
      ),
    ),
  );
}

SessionTurnFileChangesModel _summary(
  int fileCount, {
  int? totalCount,
  bool longPath = false,
}) {
  return SessionTurnFileChangesModel(
    files: [
      for (var index = 0; index < fileCount; index++)
        SessionChangedFileModel(
          path: longPath
              ? 'apps/mobile/lib/very_long_feature_directory/with_nested_sections/file_$index.dart'
              : 'apps/mobile/lib/file_$index.dart',
          status: switch (index % 4) {
            0 => 'modified',
            1 => 'added',
            2 => 'deleted',
            _ => 'renamed',
          },
          insertions: index + 1,
          deletions: index,
          hasLargeDiff: false,
          summary: '',
          updatedAt: null,
        ),
    ],
    totalCount: totalCount ?? fileCount,
    truncated: (totalCount ?? fileCount) > fileCount,
  );
}
