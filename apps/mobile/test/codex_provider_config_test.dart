import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/codex_provider_config.dart';

void main() {
  test('provider config summary does not require api key', () {
    final model = CodexProviderConfigModel.fromJson({
      'providerName': 'rcodex_app',
      'displayName': 'GLM',
      'baseUrl': 'https://example.com/v1',
      'hasApiKey': true,
      'models': ['glm-5.2'],
      'modelsSource': 'remote',
      'updatedAt': '2026-06-28T00:00:00.000Z',
    });

    expect(model.providerName, 'rcodex_app');
    expect(model.displayName, 'GLM');
    expect(model.hasApiKey, isTrue);
    expect(model.models, ['glm-5.2']);
    expect(model.modelsSource, 'remote');
  });

  test('draft json omits empty api key and trims models', () {
    const draft = CodexProviderConfigDraft(
      providerName: ' GLM Provider ',
      displayName: ' GLM ',
      baseUrl: ' https://example.com/v1 ',
      apiKey: '',
      clearApiKey: false,
      models: [' glm-5.2 ', '', 'deepseek-chat'],
      modelsSource: 'manual',
    );

    expect(draft.toJson(), {
      'providerName': 'GLM Provider',
      'displayName': 'GLM',
      'baseUrl': 'https://example.com/v1',
      'models': ['glm-5.2', 'deepseek-chat'],
      'modelsSource': 'manual',
    });
  });

  test('test result parses model list', () {
    final result = CodexProviderConfigTestResult.fromJson({
      'ok': true,
      'models': ['glm-5.2', ''],
    });

    expect(result.ok, isTrue);
    expect(result.models, ['glm-5.2']);
  });
}
