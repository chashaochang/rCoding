import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/gateway_protocol_capabilities.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/models/session_summary.dart';
import 'package:remote_vibecoding_mobile/models/session_type.dart';
import 'package:remote_vibecoding_mobile/models/workspace_roots.dart';

void main() {
  test('会话模型保留具体 Provider 绑定并优先展示配置名称', () {
    final session = RemoteSessionModel.fromJson({
      'id': 'provider-session-1',
      'provider': 'pi-agent',
      'providerConfigId': 'provider-pi-1',
      'providerDisplayName': '内网 PI Agent',
      'workspacePath': '/data/project',
    });

    expect(session.providerConfigId, 'provider-pi-1');
    expect(session.providerDisplayName, '内网 PI Agent');
    expect(session.providerLabel, '内网 PI Agent');
    expect(session.toJson()['providerConfigId'], 'provider-pi-1');
    expect(session.toJson()['providerDisplayName'], '内网 PI Agent');

    expect(
      RemoteSessionModel.fromJson(const {'provider': 'pi-agent'}).providerLabel,
      'PI Agent',
    );
    expect(
      RemoteSessionModel.fromJson(const {
        'provider': 'deepseek-harness',
      }).providerLabel,
      'DeepSeek Harness',
    );
  });

  test('DeepSeek Harness 会话保留 Agent 模式和会话权限', () {
    final session = RemoteSessionModel.fromJson({
      'id': 'dsh-session-1',
      'provider': 'deepseek-harness',
      'providerConfigId': 'provider-dsh',
      'agentPreset': 'cordis',
      'agentPresetName': '创造模式',
      'permissionMode': 'full',
      'workspacePath': '/data/project',
    });

    expect(session.agentPreset, 'cordis');
    expect(session.agentPresetName, '创造模式');
    expect(session.permissionMode, 'full');
    expect(session.permissionModeLabel, '完全访问');
    expect(session.toJson()['agentPreset'], 'cordis');
    expect(session.toJson()['agentPresetName'], '创造模式');
    expect(session.toJson()['permissionMode'], 'full');
  });

  test('日常助手会话模型保留类型且不恢复研发权限', () {
    final session = RemoteSessionModel.fromJson({
      'id': 'assistant-1',
      'sessionType': 'assistant',
      'provider': 'codex',
      'title': '今天有什么新闻',
      'status': 'completed',
      'command': 'codex app-server',
      'args': const [],
      'prompt': '今天有什么新闻',
      'permissionMode': 'full',
      'createdAt': '2026-08-19T08:00:00Z',
      'lastUpdatedAt': '2026-08-19T08:01:00Z',
    });

    expect(session.sessionType, SessionType.assistant);
    expect(session.isAssistant, isTrue);
    expect(session.workspacePath, isEmpty);
    expect(session.permissionMode, isNull);
    expect(session.toJson()['sessionType'], 'assistant');
    expect(session.toJson(), isNot(contains('permissionMode')));

    final legacy = RemoteSessionModel.fromJson({
      'id': 'legacy-1',
      'provider': 'codex',
      'workspacePath': '/data/project',
    });
    expect(legacy.sessionType, SessionType.development);
    expect(legacy.isAssistant, isFalse);
  });

  test('协议能力解析日常助手支持状态并对缺失字段失败关闭', () {
    final supported = GatewayProtocolCapabilitiesModel.fromJson({
      'capabilities': {
        'assistantSessions': {
          'supported': true,
          'reason': null,
          'codexVersion': '0.147.0',
        },
      },
    });
    final missing = GatewayProtocolCapabilitiesModel.fromJson(const {});

    expect(supported.assistantSessions.supported, isTrue);
    expect(supported.assistantSessions.codexVersion, '0.147.0');
    expect(missing.assistantSessions.supported, isFalse);
    expect(missing.assistantSessions.reason, 'gateway_unsupported');
  });

  test('session summary model parses optional fields safely', () {
    final summary = SessionSummaryModel.fromJson({
      'sessionId': 's1',
      'status': 'running',
      'statusLabel': '执行中',
      'nextAction': '等待当前轮完成',
      'progressItems': [
        {
          'type': 'command',
          'label': '命令执行',
          'detail': 'flutter test',
          'timestamp': '2026-06-01T08:00:00Z',
        },
      ],
      'changedFilesCount': 2,
      'insertions': 10,
      'deletions': 3,
      'hasLargeDiff': true,
      'pendingApprovalCount': 1,
      'pendingInputCount': 0,
      'updatedAt': '2026-06-01T08:01:00Z',
    });

    expect(summary.sessionId, 's1');
    expect(summary.changedFilesCount, 2);
    expect(summary.latestCommand, isNull);
    expect(summary.progressItems.single.detail, 'flutter test');
  });

  test('session summary localizes fixed gateway labels in English', () {
    AppText.setLocalePreset(AppLocalePreset.en);
    addTearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

    final summary = SessionSummaryModel.fromJson({
      'sessionId': 's1',
      'status': 'running',
      'statusLabel': '执行中',
      'nextAction': '先处理 2 个授权请求',
      'progressItems': [
        {
          'type': 'change',
          'label': '代码变更',
          'detail': '本轮生成了文件改动，可到文件 > 改动查看',
          'timestamp': '2026-06-01T08:00:00Z',
        },
        {
          'type': 'command',
          'label': '命令执行',
          'detail': 'flutter test，退出码 1',
          'timestamp': '2026-06-01T08:00:30Z',
        },
      ],
      'changedFilesCount': 2,
      'insertions': 10,
      'deletions': 3,
      'pendingApprovalCount': 2,
      'pendingInputCount': 0,
    });

    expect(summary.statusLabel, 'Running');
    expect(summary.nextAction, 'Handle 2 authorization request(s) first');
    expect(summary.progressItems.first.label, 'Code changes');
    expect(
      summary.progressItems.first.detail,
      'This turn generated file changes. Review them under Files > Changes.',
    );
    expect(summary.progressItems.last.label, 'Command execution');
    expect(summary.progressItems.last.detail, 'flutter test, exit 1');
  });

  test(
    'session changes and diff chunk models parse compact gateway payloads',
    () {
      final changes = SessionChangesSummaryModel.fromJson({
        'files': [
          {
            'path': 'lib/main.dart',
            'status': 'modified',
            'insertions': 4,
            'deletions': 1,
            'hasLargeDiff': false,
            'summary': '4 增 / 1 删',
            'updatedAt': '2026-06-01T08:01:00Z',
          },
        ],
        'changedFilesCount': 1,
        'insertions': 4,
        'deletions': 1,
        'hasLargeDiff': false,
      });
      final diff = SessionFileDiffChunkModel.fromJson({
        'path': 'lib/main.dart',
        'diff': '+hello',
        'cursor': 0,
        'nextCursor': 300,
        'truncated': true,
        'maxLines': 300,
      });

      expect(changes.files.single.path, 'lib/main.dart');
      expect(changes.insertions, 4);
      expect(diff.nextCursor, 300);
      expect(diff.truncated, isTrue);
    },
  );

  test('timeline page parses bounded turn file summaries', () {
    final page = AgentTimelinePage.fromJson({
      'items': const [],
      'turnFileCounts': {'turn-1': 35, 'turn-count-only': 2},
      'turnFileChanges': {
        'turn-1': {
          'files': [
            {
              'path': 'apps/mobile/lib/main.dart',
              'status': 'modified',
              'insertions': 8,
              'deletions': 3,
              'updatedAt': '2026-09-29T08:00:00Z',
            },
            {'path': '', 'status': 'modified'},
          ],
          'totalCount': 35,
          'truncated': true,
        },
      },
    });

    expect(page.turnFileCounts['turn-1'], 35);
    expect(page.turnFileCounts['turn-count-only'], 2);
    expect(page.turnFileChanges['turn-1']!.files, hasLength(1));
    expect(
      page.turnFileChanges['turn-1']!.files.single.path,
      'apps/mobile/lib/main.dart',
    );
    expect(page.turnFileChanges['turn-1']!.totalCount, 35);
    expect(page.turnFileChanges['turn-1']!.truncated, isTrue);
  });

  test('workspace roots model filters blanks and falls back safely', () {
    final roots = WorkspaceRootsModel.fromJson({
      'roots': [' /data/project ', '', '/home/developer/work'],
      'defaultRoot': '',
    });

    expect(roots.roots, ['/data/project', '/home/developer/work']);
    expect(roots.defaultRoot, '/data/project');

    final fallback = WorkspaceRootsModel.fromJson({'roots': []});
    expect(fallback.roots, isEmpty);
    expect(fallback.defaultRoot, '/data');
  });
}
