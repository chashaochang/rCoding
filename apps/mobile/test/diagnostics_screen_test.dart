import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';
import 'package:remote_vibecoding_mobile/screens/diagnostics_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_quality.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';

void main() {
  tearDown(AppToast.dismiss);
  testWidgets('首次加载失败仍能查看本机连接记录，摘要确认后才复制', (tester) async {
    final quality = GatewayConnectionQuality();
    addTearDown(quality.dispose);
    quality.recordTransportFailure(_config);
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String;
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(
          config: _config,
          connectionLabel: '未连接',
          lastRefreshAt: null,
          gatewayApi: _UnavailableDiagnosticsApi(),
          connectionQuality: quality,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('当前无法读取网关诊断信息'), findsOneWidget);
    expect(find.text('连接质量'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('diagnostics-copy-summary')));
    await tester.pumpAndSettle();
    expect(find.text('诊断摘要（已脱敏）'), findsOneWidget);
    expect(copied, isNull);
    await tester.tap(find.text('取消'));
    await tester.pumpAndSettle();
    expect(copied, isNull);
    await tester.tap(find.byKey(const ValueKey('diagnostics-copy-summary')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('复制摘要'));
    await tester.pumpAndSettle();
    expect(copied, contains('network_error'));
    expect(copied, isNot(contains(_config.baseUrl)));
    expect(copied, isNot(contains(_config.username)));
    expect(copied, isNot(contains(_config.token)));
    expect(find.text('诊断摘要已复制'), findsOneWidget);
    await tester.pump(AppToast.defaultDuration);
    await tester.pumpAndSettle();
    expect(find.text('诊断摘要已复制'), findsNothing);
  });

  testWidgets('刷新失败保留上次诊断快照并标明旧数据', (tester) async {
    final api = _ChangingDiagnosticsApi();
    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(
          config: _config,
          connectionLabel: '已连接',
          lastRefreshAt: null,
          gatewayApi: api,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('rCoding Gateway'), findsOneWidget);
    api.fail = true;
    await tester.tap(find.byIcon(Icons.refresh));
    await tester.pumpAndSettle();
    expect(find.text('rCoding Gateway'), findsOneWidget);
    expect(find.text('刷新失败，当前显示上次读取的数据。'), findsOneWidget);
  });
  test('统一 Provider 诊断最多解析 65 项且不回退旧字段', () {
    final diagnostics = DiagnosticsInfoModel.fromJson({
      ..._baseJson,
      'agentProviders': {
        'items': [
          for (var index = 0; index < 70; index += 1)
            {
              'providerConfigId': 'provider-$index',
              'type': index == 0 ? 'deepseek-harness' : 'pi-agent',
              'sessionProvider': index == 0 ? 'deepseek-harness' : 'pi-agent',
              'displayName': index == 0 ? '我的 DSH' : 'PI $index',
              'enabled': true,
              'configured': true,
              'status': index == 0 ? 'ready' : 'on-demand',
              'capabilities': {
                'sessionTypes': ['development'],
                'actions': {'interrupt': true, 'rebuild': true},
                'runtimeConfig': {
                  'model': true,
                  'permissionModes': index == 0 ? ['ask', 'full'] : [],
                },
                'features': {'diagnostics': true},
              },
            },
        ],
        'codex': {'command': 'legacy-codex', 'appServerPort': 8899},
        'claudeCode': {'enabled': true, 'available': true},
      },
    });

    expect(diagnostics.agentProviders.items, hasLength(65));
    expect(diagnostics.agentProviders.items.first.displayName, '我的 DSH');
    expect(
      diagnostics
          .agentProviders
          .items
          .first
          .capabilities
          .runtimeConfig
          .permissionModes,
      ['ask', 'full'],
    );
    expect(
      diagnostics.agentProviders.items.any(
        (item) => item.displayName == 'Codex',
      ),
      isFalse,
    );
  });

  test('统一 Provider 诊断缺少 items 时拒绝旧响应', () {
    expect(
      () => DiagnosticsInfoModel.fromJson({
        ..._baseJson,
        'agentProviders': {
          'codex': {'command': 'codex', 'appServerPort': 8899},
          'claudeCode': {'enabled': true, 'available': false, 'error': '未找到命令'},
        },
      }),
      throwsA(isA<FormatException>()),
    );
  });

  testWidgets('诊断页面展示所有统一 Provider 的用户可读状态', (tester) async {
    final diagnostics = DiagnosticsInfoModel.fromJson({
      ..._baseJson,
      'agentProviders': {
        'items': [
          {
            'providerConfigId': 'provider-dsh',
            'type': 'deepseek-harness',
            'sessionProvider': 'deepseek-harness',
            'displayName': '我的 DSH',
            'enabled': true,
            'configured': true,
            'status': 'ready',
          },
          {
            'providerConfigId': 'provider-pi',
            'type': 'pi-agent',
            'sessionProvider': 'pi-agent',
            'displayName': 'PI Agent',
            'enabled': true,
            'configured': true,
            'status': 'on-demand',
          },
        ],
      },
    });

    await tester.pumpWidget(
      MaterialApp(
        home: DiagnosticsScreen(
          config: _config,
          connectionLabel: '已连接',
          lastRefreshAt: DateTime.utc(2026, 9, 12),
          gatewayApi: _DiagnosticsGatewayApi(diagnostics),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('我的 DSH'), findsOneWidget);
    expect(find.text('配置完整'), findsOneWidget);
    expect(find.text('PI Agent'), findsOneWidget);
    expect(find.text('首次使用时准备'), findsOneWidget);
    expect(find.text('legacy-codex'), findsNothing);
  });
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

const _baseJson = <String, dynamic>{
  'gatewayName': 'rCoding Gateway',
  'gatewayVersion': '1.0.0',
  'timestamp': '2026-09-12T00:00:00.000Z',
  'allowedFilesystemRoots': <String>[],
  'sessionCount': 1,
  'runningCount': 0,
  'pendingApprovalCount': 0,
  'sessionRuntime': {
    'turnLock': {'lockedCount': 0, 'lockedSessionIds': <String>[]},
  },
};

class _DiagnosticsGatewayApi extends GatewayApi {
  const _DiagnosticsGatewayApi(this.diagnostics);

  final DiagnosticsInfoModel diagnostics;

  @override
  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    return diagnostics;
  }
}

class _UnavailableDiagnosticsApi extends GatewayApi {
  @override
  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    throw Exception('连接失败');
  }
}

class _ChangingDiagnosticsApi extends GatewayApi {
  bool fail = false;
  @override
  Future<DiagnosticsInfoModel> fetchDiagnostics(AuthConfig config) async {
    if (fail) throw Exception('连接失败');
    return DiagnosticsInfoModel.fromJson({
      ..._baseJson,
      'agentProviders': {'items': <Map<String, dynamic>>[]},
    });
  }
}
