import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'support/settings_review.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/turn_file_undo.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_turn_undo_dialog.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_turn_file_list.dart';

const ready = TurnFileUndoPreview(
  state: 'ready',
  action: 'undo',
  token: 'preview',
  files: [TurnFileUndoFile(path: 'lib/main.dart')],
);
const undone = TurnFileUndoPreview(
  state: 'undone',
  action: 'redo',
  token: 'next-preview',
  files: [TurnFileUndoFile(path: 'lib/main.dart')],
);
final captureKey = GlobalKey();

Future<void> mount(
  WidgetTester tester, {
  Future<TurnFileUndoPreview> Function()? load,
  Future<TurnFileUndoPreview> Function(TurnFileUndoRequest)? execute,
  double scale = 1,
  bool dark = false,
}) async {
  await tester.pumpWidget(
    RepaintBoundary(
      key: captureKey,
      child: MaterialApp(
        theme: dark
            ? AppThemeFactory.developerDark()
            : AppThemeFactory.professionalLight(),
        home: Builder(
          builder: (context) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(scale)),
            child: Scaffold(
              body: SessionTurnUndoDialog(
                load: load ?? () async => ready,
                execute: execute ?? (_) async => undone,
              ),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(loadSettingsReviewFonts);
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.system));

  testWidgets('点击确认才写入，执行中按钮禁用，成功后提供恢复', (tester) async {
    final requests = <TurnFileUndoRequest>[];
    final pending = Completer<TurnFileUndoPreview>();
    await mount(
      tester,
      execute: (request) {
        requests.add(request);
        return pending.future;
      },
    );
    expect(requests, isEmpty);
    await tester.tap(find.text('撤销本轮修改'));
    await tester.pump();
    expect(requests, hasLength(1));
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    expect(
      tester
          .widget<TextButton>(find.widgetWithText(TextButton, '关闭'))
          .onPressed,
      isNull,
    );
    pending.complete(undone);
    await tester.pumpAndSettle();
    expect(find.text('已撤销本轮文件修改。'), findsOneWidget);
    expect(find.text('恢复修改'), findsOneWidget);
  });

  testWidgets('结果丢失时先查回执，已完成不会重复写入', (tester) async {
    String? id;
    var reads = 0, writes = 0;
    await mount(
      tester,
      load: () async {
        reads++;
        return id == null
            ? ready
            : TurnFileUndoPreview(
                state: 'undone',
                action: 'redo',
                token: 'new',
                completedRequestIds: [id!],
                files: ready.files,
              );
      },
      execute: (request) async {
        writes++;
        id = request.requestId;
        throw TimeoutException('lost response');
      },
    );
    await tester.tap(find.text('撤销本轮修改'));
    await tester.pumpAndSettle();
    expect(reads, 2);
    expect(writes, 1);
    expect(find.text('已撤销本轮文件修改。'), findsOneWidget);
    expect(find.text('重试操作'), findsNothing);
  });

  testWidgets('查询结果仍不明时用户重试复用原请求标识和凭证', (tester) async {
    final requests = <TurnFileUndoRequest>[];
    await mount(
      tester,
      execute: (request) async {
        requests.add(request);
        if (requests.length == 1) throw TimeoutException('connection lost');
        return undone;
      },
    );
    await tester.tap(find.text('撤销本轮修改'));
    await tester.pumpAndSettle();
    expect(find.text('重试操作'), findsOneWidget);
    await tester.tap(find.text('重试操作'));
    await tester.pumpAndSettle();
    expect(requests, hasLength(2));
    expect(requests.first.toJson(), requests.last.toJson());
  });

  testWidgets('冲突禁止执行，恢复中断使用单独动作，旧 Gateway 可重试读取', (tester) async {
    await mount(
      tester,
      load: () async => const TurnFileUndoPreview(
        state: 'ready',
        reason: 'conflict',
        message: '文件已有后续修改或与记录不匹配，请先处理冲突。',
        files: [TurnFileUndoFile(path: 'lib/a.dart', conflict: true)],
      ),
    );
    expect(find.byType(FilledButton), findsNothing);
    expect(find.byIcon(Icons.warning_amber_rounded), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    String? action;
    await mount(
      tester,
      load: () async => const TurnFileUndoPreview(
        state: 'applying',
        action: 'recover',
        token: 'recovery',
      ),
      execute: (request) async {
        action = request.action;
        return ready;
      },
    );
    await tester.tap(find.text('恢复操作前状态'));
    await tester.pumpAndSettle();
    expect(action, 'recover');
    await tester.pumpWidget(const SizedBox());
    await mount(
      tester,
      load: () async => throw const GatewayApiException(
        statusCode: 404,
        code: 'undo_gateway_upgrade_required',
        message: '当前网关暂不支持按轮撤销，请升级网关后重试。',
      ),
    );
    expect(find.text('当前网关暂不支持按轮撤销，请升级网关后重试。'), findsOneWidget);
    expect(find.byType(FilledButton), findsNothing);
  });

  testWidgets('关闭确认不写入，轮次按钮点击不触发文件展开和跳动', (tester) async {
    var writes = 0, opens = 0, toggles = 0;
    final scroll = ScrollController(initialScrollOffset: 200);
    addTearDown(scroll.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: ListView(
              controller: scroll,
              children: [
                const SizedBox(height: 240),
                SessionTurnFileList(
                  turnId: 't1',
                  totalCount: 1,
                  summary: null,
                  expanded: false,
                  onToggle: () => toggles++,
                  onOpenFile: (_) => opens++,
                  onReviewAll: () {},
                  onUndo: () => showSessionTurnUndoDialog(
                    context,
                    load: () async => ready,
                    execute: (_) async {
                      writes++;
                      return undone;
                    },
                  ),
                ),
                const SizedBox(height: 1200),
              ],
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final offset = scroll.offset;
    expect(
      tester.getSize(find.byKey(const ValueKey('turn-file-undo'))).height,
      greaterThanOrEqualTo(48),
    );
    await tester.tap(find.byKey(const ValueKey('turn-file-undo')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('关闭'));
    await tester.pumpAndSettle();
    expect(writes, 0);
    expect(opens, 0);
    expect(toggles, 0);
    expect(scroll.offset, offset);
  });

  testWidgets('128 个文件按需展开且大字号下确认按钮始终可见', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 640);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final files = List.generate(
      128,
      (i) => TurnFileUndoFile(path: 'lib/features/long_directory/file_$i.dart'),
    );
    await mount(
      tester,
      scale: 2,
      load: () async => TurnFileUndoPreview(
        state: 'ready',
        action: 'undo',
        token: 'preview',
        files: files,
      ),
    );
    expect(find.text(files.last.path), findsNothing);
    await tester.ensureVisible(find.text('查看全部文件'));
    await tester.tap(find.text('查看全部文件'));
    await tester.pumpAndSettle();
    expect(find.text(files.last.path), findsOneWidget);
    final button = tester.getRect(find.widgetWithText(FilledButton, '撤销本轮修改'));
    expect(button.bottom, lessThanOrEqualTo(640));
    expect(tester.takeException(), isNull);
  });

  testWidgets('英文窄屏双倍字号下恢复操作可见且无溢出', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 844);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await mount(tester, scale: 2, load: () async => undone);
    expect(find.text('Restore changes'), findsOneWidget);
    expect(
      tester
          .getRect(find.widgetWithText(FilledButton, 'Restore changes'))
          .bottom,
      lessThanOrEqualTo(844),
    );
    expect(tester.takeException(), isNull);
  });

  for (final option in [
    (320.0, 1.0, false),
    (320.0, 2.0, true),
    (390.0, 1.0, true),
    (390.0, 2.0, false),
  ]) {
    testWidgets('自适应布局 ${option.$1} 宽 ${option.$2} 倍字号 dark=${option.$3}', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = Size(option.$1, 844);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      await mount(tester, scale: option.$2, dark: option.$3);
      expect(tester.takeException(), isNull);
      final rect = tester.getRect(
        find
            .descendant(
              of: find.byType(Dialog),
              matching: find.byWidgetPredicate(
                (widget) =>
                    widget is Material && widget.type == MaterialType.card,
              ),
            )
            .first,
      );
      expect(rect.width, lessThanOrEqualTo(option.$1));
      if (option.$2 == 1) expect(rect.height, lessThan(430));
      const directory = String.fromEnvironment('UNDO_SCREENSHOT_DIR');
      if (directory.isNotEmpty) {
        final boundary =
            captureKey.currentContext!.findRenderObject()!
                as RenderRepaintBoundary;
        await tester.runAsync(() async {
          final image = await boundary.toImage();
          final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
          await Directory(directory).create(recursive: true);
          await File(
            '$directory/undo-${option.$1.toInt()}-${option.$2.toInt()}-${option.$3}.png',
          ).writeAsBytes(bytes!.buffer.asUint8List());
          image.dispose();
        });
      }
    });
  }
}
