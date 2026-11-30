import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/widgets/session_creation_pane.dart';
import 'package:remote_vibecoding_mobile/widgets/session_creation_controls.dart';
import 'package:remote_vibecoding_mobile/widgets/session_provider_text_button.dart';
import 'package:remote_vibecoding_mobile/widgets/session_type_selector.dart';
import 'package:remote_vibecoding_mobile/models/session_type.dart';
import 'package:remote_vibecoding_mobile/widgets/session_creation_runtime_selector.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_config_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_workspace_text_button.dart';

const _models = [
  RuntimeModelOptionModel(
    id: 'model-a',
    label: '模型 A',
    source: 'codex',
    supportedReasoningEfforts: ['low', 'high'],
    supportedServiceTiers: ['fast'],
  ),
  RuntimeModelOptionModel(id: 'model-b', label: '模型 B', source: 'codex'),
];
final _codex = ProviderCapabilitiesModel.fallback(sessionProvider: 'codex');
RuntimeModelProviderModel _catalog(ProviderCapabilitiesModel capabilities) =>
    RuntimeModelProviderModel(
      provider: 'codex',
      label: 'Codex',
      defaultModel: 'model-a',
      models: _models,
      capabilities: capabilities,
    );
Finder _key(String value) => find.byKey(ValueKey(value));
Future<void> _openMenu(WidgetTester tester) async {
  await tester.tap(find.byTooltip(AppText.current('选择模型、速度和推理强度')));
  await tester.pumpAndSettle();
}

