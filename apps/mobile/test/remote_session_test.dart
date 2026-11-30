import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';

void main() {
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  test('恢复失败说明使用 Provider 显示名', () {
    final session = RemoteSessionModel.fromJson({
      ..._sessionJson,
      'provider': 'deepseek-harness',
      'providerDisplayName': '我的 DSH',
      'resumeStatus': 'resume-failed',
      'resumeFailureReason': '会话不存在',
    });

    expect(session.resumeDescription, '我的 DSH 会话恢复失败：会话不存在');
  });

  test('未知 Provider 使用 AI 助手作为中性名称', () {
    final session = RemoteSessionModel.fromJson({
      ..._sessionJson,
      'provider': 'future-provider',
      'resumeStatus': 'missing-thread',
    });

    expect(session.providerLabel, 'AI 助手');
    expect(session.resumeDescription, 'AI 助手会话已失效，当前只能回看历史记录。');
  });

  test('Provider 恢复说明支持英文', () {
    AppText.setLocalePreset(AppLocalePreset.en);
    final session = RemoteSessionModel.fromJson({
      ..._sessionJson,
      'provider': 'claude-code',
      'resumeStatus': 'resume-failed',
    });

    expect(
      session.resumeDescription,
      'Failed to resume the Claude Code session. You can only review history.',
    );
  });
}

const _sessionJson = <String, dynamic>{
  'id': 'session-1',
  'provider': 'codex',
  'title': '测试会话',
  'workspacePath': '/tmp',
  'status': 'completed',
  'command': 'agent',
  'args': <String>[],
  'prompt': '测试',
  'createdAt': '2026-09-12T00:00:00.000Z',
  'lastUpdatedAt': '2026-09-12T00:00:01.000Z',
};
