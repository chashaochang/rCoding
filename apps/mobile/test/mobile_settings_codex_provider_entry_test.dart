import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('移动端设置页提供统一 Agent Provider 入口', () {
    final source = File('lib/screens/settings_screen.dart').readAsStringSync();

    expect(source, contains("import 'agent_provider_list_screen.dart';"));
    expect(source, contains("title: AppText.current('Agent Provider')"));
    expect(source, contains("subtitle: AppText.current('管理会话使用的模型与运行时')"));
    expect(source, contains('_openAgentProviders'));
    expect(source, contains('AgentProviderListScreen('));
    expect(source, contains('namespaceId: _namespace.id'));
  });

  test('会话记忆归属具体 Provider 设置', () {
    final settings = File(
      'lib/screens/settings_screen.dart',
    ).readAsStringSync();
    final provider = File(
      'lib/screens/agent_provider_edit_screen.dart',
    ).readAsStringSync();
    expect(settings, isNot(contains('_openCodexMemorySettings')));
    expect(provider, contains('agent-provider-memory'));
    expect(provider, contains('providerId: _provider!.id'));
    expect(provider, contains('capabilities.features.memory'));
  });

  test('移动端设置页暂时隐藏额度入口，官方登录与 Token 统计独立保留', () {
    final source = File('lib/screens/settings_screen.dart').readAsStringSync();

    expect(
      source,
      isNot(contains("import 'codex_account_usage_screen.dart';")),
    );
    expect(
      source,
      isNot(contains("title: context.tr('Codex 账号与 Provider 额度')")),
    );
    expect(source, isNot(contains('_openCodexAccountUsage')));
    expect(
      File('lib/widgets/official_codex_account_panel.dart').existsSync(),
      isTrue,
    );
    expect(
      File('lib/screens/token_usage_dashboard_screen.dart').existsSync(),
      isTrue,
    );
  });

  test('移动端设置页使用 Runtime 无关的扩展入口文案', () {
    final source = File('lib/screens/settings_screen.dart').readAsStringSync();

    expect(source, contains("title: context.tr('扩展')"));
    expect(source, contains("subtitle: context.tr('查看并管理各运行时的扩展能力')"));
    expect(source, isNot(contains("title: context.tr('Codex 扩展')")));
  });
}