void main() {
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('文本弹窗切换型号写入草稿并清理不支持的强度和速度', (tester) async {
    final harness = await _open(tester);
    harness.config = const SessionRuntimeConfigDraft(
      model: 'model-a',
      reasoningEffort: 'high',
      serviceTier: 'fast',
      permissionMode: 'full',
    );
    harness.revision.value++;
    await tester.pumpAndSettle();
    // 快速模式有持续动画，只等待弹窗挂载，不等待全部动画停止。
    await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
    await tester.pump();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 550));
    await tester.tap(_key('session-runtime-model-button'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('模型 B'));
    await tester.pump(const Duration(milliseconds: 600));
    await tester.pumpAndSettle();
    expect(harness.config.model, 'model-b');
    expect(harness.config.reasoningEffort, isNull);
    expect(harness.config.serviceTier, isNull);
    expect(harness.config.permissionMode, 'full');
    expect(find.text('model-b'), findsOneWidget);
    expect(_key('session-runtime-model-panel'), findsNothing);
  });

  testWidgets('新建流水页共用模型强度弹窗，选完保持展开至点击外部收起并保留权限', (tester) async {
    final harness = await _open(tester);
    await _openMenu(tester);
    expect(find.text('不指定'), findsNothing);
    expect(_key('session-runtime-model-button'), findsOneWidget);
    expect(_key('session-runtime-effort-stop-default'), findsNothing);
    await tester.tap(_key('session-runtime-effort-stop-high'));
    await tester.pumpAndSettle();
    expect(harness.config.reasoningEffort, 'high');
    expect(harness.config.model, 'model-a');
    expect(harness.config.permissionMode, 'full');
    expect(_key('session-runtime-control-panel'), findsOneWidget);
    expect(_key('session-creation-pane'), findsOneWidget);
    final changes = harness.changes;
    // 已选刻度上方覆盖着滑块，点击同一坐标验证不重复提交且面板保持展开。
    await tester.tapAt(
      tester.getCenter(_key('session-runtime-effort-stop-high')),
    );
    await tester.pumpAndSettle();
    expect(_key('session-runtime-control-panel'), findsOneWidget);
    expect(harness.changes, changes);
    // 点击弹窗外部区域才收起面板。
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();
    expect(_key('session-runtime-control-panel'), findsNothing);
  });

  testWidgets('没有思考档位的型号不提供默认或清空档位', (tester) async {
    final harness = await _open(tester);
    harness.assistant = true;
    harness.config = const SessionRuntimeConfigDraft(model: 'model-b');
    harness.revision.value++;
    await tester.pumpAndSettle();
    await _openMenu(tester);
    expect(_key('session-runtime-effort-slider'), findsNothing);
    expect(_key('session-runtime-effort-stop-default'), findsNothing);
    expect(find.text('不指定'), findsNothing);
    expect(_key('session-permission-selector'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('目录默认型号以具体ID回填，思考仍需用户明确选择', (tester) async {
    final harness = await _open(tester);
    harness.config = const SessionRuntimeConfigDraft(permissionMode: 'full');
    harness.revision.value++;
    await tester.pumpAndSettle();
    await _openMenu(tester);
    expect(harness.config.model, 'model-a');
    expect(harness.config.reasoningEffort, isNull);
    expect(_key('session-runtime-effort-thumb'), findsNothing);
    await tester.tap(find.text('模型 A'));
    await tester.pumpAndSettle();
    await tester.tap(_key('session-runtime-effort-stop-high'));
    await tester.pump(const Duration(milliseconds: 600));
    await tester.pumpAndSettle();
    expect(harness.config.reasoningEffort, 'high');
    expect(harness.config.model, 'model-a');
    expect(harness.config.permissionMode, 'full');
  });

  testWidgets('失效默认型号不回填，文本入口直接打开型号列表', (tester) async {
    final harness = await _open(
      tester,
      loader: () async => RuntimeModelProviderModel(
        provider: 'codex',
        label: 'Codex',
        defaultModel: 'removed-model',
        models: _models,
        capabilities: _codex,
      ),
    );
    harness.config = const SessionRuntimeConfigDraft(permissionMode: 'full');
    harness.revision.value++;
    await tester.pumpAndSettle();
    await _openMenu(tester);
    expect(harness.config.model, isNull);
    expect(_key('session-runtime-model-panel'), findsOneWidget);
    expect(_key('session-runtime-model-button'), findsNothing);
    expect(_key('session-runtime-effort-slider'), findsNothing);
  });

  testWidgets('目录迟到不覆盖用户更新后的型号和权限', (tester) async {
    final pending = Completer<RuntimeModelProviderModel?>();
    final harness = await _open(tester, loader: () => pending.future);
    harness.config = const SessionRuntimeConfigDraft(permissionMode: 'full');
    harness.revision.value++;
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
    await tester.pump();
    harness.config = const SessionRuntimeConfigDraft(
      model: 'model-b',
      permissionMode: 'ask',
    );
    harness.revision.value++;
    await tester.pump();
    pending.complete(_catalog(_codex));
    await tester.pumpAndSettle();
    expect(harness.config.model, 'model-b');
    expect(harness.config.permissionMode, 'ask');
    expect(harness.config.reasoningEffort, isNull);
  });

  testWidgets('连续改强度和速度不自动收起，点击外部收起后原文与权限保留', (tester) async {
    final harness = await _open(tester);
    await tester.enterText(_key('creation-prompt'), '  保留\n  原始需求  ');
    await _openMenu(tester);
    await tester.tap(_key('session-runtime-effort-stop-high'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(_key('session-runtime-control-panel'), findsOneWidget);
    await tester.tap(_key('session-runtime-fast-toggle'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(harness.config.serviceTier, 'fast');
    expect(harness.config.reasoningEffort, 'high');
    expect(harness.config.permissionMode, 'full');
    expect(harness.prompt.text, '  保留\n  原始需求  ');
    expect(_key('session-runtime-control-panel'), findsOneWidget);
    await tester.tapAt(const Offset(10, 10));
    await tester.pumpAndSettle();
    expect(_key('session-runtime-control-panel'), findsNothing);
  });

  testWidgets('Provider不支持的推理隐藏且速度禁用', (tester) async {
    final harness = await _open(tester);
    harness.capabilities = ProviderCapabilitiesModel.fallback(
      sessionProvider: 'claude-code',
    );
    harness.revision.value++;
    await tester.pumpAndSettle();
    await _openMenu(tester);
    expect(_key('session-runtime-model-button'), findsOneWidget);
    expect(_key('session-runtime-effort-slider'), findsNothing);
    expect(
      tester.widget<InkWell>(_key('session-runtime-fast-toggle')).onTap,
      isNull,
    );
    expect(_key('session-permission-selector'), findsNothing);
  });

  testWidgets('切Provider或离开草稿页后迟到目录不能打开旧菜单', (tester) async {
    final pending = Completer<RuntimeModelProviderModel?>();
    final harness = await _open(tester, loader: () => pending.future);
    await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
    await tester.pump();
    harness.generation++;
    harness.revision.value++;
    await tester.pump();
    pending.complete(_catalog(_codex));
    await tester.pumpAndSettle();
    expect(_key('session-runtime-control-panel'), findsNothing);
    final pendingClose = Completer<RuntimeModelProviderModel?>();
    harness.loader = () => pendingClose.future;
    harness.revision.value++;
    await tester.pump();
    await tester.tap(find.byTooltip('选择模型、速度和推理强度'));
    await tester.pump();
    await tester.pumpWidget(const SizedBox());
    pendingClose.complete(_catalog(_codex));
    await tester.pumpAndSettle();
    expect(_key('session-runtime-control-panel'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  for (final locale in [AppLocalePreset.zh, AppLocalePreset.en]) {
    for (final width in [320.0, 390.0, 840.0]) {
      testWidgets('流水草稿${width.toInt()}宽2倍字号键盘下选择收起：${locale.name}', (
        tester,
      ) async {
        AppText.setLocalePreset(locale);
        tester.view.physicalSize = Size(width, 640);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        addTearDown(tester.view.resetViewInsets);
        final harness = await _open(tester, scale: 2);
        tester.view.viewInsets = const FakeViewPadding(bottom: 240);
        await tester.pumpAndSettle();
        final controls = tester.getRect(_key('session-creation-controls'));
        final type = tester.getRect(_key('session-type-selector'));
        final directory = tester.getRect(_key('session-create-workspace'));
        final provider = tester.getRect(_key('session-provider-selector'));
        final permission = tester.getRect(_key('session-permission-selector'));
        expect(type.center.dx, closeTo(controls.center.dx, 1));
        expect(type.bottom, lessThanOrEqualTo(controls.top));
        expect(directory.left, closeTo(controls.left, 1));
        expect(permission.right, closeTo(controls.right, 1));
        expect(provider.center.dy, closeTo(directory.center.dy, 1));
        expect(directory.right, lessThanOrEqualTo(provider.left));
        await _openMenu(tester);
        final panel = tester.getRect(_key('session-runtime-control-panel'));
        expect(panel.top, greaterThanOrEqualTo(0));
        expect(panel.bottom, lessThanOrEqualTo(400));
        expect(panel.left, greaterThanOrEqualTo(0));
        expect(panel.right, lessThanOrEqualTo(width));
        await tester.tap(_key('session-runtime-effort-stop-high'));
        await tester.pumpAndSettle();
        expect(harness.config.reasoningEffort, 'high');
        expect(_key('session-runtime-control-panel'), findsOneWidget);
        await tester.tapAt(const Offset(10, 10));
        await tester.pumpAndSettle();
        expect(_key('session-runtime-control-panel'), findsNothing);
        expect(_key('session-creation-pane'), findsOneWidget);
        expect(tester.takeException(), isNull);
      });
    }
  }
}

class _Harness {
  final revision = ValueNotifier(0);
  final prompt = TextEditingController();
  var config = const SessionRuntimeConfigDraft(
    model: 'model-a',
    permissionMode: 'full',
  );
  var capabilities = _codex;
  var generation = 0;
  var changes = 0;
  var assistant = false;
  Future<RuntimeModelProviderModel?> Function()? loader;
}

Future<_Harness> _open(
  WidgetTester tester, {
  double scale = 1,
  Future<RuntimeModelProviderModel?> Function()? loader,
}) async {
  final harness = _Harness()..loader = loader;
  addTearDown(() async {
    await tester.pumpWidget(const SizedBox());
    await tester.pumpAndSettle();
    harness.prompt.dispose();
    harness.revision.dispose();
  });
  await tester.pumpWidget(
    MaterialApp(
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(scale)),
        child: child!,
      ),
      home: SessionCreationPane(
        revision: harness.revision,
        onOpenSessionList: () {},
        builder: (_) => Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Center(
                child: SessionTypeSelector(
                  selected: harness.assistant
                      ? SessionType.assistant
                      : SessionType.development,
                  assistantSupported: true,
                  enabled: true,
                  compact: true,
                  onChanged: (_) {},
                ),
              ),
              SessionCreationControls(
                workspace: harness.assistant
                    ? null
                    : SessionWorkspaceTextButton(
                        label: '很长的工作目录/remote_vibecoding_app',
                        path: '/data/很长的工作目录/remote_vibecoding_app',
                        onPressed: () {},
                      ),
                provider: SessionProviderTextButton(
                  label: 'Long Provider 名称',
                  loading: false,
                  retry: false,
                  onPressed: () {},
                ),
                runtime: SessionCreationRuntimeSelector(
                  key: ValueKey(harness.generation),
                  config: harness.config,
                  providerConfigId: 'provider-${harness.generation}',
                  capabilities: harness.capabilities.runtimeConfig,
                  assistantSession: harness.assistant,
                  enabled: true,
                  loadAvailableModels: () async => _models,
                  loadProviderCatalog: () async => harness.loader != null
                      ? await harness.loader!()
                      : _catalog(harness.capabilities),
                  onChanged: (value) {
                    harness.config = value;
                    harness.changes++;
                    harness.revision.value++;
                  },
                ),
              ),
              TextField(
                key: const ValueKey('creation-prompt'),
                controller: harness.prompt,
                maxLines: null,
              ),
            ],
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return harness;
}
