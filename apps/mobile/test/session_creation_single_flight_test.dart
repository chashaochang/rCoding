import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('SessionsScreen 新建会话通过专用单飞闸门提交', () {
    final source = File('lib/screens/sessions_screen.dart').readAsStringSync();

    expect(
      source,
      contains(
        'final SingleFlightGate _sessionCreationGate = SingleFlightGate();',
      ),
    );
    expect(
      source,
      contains('await _sessionCreationGate.run(_createSessionOnce);'),
    );
    expect(source, contains('Future<void> _createSessionOnce() async {'));
    // 会话行已拆为独立组件；此处只验证创建单飞，布局与动画由组件回归覆盖。
  });

  test('新建与切换重置临时选择，成功才清草稿，旧弹层不能跨 Provider 回填', () {
    final source = File('lib/screens/sessions_screen.dart').readAsStringSync();
    String between(String start, String end) => source.substring(
      source.indexOf(start),
      source.indexOf(end, source.indexOf(start)),
    );
    final select = between(
      'void _selectSessionProvider(',
      'void _setSessionProviderSelectionReady(',
    );
    // 切 Provider 时清空已加载目录，旧模型不能用于新 Provider 的提交校验。
    expect(
      select,
      contains('if (providerChanged) _selectedProviderModels = const [];'),
    );
    expect(select, contains('_newSessionRuntimeConfig.forNewSession()'));
    expect(select, contains('_newSessionRuntimeGeneration += 1'));
    final creation = between(
      'Future<void> _createSessionOnce()',
      'Widget _buildNewSessionRuntimeSelector()',
    );
    // 默认模型与对话可选推理由运行配置草稿的行为测试覆盖。
    expect(
      creation.indexOf('await _gatewayApi.createSession'),
      lessThan(creation.indexOf('_newSessionRuntimeConfig.forNewSession()')),
    );
    expect(
      creation.substring(creation.indexOf('} catch (error)')),
      isNot(contains('forNewSession()')),
    );
    final configure = between(
      'Widget _buildNewSessionRuntimeSelector()',
      'Future<List<RuntimeModelOptionModel>> _loadRuntimeModelOptions',
    );
    expect(
      configure,
      contains('_isCurrentNamespace(namespaceGeneration, namespaceId)'),
    );
    expect(
      configure,
      contains('runtimeGeneration != _newSessionRuntimeGeneration'),
    );
    expect(
      configure,
      contains('providerConfigId != _selectedProviderConfigId'),
    );
    expect(
      between(
        'Future<void> _openCreateSessionDraftForWorkspace',
        'Widget _buildSessionCreationPane',
      ),
      contains('_newSessionRuntimeConfig.forNewSession()'),
    );
    expect(
      between(
        'Future<void> _restartFromSession',
        'Future<bool> _confirmSessionAction',
      ),
      contains('_newSessionRuntimeConfig.forNewSession()'),
    );
  });
}
