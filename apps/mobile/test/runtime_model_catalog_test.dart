import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';

void main() {
  test('Gateway 人工和兼容策略保持旧 App 可选档位合同', () {
    for (final source in ['manual-override', 'compatibility-fallback']) {
      final model = RuntimeModelOptionModel.fromJson({
        'id': 'newapi-model',
        'supportedReasoningEfforts': ['low', 'medium', 'high'],
        'reasoning': {
          'status': 'supported',
          'source': source,
          'reported': {'status': 'unknown', 'source': 'provider-api'},
          'efforts': [
            {'id': 'low', 'label': 'low'},
            {'id': 'medium', 'label': 'medium'},
            {'id': 'high', 'label': 'high'},
          ],
        },
      });
      expect(model.supportedReasoningEfforts, ['low', 'medium', 'high']);
      expect(model.reasoningStatus, 'supported');
    }
    final disabled = RuntimeModelOptionModel.fromJson({
      'id': 'disabled',
      'supportedReasoningEfforts': [],
      'reasoning': {'status': 'unsupported', 'source': 'manual-override'},
    });
    expect(disabled.supportedReasoningEfforts, isEmpty);
  });
  test('目录允许64个配置加原生Codex且仍限制超额输入', () {
    final catalog = RuntimeModelCatalogModel.fromJson({
      'providers': [
        {'provider': 'codex', 'label': 'Codex'},
        for (var i = 1; i <= 65; i++)
          {
            'provider': 'codex',
            'providerConfigId': 'provider-$i',
            'label': 'Provider $i',
          },
      ],
    });
    expect(catalog.providers, hasLength(65));
    expect(catalog.providerConfig('provider-64'), isNotNull);
    expect(catalog.providerConfig('provider-65'), isNull);
  });
  test('原生档位保留大小写及接口标签，未知状态不显示猜测档位', () {
    final model = RuntimeModelOptionModel.fromJson({
      'id': 'future',
      'supportedReasoningEfforts': ['NativeDeep'],
      'reasoning': {
        'status': 'supported',
        'defaultEffort': 'NativeDeep',
        'efforts': [
          {'id': 'NativeDeep', 'label': '深度'},
        ],
      },
    });
    expect(model.supportedReasoningEfforts, ['NativeDeep']);
    expect(model.reasoningEffortLabels['NativeDeep'], '深度');
    expect(model.defaultReasoningEffort, 'NativeDeep');
    final unknown = RuntimeModelOptionModel.fromJson({
      'id': 'unknown',
      'supportedReasoningEfforts': ['high'],
      'reasoning': {'status': 'unknown'},
    });
    expect(unknown.supportedReasoningEfforts, isEmpty);
  });
  test('解析模型支持的推理级别和速度 metadata', () {
    final catalog = RuntimeModelCatalogModel.fromJson({
      'providers': [
        {
          'provider': 'codex',
          'label': 'Codex',
          'defaultModel': 'gpt-5.6-sol',
          'defaultModelSource': 'catalog-first',
          'capabilities': {
            'sessionTypes': ['development'],
            'actions': {'continue': false, 'interrupt': true},
            'runtimeConfig': {
              'model': true,
              'reasoningEffort': false,
              'serviceTier': false,
              'permissionModes': ['ask'],
            },
            'features': {'contextUsage': true},
          },
          'models': [
            {
              'id': 'gpt-5.6-sol',
              'label': 'GPT-5.6 Sol',
              'source': 'config',
              'supportedReasoningEfforts': ['low', 'ultra', '', 'max', 'ultra'],
              'supportedServiceTiers': ['FAST', 'fast', ''],
            },
          ],
        },
      ],
    });

    expect(catalog.provider('codex')?.models.single.supportedReasoningEfforts, [
      'low',
      'ultra',
      'max',
    ]);
    expect(catalog.provider('codex')?.models.single.supportedServiceTiers, [
      'fast',
    ]);
    expect(
      catalog.provider('codex')?.capabilities.actions.canContinue,
      isFalse,
    );
    expect(
      catalog.provider('codex')?.capabilities.features.contextUsage,
      isTrue,
    );
    expect(catalog.provider('codex')?.defaultModel, 'gpt-5.6-sol');
    expect(catalog.provider('codex')?.defaultModelSource, 'catalog-first');
    expect(catalog.provider('codex')?.defaultModelOption?.label, 'GPT-5.6 Sol');
  });

  test('模型 metadata 缺失时使用空能力列表', () {
    final model = RuntimeModelOptionModel.fromJson({
      'id': 'gpt-5.6-sol',
      'label': 'GPT-5.6 Sol',
      'source': 'config',
    });

    expect(model.supportedReasoningEfforts, isEmpty);
    expect(model.supportedServiceTiers, isEmpty);
  });

  test('默认模型来源拒绝未知值且运行时默认不猜测列表第一项', () {
    final runtimeDefault = RuntimeModelProviderModel.fromJson({
      'provider': 'deepseek-harness',
      'label': 'DSH',
      'defaultModelSource': 'runtime-default',
      'models': [
        {'id': 'model-a', 'label': 'Model A', 'source': 'config'},
      ],
    });
    final unknown = RuntimeModelProviderModel.fromJson({
      'provider': 'codex',
      'label': 'Codex',
      'defaultModel': 'model-a',
      'defaultModelSource': 'future-source',
      'models': [
        {'id': 'model-a', 'label': 'Model A', 'source': 'config'},
      ],
    });

    expect(runtimeDefault.defaultModel, isNull);
    expect(runtimeDefault.defaultModelSource, 'runtime-default');
    expect(runtimeDefault.defaultModelOption, isNull);
    expect(unknown.defaultModelSource, isNull);
  });

  test('同类型 Provider 按 providerConfigId 隔离并兼容历史会话绑定', () {
    final catalog = RuntimeModelCatalogModel.fromJson({
      'providers': [
        {
          'provider': 'codex',
          'providerConfigId': 'provider-a',
          'providerType': 'openai-compatible',
          'label': 'Provider A',
          'enabled': true,
          'models': [
            {'id': 'model-a', 'label': 'Model A', 'source': 'config'},
          ],
        },
        {
          'provider': 'codex',
          'providerConfigId': 'provider-b',
          'providerType': 'openai-compatible',
          'label': 'Provider B',
          'enabled': false,
          'models': [
            {'id': 'model-b', 'label': 'Model B', 'source': 'config'},
            {'id': 'model-b', 'label': '重复项', 'source': 'config'},
          ],
        },
      ],
    });

    expect(catalog.providerConfig('provider-b')?.label, 'Provider B');
    expect(catalog.providerConfig('provider-b')?.enabled, isFalse);
    expect(catalog.providerConfig('provider-b')?.models, hasLength(1));
    expect(
      catalog.providerConfig(null, fallbackProvider: 'codex')?.label,
      'Provider A',
    );
    expect(
      catalog.providerConfig('provider-b')?.capabilities.actions.canFork,
      isTrue,
    );
  });
}
