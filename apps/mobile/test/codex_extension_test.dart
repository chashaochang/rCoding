import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/codex_extension.dart';

void main() {
  test('Skill 模型解析展示字段且不包含路径', () {
    final skill = CodexSkillModel.fromJson({
      'id': 'skill-id',
      'name': 'systematic-debugging',
      'displayName': 'Systematic Debugging',
      'description': 'Debug carefully',
      'enabled': true,
      'scope': 'user',
      'dependencies': [
        {'type': 'command', 'value': 'rg'},
      ],
    });

    expect(skill.name, 'systematic-debugging');
    expect(skill.displayName, 'Systematic Debugging');
    expect(skill.isAvailable, isTrue);
    expect(skill.dependencies.single.value, 'rg');
  });

  test('扩展列表解析截断和错误状态', () {
    final list = CodexExtensionListModel<CodexSkillModel>.fromJson({
      'items': [
        {
          'id': 'skill-id',
          'name': 'debug',
          'description': 'Debug',
          'enabled': false,
          'scope': 'repo',
          'dependencies': [],
        },
      ],
      'truncated': true,
      'errors': [
        {'message': 'invalid skill'},
      ],
      'supported': false,
      'accountType': 'apiKey',
      'emptyReason': 'unsupported',
    }, CodexSkillModel.fromJson);

    expect(list.items.single.enabled, isFalse);
    expect(list.truncated, isTrue);
    expect(list.errors.single.message, 'invalid skill');
    expect(list.supported, isFalse);
    expect(list.accountType, 'apiKey');
    expect(list.emptyReason, 'unsupported');
  });

  test('插件详情和 MCP 状态容忍可选字段', () {
    final plugin = CodexPluginDetailModel.fromJson({
      'id': 'plugin-1',
      'name': 'plugin',
      'displayName': 'Plugin',
      'marketplaceName': 'Official',
      'installed': true,
      'enabled': true,
      'installPolicy': 'AVAILABLE',
      'capabilities': ['skills'],
      'keywords': [],
      'sourceType': 'git',
      'skills': [
        {'name': 'debug', 'description': 'Debug', 'enabled': true},
      ],
      'mcpServers': ['server'],
      'apps': [],
      'hooks': [],
      'defaultPrompts': ['Start'],
    });
    final mcp = CodexMcpServerModel.fromJson({
      'name': 'server',
      'authStatus': 'oAuth',
      'toolCount': 3,
      'resourceCount': 2,
    });

    expect(plugin.skills.single.name, 'debug');
    expect(plugin.mcpServers, ['server']);
    expect(plugin.sourceType, 'git');
    expect(mcp.toolCount, 3);
  });

  test('插件安装结果和 App 连接状态可解析', () {
    final result = CodexPluginInstallResultModel.fromJson({
      'authPolicy': 'ON_INSTALL',
      'appsNeedingAuth': [
        {'id': 'app-1', 'name': 'Example App'},
      ],
    });
    final app = CodexAppModel.fromJson({
      'id': 'app-1',
      'name': 'Example App',
      'isAccessible': true,
      'isEnabled': true,
      'runtimeEnabled': true,
      'callable': true,
      'runtimeName': 'example_runtime',
      'pluginDisplayNames': ['Example Plugin'],
    });

    expect(result.appsNeedingAuth.single.name, 'Example App');
    expect(app.isAccessible, isTrue);
    expect(app.callable, isTrue);
    expect(app.runtimeName, 'example_runtime');
    expect(app.pluginDisplayNames, ['Example Plugin']);
  });

  test('Hook 模型只解析可展示的运行元数据', () {
    final hook = CodexHookModel.fromJson({
      'id': 'hook-1',
      'name': 'quality-check',
      'eventName': 'afterTool',
      'handlerType': 'command',
      'enabled': true,
      'managed': true,
      'source': 'plugin',
      'trustStatus': 'trusted',
      'timeoutSec': 12,
      'pluginId': 'quality-plugin',
    });

    expect(hook.eventName, 'afterTool');
    expect(hook.managed, isTrue);
    expect(hook.timeoutSec, 12);
  });
}
