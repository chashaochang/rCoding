import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/claude_code_config.dart';
import 'package:remote_vibecoding_mobile/models/codex_provider_config.dart';
import 'package:remote_vibecoding_mobile/screens/codex_provider_config_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'support/settings_review.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  testWidgets('Provider配置在320dp大字号下可切换测试和保存', (tester) async {
    final api = _FakeCodexProviderGatewayApi();
    final key = GlobalKey();
    await _pumpScreen(
      tester,
      api,
      theme: AppThemeFactory.professionalLight(),
      size: const Size(320, 740),
      scale: 1.6,
      reviewKey: key,
    );
    expect(tester.takeException(), isNull);
    await captureSettingsReview(tester, key, 'provider-320');
    await tester.ensureVisible(find.byKey(const ValueKey('claude-panel-tab')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('claude-panel-tab')));
    await tester.pumpAndSettle();
    await _scrollToAction(tester, 'test-claude-button');
    await tester.tap(find.byKey(const ValueKey('test-claude-button')));
    await tester.pumpAndSettle();
    await _scrollToAction(tester, 'save-claude-button');
    await captureSettingsReview(tester, key, 'provider-320-actions');
    await tester.tap(find.byKey(const ValueKey('save-claude-button')));
    await tester.pumpAndSettle();
    expect(api.savedClaudeDraft, isNotNull);
    expect(tester.takeException(), isNull);
  });

  testWidgets('配置页隐藏已保存 API Key 并可读取模型列表', (tester) async {
    final gatewayApi = _FakeCodexProviderGatewayApi();

    await _pumpScreen(tester, gatewayApi);

    expect(find.text('GLM'), findsOneWidget);
    expect(find.text('https://example.com/v1'), findsWidgets);
    expect(find.text('old-model'), findsOneWidget);
    expect(find.text('已保存密钥，留空会继续使用。'), findsOneWidget);
    expect(find.text('secret'), findsNothing);

    await _scrollToAction(tester, 'test-provider-button');
    await tester.tap(find.byKey(const ValueKey('test-provider-button')));
    await tester.pumpAndSettle();

    expect(find.textContaining('glm-5.2'), findsWidgets);

    await _scrollToAction(tester, 'save-provider-button');
    await tester.tap(find.byKey(const ValueKey('save-provider-button')));
    await tester.pumpAndSettle();

    expect(gatewayApi.savedDraft?.models, ['glm-5.2', 'deepseek-chat']);
    expect(find.text('模型 API 配置已保存。'), findsOneWidget);
  });

  testWidgets('测试失败后仍可手动保存模型列表', (tester) async {
    final gatewayApi = _FakeCodexProviderGatewayApi(testOk: false);

    await _pumpScreen(tester, gatewayApi);
    await tester.enterText(
      find.byKey(const ValueKey('models-field')),
      'manual-model',
    );

    await _scrollToAction(tester, 'test-provider-button');
    await tester.tap(find.byKey(const ValueKey('test-provider-button')));
    await tester.pumpAndSettle();
    expect(find.text('没有读取到模型列表，可以手动填写模型后保存。'), findsOneWidget);

    await _scrollToAction(tester, 'save-provider-button');
    await tester.tap(find.byKey(const ValueKey('save-provider-button')));
    await tester.pumpAndSettle();

    expect(gatewayApi.savedDraft?.models, ['manual-model']);
  });

  testWidgets('配置页浅色主题不使用固定深色背景', (tester) async {
    final gatewayApi = _FakeCodexProviderGatewayApi();

    await _pumpScreen(
      tester,
      gatewayApi,
      theme: AppThemeFactory.professionalLight(),
    );

    final scaffold = tester.widget<Scaffold>(find.byType(Scaffold));
    expect(
      scaffold.backgroundColor,
      AppThemeTokens.professionalLight.pageBackground,
    );
    expect(
      scaffold.backgroundColor,
      isNot(AppThemeTokens.developerDark.pageBackground),
    );
  });

  testWidgets('配置页可切换到 Claude Code 并保存配置', (tester) async {
    final gatewayApi = _FakeCodexProviderGatewayApi();

    await _pumpScreen(tester, gatewayApi);
    await tester.tap(find.byKey(const ValueKey('claude-panel-tab')));
    await tester.pumpAndSettle();

    expect(find.text('Claude Code'), findsWidgets);
    expect(find.text('claude-sonnet-4-6'), findsWidgets);
    expect(find.text('已保存密钥，留空会继续使用。'), findsOneWidget);
    expect(find.text('claude-secret'), findsNothing);

    await tester.enterText(
      find.byKey(const ValueKey('claude-api-key-field')),
      'new-claude-key',
    );
    await tester.enterText(
      find.byKey(const ValueKey('claude-models-field')),
      'claude-sonnet-4-6\nclaude-opus-4-6',
    );

    await _scrollToAction(tester, 'save-claude-button');
    await tester.tap(find.byKey(const ValueKey('save-claude-button')));
    await tester.pumpAndSettle();

    expect(gatewayApi.savedClaudeDraft?.apiKey, 'new-claude-key');
    expect(gatewayApi.savedClaudeDraft?.models, [
      'claude-sonnet-4-6',
      'claude-opus-4-6',
    ]);
    expect(gatewayApi.savedClaudeDraft?.permissionMode, 'acceptEdits');
    expect(gatewayApi.savedClaudeDraft?.autoApprove, true);
    expect(find.text('Claude Code 配置已保存。'), findsOneWidget);
  });
}

