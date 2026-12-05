import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_config_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_control_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_model_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_quick_selector.dart';

const _models = [
  RuntimeModelOptionModel(
    id: 'reasoning',
    label: '推理模型',
    source: 'codex',
    supportedReasoningEfforts: ['low', 'high'],
  ),
  RuntimeModelOptionModel(id: 'plain', label: '普通模型', source: 'codex'),
];
Finder _key(String key) => find.byKey(ValueKey(key));
Finder get _panel => _key('session-runtime-control-panel');
Future<void> _open(WidgetTester tester) async {
  await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
  await tester.pumpAndSettle();
}

Future<void> _mount(
  WidgetTester tester,
  Future<void> Function(SessionRuntimeConfigDraft) save, {
  String provider = 'provider-a',
  bool startWithModels = false,
  bool disableAnimations = false,
  bool accessibleNavigation = false,
  VoidCallback? onLoad,
}) => tester.pumpWidget(
  MaterialApp(
    builder: (context, child) => MediaQuery(
      data: MediaQuery.of(context).copyWith(
        disableAnimations: disableAnimations,
        accessibleNavigation: accessibleNavigation,
      ),
      child: child!,
    ),
    home: Scaffold(
      body: Align(
        alignment: Alignment.bottomRight,
        child: SessionRuntimeQuickSelector(
          providerConfigId: provider,
          modelLabel: '推理模型',
          selectedModel: 'reasoning',
          effectiveModel: 'reasoning',
          reasoningEffort: 'low',
          enabled: true,
          startWithModels: startWithModels,
          loadAvailableModels: () async {
            onLoad?.call();
            return _models;
          },
          onSelected: save,
        ),
      ),
    ),
  ),
);

