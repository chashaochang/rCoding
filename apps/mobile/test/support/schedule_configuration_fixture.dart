import 'package:remote_vibecoding_mobile/models/schedule_configuration.dart';
import 'package:remote_vibecoding_mobile/models/schedule_draft.dart';

Map<String, dynamic> draftJson({
  int revision = 0,
  String provider = 'a',
  String? status,
}) => {
  'id': 'draft',
  'sourceSessionId': 'source',
  'operation': 'create',
  'status': status ?? 'pending',
  'createdAt': '2026-10-20T00:00:00Z',
  'expiresAt': '2026-10-21T00:00:00Z',
  'confirmationToken': 'token-$revision',
  'configurationRevision': revision,
  'input': {
    'name': '每日简报',
    'description': '',
    'executionMode': 'assistant',
    'prompt': '整理新闻',
    'trigger': {
      'type': 'cron',
      'expression': '0 8 * * *',
      'timezone': 'Asia/Shanghai',
    },
    'providerConfigId': provider,
    'providerDisplayName': '服务 ${provider.toUpperCase()}',
    'model': '${provider}1',
    'reasoningEffort': 'high',
    'notificationMode': 'channels',
    'notificationChannelIds': ['wx'],
    'notificationChannels': [
      {'id': 'wx', 'name': '我的微信', 'type': 'ilink'},
    ],
  },
};
Map<String, dynamic> optionsJson() => {
  'providers': [
    for (final p in ['a', 'b'])
      {
        'provider': 'codex',
        'providerType': 'openai-compatible',
        'providerConfigId': p,
        'label': '服务 ${p.toUpperCase()}',
        'defaultModel': '${p}1',
        'enabled': true,
        'models': [
          {
            'id': '${p}1',
            'label': '${p}1',
            'supportedReasoningEfforts': ['high'],
          },
        ],
      },
  ],
  'channels': [
    {
      'id': 'wx',
      'name': '我的微信',
      'enabled': true,
      'status': 'connected',
      'recipientConfigured': true,
    },
    {
      'id': 'fs',
      'name': '飞书日报',
      'enabled': true,
      'status': 'connected',
      'recipientConfigured': true,
    },
  ],
};
ScheduleConfigurationData data({int? version}) => ScheduleConfigurationData(
  options: ScheduleConfigurationOptionsModel.fromJson(optionsJson()),
  input: ScheduleDraftModel.fromJson(draftJson()).input!,
  expectedVersion: version,
);
