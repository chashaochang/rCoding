import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/agent_provider_config.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/widgets/session_provider_model_picker.dart';
import 'package:remote_vibecoding_mobile/widgets/session_provider_selector.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_reasoning_slider.dart';

const _config = AuthConfig(
  baseUrl: 'http://fixture.invalid',
  username: 'test',
  token: 'fixture',
);
final _capabilities = ProviderCapabilitiesModel.fallback(
  sessionProvider: 'codex',
);
const _model = RuntimeModelOptionModel(
  id: 'shared-model',
  label: '共享型号',
  source: 'codex',
  supportedReasoningEfforts: ['low', 'high'],
);
RuntimeModelProviderModel _provider(
  String id, {
  List<RuntimeModelOptionModel> models = const [_model],
}) => RuntimeModelProviderModel(
  provider: 'codex',
  providerConfigId: id,
  label: 'Provider $id',
  models: models,
  capabilities: _capabilities,
);
Finder _group(String id) =>
    find.byKey(ValueKey('session-model-picker-provider-$id'));
Finder _row(String provider, [String model = 'shared-model']) =>
    find.byKey(ValueKey(('session-model-picker-model', provider, model)));
Finder _key(String value) => find.byKey(ValueKey(value));

void main() {
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('反重力按实际目录选择模型和推理档位，空目录仍可使用CLI默认', (tester) async {
    SessionProviderModelSelection? selected;
    final caps = ProviderCapabilitiesModel.fallback(
      providerType: 'antigravity',
    );
    expect(caps.runtimeConfig.model, isTrue);
    expect(caps.actions.canUpdateRuntimeConfig, isTrue);
    Future<void> mount(List<RuntimeModelOptionModel> models) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SessionProviderModelPicker(
              key: UniqueKey(),
              providers: [
                RuntimeModelProviderModel(
                  provider: 'antigravity',
                  providerConfigId: 'agy',
                  label: 'Antigravity CLI',
                  defaultModelSource: 'runtime-default',
                  models: models,
                  capabilities: caps,
                ),
              ],
              onSelected: (value) => selected = value,
            ),
          ),
        ),
      );
    }

    await mount(const [
      RuntimeModelOptionModel(
        id: 'model-a',
        label: 'Model A',
        source: 'config',
        supportedReasoningEfforts: ['low', 'high'],
      ),
    ]);
    await tester.tap(_row('agy', 'model-a'));
    await tester.pump();
    expect(_key('session-model-picker-reasoning'), findsOneWidget);
    await tester.tap(_key('session-runtime-effort-stop-high'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 600));
    expect(selected?.model.id, 'model-a');
    expect(selected?.reasoningEffort, 'high');
    selected = null;
    await mount(const []);
    await tester.tap(_row('agy', ''));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 600));
    expect(selected?.provider.providerConfigId, 'agy');
    expect(selected?.model.id, '');
  });

  testWidgets('多Provider全部折叠，同名模型按配置隔离，选模型后选具体强度', (tester) async {
    SessionProviderModelSelection? selected;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderModelPicker(
            providers: [_provider('a'), _provider('b')],
            selectedProviderConfigId: 'a',
            selectedModel: 'shared-model',
            onSelected: (value) => selected = value,
          ),
        ),
      ),
    );
    expect(_group('a'), findsOneWidget);
    expect(_group('b'), findsOneWidget);
    expect(_row('a'), findsNothing);
    expect(_row('b'), findsNothing);
    await tester.tap(_group('b'));
    await tester.pumpAndSettle();
    expect(tester.widget<ListTile>(_row('b')).selected, isFalse);
    await tester.tap(_row('b'));
    await tester.pumpAndSettle();
    expect(selected, isNull);
    expect(_key('session-model-picker-reasoning'), findsOneWidget);
    expect(find.text('默认'), findsNothing);
    await tester.tap(_key('session-runtime-effort-stop-high'));
    await tester.pump();
    expect(selected, isNull);
    expect(
      tester
          .widget<SessionRuntimeReasoningSlider>(
            find.byType(SessionRuntimeReasoningSlider),
          )
          .selectedEffort,
      'high',
    );
    await tester.pump(const Duration(milliseconds: 599));
    expect(selected, isNull);
    await tester.pump(const Duration(milliseconds: 1));
    expect(selected!.provider.providerConfigId, 'b');
    expect(selected!.model.id, 'shared-model');
    expect(selected!.reasoningEffort, 'high');
  });

  testWidgets('长模型名称在320宽2倍字号下完整换行，悬浮勾选不挤压或遮挡正文', (tester) async {
    tester.view.physicalSize = const Size(320, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    const label =
        '超长模型名称 Claude Enterprise Extended Context Provider Model 2026';
    Future<void> mount(bool selected) async {
      await tester.pumpWidget(
        MaterialApp(
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(2)),
            child: child!,
          ),
          home: Scaffold(
            body: SessionProviderModelPicker(
              providers: [
                _provider(
                  'a',
                  models: const [
                    RuntimeModelOptionModel(
                      id: 'long',
                      label: label,
                      source: 'codex',
                    ),
                  ],
                ),
              ],
              selectedProviderConfigId: selected ? 'a' : null,
              selectedModel: selected ? 'long' : null,
              maxHeight: 650,
              onSelected: (_) {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    await mount(false);
    final original = tester.getRect(find.text(label));
    await mount(true);
    final text = tester.getRect(find.text(label));
    final check = tester.getRect(find.byIcon(Icons.check_rounded));
    final paragraph = tester.renderObject<RenderParagraph>(find.text(label));
    expect(paragraph.didExceedMaxLines, isFalse);
    expect(text.height, greaterThan(60));
    expect(text, original);
    expect(check.bottom, lessThanOrEqualTo(text.top));
    expect(text.right, lessThanOrEqualTo(320));
    expect(tester.takeException(), isNull);
  });

  testWidgets('无思考档位的模型选中停留600ms后完成，单Provider直接展开', (tester) async {
    SessionProviderModelSelection? selected;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderModelPicker(
            providers: [
              _provider(
                'a',
                models: const [
                  RuntimeModelOptionModel(
                    id: 'plain',
                    label: 'Plain',
                    source: 'codex',
                  ),
                ],
              ),
            ],
            onSelected: (value) => selected = value,
          ),
        ),
      ),
    );
    await tester.tap(_row('a', 'plain'));
    await tester.pump();
    expect(selected, isNull);
    expect(tester.widget<ListTile>(_row('a', 'plain')).selected, isTrue);
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 599));
    expect(selected, isNull);
    await tester.pump(const Duration(milliseconds: 1));
    expect(selected!.reasoningEffort, isNull);
    expect(_key('session-model-picker-reasoning'), findsNothing);
  });

  testWidgets('连续选择模型重新停留600ms，仅提交最终模型', (tester) async {
    final selections = <SessionProviderModelSelection>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderModelPicker(
            providers: [_provider('a'), _provider('b')],
            selectReasoning: false,
            onSelected: selections.add,
          ),
        ),
      ),
    );
    await tester.tap(_group('a'));
    await tester.pumpAndSettle();
    await tester.tap(_group('b'));
    await tester.pumpAndSettle();
    await tester.tap(_row('a'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(_row('b'));
    await tester.pump();
    expect(tester.widget<ListTile>(_row('a')).selected, isFalse);
    expect(tester.widget<ListTile>(_row('b')).selected, isTrue);
    await tester.pump(const Duration(milliseconds: 599));
    expect(selections, isEmpty);
    await tester.pump(const Duration(milliseconds: 1));
    expect(selections.single.provider.providerConfigId, 'b');
    await tester.pump(const Duration(seconds: 1));
    expect(selections, hasLength(1));
  });

  testWidgets('连续选择强度重新停留600ms，仅提交最终强度', (tester) async {
    final selections = <SessionProviderModelSelection>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderModelPicker(
            providers: [_provider('a')],
            onSelected: selections.add,
          ),
        ),
      ),
    );
    await tester.tap(_row('a'));
    await tester.pumpAndSettle();
    await tester.tap(_key('session-runtime-effort-stop-low'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(_key('session-runtime-effort-stop-high'));
    await tester.pump();
    expect(
      tester
          .widget<SessionRuntimeReasoningSlider>(
            find.byType(SessionRuntimeReasoningSlider),
          )
          .selectedEffort,
      'high',
    );
    await tester.pump(const Duration(milliseconds: 599));
    expect(selections, isEmpty);
    await tester.pump(const Duration(milliseconds: 1));
    expect(selections.single.reasoningEffort, 'high');
    await tester.pump(const Duration(seconds: 1));
    expect(selections, hasLength(1));
  });

  for (final reasoning in [false, true]) {
    testWidgets('停留时销毁取消提交：reasoning=$reasoning', (tester) async {
      final selections = <SessionProviderModelSelection>[];
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SessionProviderModelPicker(
              providers: [_provider('a')],
              selectReasoning: reasoning,
              onSelected: selections.add,
            ),
          ),
        ),
      );
      await tester.tap(_row('a'));
      if (reasoning) {
        await tester.pumpAndSettle();
        await tester.tap(_key('session-runtime-effort-stop-high'));
      }
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(seconds: 1));
      expect(selections, isEmpty);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('返回、取消及切Provider均取消待提交选择', (tester) async {
    final selections = <SessionProviderModelSelection>[];
    var canceled = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderModelPicker(
            providers: [_provider('a'), _provider('b')],
            onSelected: selections.add,
            onCancel: () => canceled++,
          ),
        ),
      ),
    );
    await tester.tap(_group('a'));
    await tester.pumpAndSettle();
    await tester.tap(_row('a'));
    await tester.pumpAndSettle();
    await tester.tap(_key('session-runtime-effort-stop-high'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(_key('session-model-picker-back'));
    await tester.pump(const Duration(milliseconds: 600));
    expect(selections, isEmpty);
    expect(_row('a'), findsOneWidget);
    expect(canceled, 0);

    // 无推理选择在列表停留，切换 Provider 和取消都必须撤销计时器。
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderModelPicker(
            providers: [_provider('a'), _provider('b')],
            selectReasoning: false,
            onSelected: selections.add,
            onCancel: () => canceled++,
          ),
        ),
      ),
    );
    await tester.tap(_row('a'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(_group('b'));
    await tester.pump(const Duration(milliseconds: 600));
    expect(selections, isEmpty);
    await tester.tap(_row('b'));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.tap(_key('session-model-picker-back'));
    await tester.pump(const Duration(milliseconds: 600));
    expect(canceled, 1);
    expect(selections, isEmpty);
  });

  for (final change in [
    'providers',
    'selectedProvider',
    'selectedModel',
    'enabled',
    'selectReasoning',
    'layout',
  ]) {
    testWidgets('参数更新取消旧提交，布局更新保留计时：$change', (tester) async {
      final selections = <SessionProviderModelSelection>[];
      final providers = [_provider('a')];
      Future<void> mount({bool updated = false}) => tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SessionProviderModelPicker(
              providers: updated && change == 'providers'
                  ? [_provider('b')]
                  : [...providers],
              selectedProviderConfigId: updated && change == 'selectedProvider'
                  ? 'b'
                  : 'a',
              selectedModel: updated && change == 'selectedModel'
                  ? 'other'
                  : null,
              enabled: !(updated && change == 'enabled'),
              selectReasoning: updated && change == 'selectReasoning',
              maxHeight: updated && change == 'layout' ? 400 : 420,
              onSelected: selections.add,
            ),
          ),
        ),
      );
      await mount();
      await tester.tap(_row('a'));
      await tester.pump(const Duration(milliseconds: 400));
      await mount(updated: true);
      await tester.pump(const Duration(milliseconds: 200));
      expect(selections, hasLength(change == 'layout' ? 1 : 0));
      await tester.pump(const Duration(seconds: 1));
      expect(selections, hasLength(change == 'layout' ? 1 : 0));
    });
  }

  testWidgets('底部弹层取消退场期间不迟到提交或误关底层路由', (tester) async {
    final selections = <SessionProviderModelSelection>[];
    final navigator = GlobalKey<NavigatorState>();
    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: navigator,
        home: const Scaffold(body: Text('底层页面')),
      ),
    );
    final result = showModalBottomSheet<SessionProviderModelSelection>(
      context: tester.element(find.text('底层页面')),
      sheetAnimationStyle: const AnimationStyle(
        reverseDuration: Duration(seconds: 1),
      ),
      builder: (context) => SessionProviderModelPicker(
        providers: [_provider('a')],
        selectReasoning: false,
        onSelected: (selection) {
          selections.add(selection);
          Navigator.of(context).pop(selection);
        },
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(_row('a'));
    await tester.pump(const Duration(milliseconds: 500));
    navigator.currentState!.pop();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect(_key('session-provider-model-picker'), findsOneWidget);
    expect(selections, isEmpty);
    await tester.pumpAndSettle();
    expect(await result, isNull);
    expect(find.text('底层页面'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('65乘256目录搜索末项可达，只懒建可见行', (tester) async {
    final providers = List.generate(
      65,
      (p) => _provider(
        'p$p',
        models: List.generate(
          256,
          (m) => RuntimeModelOptionModel(
            id: 'model-$m',
            label: '型号 $m',
            source: 'codex',
          ),
        ),
      ),
    );
    SessionProviderModelSelection? selected;
    final watch = Stopwatch()..start();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionProviderModelPicker(
            providers: providers,
            maxHeight: 450,
            onSelected: (value) => selected = value,
          ),
        ),
      ),
    );
    expect(find.byType(ListTile).evaluate().length, lessThan(25));
    expect(_row('p0', 'model-0'), findsNothing);
    await tester.enterText(
      _key('session-model-picker-search'),
      'p64 model-255',
    );
    await tester.pumpAndSettle();
    expect(_row('p64', 'model-255'), findsOneWidget);
    expect(find.byType(ListTile), findsNWidgets(2));
    await tester.tap(_row('p64', 'model-255'));
    await tester.pump(const Duration(milliseconds: 600));
    expect(selected!.provider.providerConfigId, 'p64');
    expect(selected!.model.id, 'model-255');
    watch.stop();
    // 含测试框架建帧，仅作规模耗时记录，不作为设备帧率承诺。
    debugPrint('picker 65x256 fixture total: ${watch.elapsedMilliseconds} ms');
  });

  for (final locale in [AppLocalePreset.zh, AppLocalePreset.en]) {
    testWidgets('真实配置入口选强度后自动关闭，320宽2倍字号及键盘：${locale.name}', (tester) async {
      AppText.setLocalePreset(locale);
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetViewInsets);
      final selections = <SessionProviderSelection>[];
      var catalogLoads = 0;
      await tester.pumpWidget(
        MaterialApp(
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: TextScaler.linear(2)),
            child: child!,
          ),
          home: Scaffold(
            body: SessionProviderSelector(
              namespaceId: 'picker-${locale.name}',
              config: _config,
              repository: _Repository(),
              selectedProvider: 'codex',
              selectedProviderConfigId: 'a',
              selectedModel: 'shared-model',
              onChanged: selections.add,
              onReadyChanged: (_) {},
              loadModelCatalog: () async {
                catalogLoads++;
                return RuntimeModelCatalogModel(
                  providers: [_provider('a'), _provider('b')],
                );
              },
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final automaticSelections = selections.length;
      await tester.tap(_key('session-provider-selector'));
      await tester.pumpAndSettle();
      await tester.tap(_group('b'));
      await tester.pumpAndSettle();
      tester.view.viewInsets = const FakeViewPadding(bottom: 240);
      await tester.pumpAndSettle();
      final rect = tester.getRect(_key('session-provider-model-picker'));
      expect(rect.left, greaterThanOrEqualTo(0));
      expect(rect.right, lessThanOrEqualTo(320));
      expect(rect.bottom, lessThanOrEqualTo(400));
      await tester.scrollUntilVisible(
        _row('b'),
        80,
        scrollable: find.descendant(
          of: _key('session-model-picker-models'),
          matching: find.byType(Scrollable),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(_row('b'));
      await tester.pumpAndSettle();
      expect(selections.length, automaticSelections);
      expect(_key('session-runtime-effort-touch-target'), findsOneWidget);
      await tester.tap(_key('session-runtime-effort-stop-high'));
      await tester.pump();
      expect(_key('session-provider-model-picker'), findsOneWidget);
      expect(selections.length, automaticSelections);
      await tester.pump(const Duration(milliseconds: 600));
      await tester.pumpAndSettle();
      expect(_key('session-provider-model-picker'), findsNothing);
      expect(selections.last.providerConfigId, 'b');
      expect(selections.last.modelSelection!.reasoningEffort, 'high');
      expect(catalogLoads, 1);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('迟到目录在切空间后不打开旧面板，失败可重试', (tester) async {
    final pending = Completer<RuntimeModelCatalogModel>();
    var namespace = 'old';
    var loads = 0;
    late StateSetter refresh;
    final repository = _Repository();
    await tester.pumpWidget(
      MaterialApp(
        home: StatefulBuilder(
          builder: (context, setState) {
            refresh = setState;
            return Scaffold(
              body: SessionProviderSelector(
                namespaceId: namespace,
                config: _config,
                repository: repository,
                selectedProvider: 'codex',
                selectedProviderConfigId: 'a',
                onChanged: (_) {},
                onReadyChanged: (_) {},
                loadModelCatalog: () {
                  loads++;
                  if (loads == 1) return pending.future;
                  if (loads == 2) {
                    return Future.error(StateError('fixture failure'));
                  }
                  return Future.value(
                    RuntimeModelCatalogModel(providers: [_provider('a')]),
                  );
                },
              ),
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(_key('session-provider-selector'));
    await tester.pump();
    refresh(() => namespace = 'new');
    await tester.pumpAndSettle();
    pending.complete(RuntimeModelCatalogModel(providers: [_provider('b')]));
    await tester.pumpAndSettle();
    expect(_key('session-provider-model-picker'), findsNothing);
    await tester.tap(_key('session-provider-selector'));
    await tester.pumpAndSettle();
    expect(find.text('模型加载失败，请重试'), findsOneWidget);
    await tester.tap(_key('session-provider-selector'));
    await tester.pumpAndSettle();
    expect(_key('session-provider-model-picker'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

class _Repository extends AgentProviderRepository {
  @override
  Future<List<AgentProviderConfigModel>> load(
    String namespaceId,
    AuthConfig config, {
    bool forceRefresh = false,
  }) async => ['a', 'b']
      .map(
        (id) => AgentProviderConfigModel(
          id: id,
          type: AgentProviderType.openAiCompatible,
          sessionProvider: 'codex',
          displayName: 'Provider $id',
          enabled: true,
          requiresApiKey: true,
          hasApiKey: true,
          models: ['shared-model'],
          defaultModel: 'shared-model',
          modelsSource: 'manual',
          order: 0,
          capabilities: _capabilities,
        ),
      )
      .toList();
}
