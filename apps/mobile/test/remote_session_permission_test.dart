import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_provider_capabilities.dart';

void main() {
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  test('旧 Codex 会话默认请求批准并可序列化权限模式', () {
    final session = RemoteSessionModel.fromJson(_sessionJson());

    expect(session.permissionMode, 'ask');
    expect(session.permissionModeLabel, '请求批准');
    expect(session.toJson()['permissionMode'], 'ask');
  });

  test('未知权限模式回退请求批准且英文标签正确', () {
    final session = RemoteSessionModel.fromJson({
      ..._sessionJson(),
      'permissionMode': 'unknown',
    });

    expect(session.permissionMode, 'ask');
    AppText.setLocalePreset(AppLocalePreset.en);
    expect(session.permissionModeLabel, 'Ask for approval');
  });

  test('Codex、DeepSeek Harness 和 Antigravity 支持会话权限', () {
    expect(supportsSessionPermission('codex'), isTrue);
    expect(supportsSessionPermission('deepseek-harness'), isTrue);
    expect(supportsSessionPermission('antigravity'), isTrue);
    expect(supportsSessionPermission('claude-code'), isFalse);
    expect(supportsSessionPermission('pi-agent'), isFalse);
  });

  test('权限能力入口按 Provider 返回允许模式', () {
    expect(sessionPermissionModesForProvider('codex'), ['ask', 'auto', 'full']);
    expect(sessionPermissionModesForProvider('antigravity'), [
      'ask',
      'auto',
      'full',
    ]);
    expect(sessionPermissionModesForProvider('deepseek-harness'), [
      'ask',
      'full',
    ]);
    expect(sessionPermissionModesForProvider('pi-agent'), isEmpty);
  });

  test('Antigravity 会话保留完全访问权限模式且序列化不丢失', () {
    final session = RemoteSessionModel.fromJson({
      ..._sessionJson(),
      'provider': 'antigravity',
      'permissionMode': 'full',
    });

    expect(session.permissionMode, 'full');
    expect(session.permissionModeLabel, '完全访问');
    expect(session.toJson()['permissionMode'], 'full');
  });

  test('服务端明确下发合法权限模式时，即使本地兜底未开启也完整保留', () {
    final session = RemoteSessionModel.fromJson({
      ..._sessionJson(),
      'provider': 'future-provider',
      'permissionMode': 'full',
    });

    expect(session.permissionMode, 'full');
    expect(session.toJson()['permissionMode'], 'full');
  });

  test('DeepSeek Harness 权限缺失时默认请求批准', () {
    final session = RemoteSessionModel.fromJson({
      ..._sessionJson(),
      'provider': 'deepseek-harness',
    });

    expect(session.permissionMode, 'ask');
    expect(session.permissionModeLabel, '请求批准');
  });
}

Map<String, dynamic> _sessionJson() {
  return {
    'id': 'session-1',
    'provider': 'codex',
    'title': '测试会话',
    'workspacePath': '/tmp',
    'status': 'completed',
    'command': 'codex app-server',
    'args': const <String>[],
    'prompt': '测试',
    'createdAt': '2026-08-13T00:00:00.000Z',
    'lastUpdatedAt': '2026-08-13T00:00:01.000Z',
  };
}