Future<void> _pumpScreen(
  WidgetTester tester,
  _FakeCodexProviderGatewayApi gatewayApi, {
  ThemeData? theme,
  Size size = const Size(900, 1000),
  double scale = 1,
  GlobalKey? reviewKey,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: theme,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(scale)),
        child: child!,
      ),
      home: RepaintBoundary(
        key: reviewKey,
        child: CodexProviderConfigScreen(
          config: _config,
          gatewayApi: gatewayApi,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _scrollToAction(WidgetTester tester, String key) async {
  await tester.ensureVisible(find.byKey(ValueKey(key)));
  await tester.pumpAndSettle();
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

class _FakeCodexProviderGatewayApi extends GatewayApi {
  _FakeCodexProviderGatewayApi({this.testOk = true});

  final bool testOk;
  CodexProviderConfigDraft? savedDraft;
  ClaudeCodeConfigDraft? savedClaudeDraft;

  @override
  Future<CodexProviderConfigModel?> fetchCodexProviderConfig(
    AuthConfig config,
  ) async {
    return const CodexProviderConfigModel(
      providerName: 'rcodex_app',
      displayName: 'GLM',
      baseUrl: 'https://example.com/v1',
      hasApiKey: true,
      models: ['old-model'],
      modelsSource: 'manual',
      updatedAt: '2026-06-28T00:00:00.000Z',
    );
  }

  @override
  Future<CodexProviderConfigTestResult> testCodexProviderConfig(
    AuthConfig config,
    CodexProviderConfigDraft draft,
  ) async {
    return CodexProviderConfigTestResult(
      ok: testOk,
      models: testOk ? const ['glm-5.2', 'deepseek-chat'] : const [],
    );
  }

  @override
  Future<CodexProviderConfigModel> saveCodexProviderConfig(
    AuthConfig config,
    CodexProviderConfigDraft draft,
  ) async {
    savedDraft = draft;
    return CodexProviderConfigModel(
      providerName: draft.providerName.trim(),
      displayName: draft.displayName.trim(),
      baseUrl: draft.baseUrl.trim(),
      hasApiKey: true,
      models: draft.models,
      modelsSource: draft.modelsSource,
      updatedAt: '2026-06-28T00:00:00.000Z',
    );
  }

  @override
  Future<ClaudeCodeConfigModel?> fetchClaudeCodeConfig(
    AuthConfig config,
  ) async {
    return const ClaudeCodeConfigModel(
      enabled: true,
      command: 'claude',
      homePath: '/tmp/claude',
      baseUrl: 'https://api.anthropic.com',
      hasApiKey: true,
      defaultModel: 'claude-sonnet-4-6',
      models: ['claude-sonnet-4-6'],
      permissionMode: 'acceptEdits',
      autoApprove: true,
      updatedAt: '2026-06-28T00:00:00.000Z',
    );
  }

  @override
  Future<ClaudeCodeConfigTestResult> testClaudeCodeConfig(
    AuthConfig config,
    ClaudeCodeConfigDraft draft,
  ) async {
    return const ClaudeCodeConfigTestResult(
      ok: true,
      command: 'claude',
      version: '1.0.0',
    );
  }

  @override
  Future<ClaudeCodeConfigModel> saveClaudeCodeConfig(
    AuthConfig config,
    ClaudeCodeConfigDraft draft,
  ) async {
    savedClaudeDraft = draft;
    return ClaudeCodeConfigModel(
      enabled: draft.enabled,
      command: draft.command.trim(),
      homePath: draft.homePath.trim(),
      baseUrl: draft.baseUrl.trim(),
      hasApiKey: true,
      defaultModel: draft.defaultModel.trim(),
      models: draft.models,
      permissionMode: draft.permissionMode,
      autoApprove: draft.autoApprove,
      updatedAt: '2026-06-28T00:00:00.000Z',
    );
  }
}