void main() {
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('模型与强度共用表面，高度连续变化且底边不跳动', (tester) async {
    await _mount(tester, (_) async {});
    await _open(tester);
    final surface = _key('session-runtime-menu-background');
    final before = tester.getRect(surface);
    await tester.tap(_key('session-runtime-model-button'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 90));
    final middle = tester.getRect(surface);
    await tester.pumpAndSettle();
    final after = tester.getRect(surface);
    expect(surface, findsOneWidget);
    expect(middle.height, greaterThan(before.height));
    expect(middle.height, lessThan(after.height));
    expect(middle.bottom, closeTo(before.bottom, 1));
    expect(after.bottom, closeTo(before.bottom, 1));
    expect(_panel, findsNothing);
    await tester.tap(_key('session-runtime-model-menu-back'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 90));
    final returning = tester.getRect(surface);
    expect(returning.height, greaterThan(before.height));
    expect(returning.height, lessThan(after.height));
    await tester.pumpAndSettle();
    expect(tester.getRect(surface).height, closeTo(before.height, 1));
  });

  for (final accessible in [false, true]) {
    testWidgets('减少动效选定无推理模型直接关闭且无残留动画：辅助导航 $accessible', (tester) async {
      await _mount(
        tester,
        (_) async {},
        startWithModels: true,
        disableAnimations: !accessible,
        accessibleNavigation: accessible,
      );
      await _open(tester);
      expect(
        tester.widget<MenuAnchor>(find.byType(MenuAnchor)).animated,
        isFalse,
      );
      await tester.tap(find.text('普通模型'));
      await tester.pump(const Duration(milliseconds: 120));
      expect(find.byType(SessionRuntimeModelPanel), findsNothing);

      await tester.pumpAndSettle();
      expect(find.byType(SessionRuntimeModelPanel), findsNothing);
      expect(tester.binding.transientCallbackCount, 0);
    });
  }

  testWidgets('选择推理强度后保持展开可连续调整，点击外部关闭', (tester) async {
    final selections = <String?>[];
    await _mount(tester, (draft) async => selections.add(draft.reasoningEffort));

    await _open(tester);
    await tester.tap(_key('session-runtime-effort-stop-high'));
    await tester.pump(const Duration(milliseconds: 400));
    expect(_panel, findsOneWidget);
    expect(selections, ['high']);

    await tester.tap(_key('session-runtime-effort-stop-low'));
    await tester.pump(const Duration(milliseconds: 400));
    expect(_panel, findsOneWidget);
    expect(selections, ['high', 'low']);

    await tester.tapAt(const Offset(12, 12));
    await tester.pumpAndSettle();
    expect(_panel, findsNothing);
  });

  testWidgets('推理强度慢保存期间不阻塞连续调整，关闭重开后旧保存不影响新弹窗', (tester) async {
    final firstSave = Completer<void>();
    final secondSave = Completer<void>();
    var calls = 0;
    await _mount(tester, (_) {
      calls++;
      return calls == 1 ? firstSave.future : secondSave.future;
    });
    await _open(tester);
    await tester.tap(_key('session-runtime-effort-stop-high'));
    await tester.pump(const Duration(milliseconds: 700));
    expect(_panel, findsOneWidget);
    expect(
      tester
          .widget<SessionRuntimeControlPanel>(
            find.byType(SessionRuntimeControlPanel),
          )
          .enabled,
      isTrue,
    );
    await tester.tap(_key('session-runtime-effort-stop-low'));
    await tester.pump();
    expect(calls, 2);

    await tester.tapAt(const Offset(12, 12));
    await tester.pumpAndSettle();
    await _open(tester);
    firstSave.complete();
    secondSave.complete();
    await tester.pumpAndSettle();
    expect(_panel, findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('无推理模型立即显示勾选，短暂反馈后平滑关闭', (tester) async {
    SessionRuntimeConfigDraft? selection;
    await _mount(
      tester,
      (value) async => selection = value,
      startWithModels: true,
    );
    await _open(tester);
    await tester.tap(find.text('普通模型'));
    await tester.pump(const Duration(milliseconds: 119));
    expect(selection?.model, 'plain');
    expect(
      tester
          .widget<SessionRuntimeModelPanel>(
            find.byType(SessionRuntimeModelPanel),
          )
          .selectedModel,
      'plain',
    );
    await tester.pump(const Duration(milliseconds: 1));
    await tester.pumpAndSettle();
    expect(find.byType(SessionRuntimeModelPanel), findsNothing);
  });

  testWidgets('模型反馈期间返回强度面板取消旧关闭任务', (tester) async {
    await _mount(tester, (_) async {});
    await _open(tester);
    await tester.tap(_key('session-runtime-model-button'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('普通模型'));
    await tester.pump();
    tester
        .widget<SessionRuntimeModelPanel>(find.byType(SessionRuntimeModelPanel))
        .onBack();
    await tester.pump(const Duration(seconds: 1));
    expect(_panel, findsOneWidget);
    expect(
      tester
          .widget<SessionRuntimeControlPanel>(
            find.byType(SessionRuntimeControlPanel),
          )
          .enabled,
      isTrue,
    );
  });

  testWidgets('无推理模型旧保存失败不解除新选择的保存锁', (tester) async {
    late Completer<void> oldSave;
    final newSave = Completer<void>();
    final errors = <Object>[];
    var calls = 0;
    await _mount(
      tester,
      (_) => ++calls == 1 ? oldSave.future : newSave.future,
      startWithModels: true,
    );
    await _open(tester);
    runZonedGuarded(() {
      oldSave = Completer<void>();
      tester
          .widget<SessionRuntimeModelPanel>(
            find.byType(SessionRuntimeModelPanel),
          )
          .onSelected(_models.last);
    }, (error, _) => errors.add(error));
    await tester.pump();
    await tester.tapAt(const Offset(12, 12));
    await tester.pumpAndSettle();
    await _open(tester);
    await tester.tap(find.text('普通模型'));
    await tester.pump();
    oldSave.completeError(StateError('旧保存失败'));
    await tester.pump();
    expect(errors, hasLength(1));
    expect(
      tester
          .widget<SessionRuntimeModelPanel>(
            find.byType(SessionRuntimeModelPanel),
          )
          .enabled,
      isFalse,
    );
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byType(SessionRuntimeModelPanel), findsOneWidget);
    newSave.complete();
    await tester.pumpAndSettle();
    expect(find.byType(SessionRuntimeModelPanel), findsNothing);
  });

  testWidgets('无推理模型保存失败取消关闭并恢复交互', (tester) async {
    late Completer<void> saved;
    final errors = <Object>[];
    await _mount(tester, (_) => saved.future, startWithModels: true);
    await _open(tester);
    runZonedGuarded(() {
      saved = Completer<void>();
      tester
          .widget<SessionRuntimeModelPanel>(
            find.byType(SessionRuntimeModelPanel),
          )
          .onSelected(_models.last);
    }, (error, _) => errors.add(error));
    await tester.pump();
    saved.completeError(StateError('保存失败'));
    await tester.pump(const Duration(seconds: 1));
    expect(errors, hasLength(1));
    expect(find.byType(SessionRuntimeModelPanel), findsOneWidget);
    expect(
      tester
          .widget<SessionRuntimeModelPanel>(
            find.byType(SessionRuntimeModelPanel),
          )
          .enabled,
      isTrue,
    );
  });

  testWidgets('切Provider和销毁取消旧选择的关闭任务', (tester) async {
    final saved = Completer<void>();
    await _mount(tester, (_) => saved.future, startWithModels: true);
    await _open(tester);
    await tester.tap(find.text('普通模型'));
    await tester.pump();
    await _mount(
      tester,
      (_) async {},
      provider: 'provider-b',
      startWithModels: true,
    );
    await _open(tester);
    saved.complete();
    await tester.pump(const Duration(seconds: 1));
    expect(find.byType(SessionRuntimeModelPanel), findsOneWidget);
    await tester.tap(find.text('普通模型'));
    await tester.pump();
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
    expect(tester.takeException(), isNull);
  });
}
