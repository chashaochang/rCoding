import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/codex_account_usage.dart';
import 'package:remote_vibecoding_mobile/models/provider_usage.dart';
import 'package:remote_vibecoding_mobile/screens/codex_account_usage_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('账号额度模型解析多窗口和可选摘要', () {
    final usage = CodexAccountUsageModel.fromJson({
      'supported': true,
      'accountType': 'chatgpt',
      'planType': 'pro',
      'requiresOpenaiAuth': true,
      'rateLimits': [
        {
          'id': 'codex',
          'name': 'Codex',
          'primary': {
            'usedPercent': 72,
            'windowDurationMins': 10080,
            'resetsAt': 1800000000,
          },
          'secondary': {'usedPercent': 12, 'windowDurationMins': 300},
        },
      ],
      'summary': {'lifetimeTokens': 12345, 'currentStreakDays': 8},
      'dailyUsage': [
        {'startDate': '2026-08-12', 'tokens': 654},
      ],
      'fetchedAt': '2026-08-12T08:00:00.000Z',
    });

    expect(usage.rateLimits.single.primary?.usedPercent, 72);
    expect(usage.rateLimits.single.secondary?.windowDurationMins, 300);
    expect(usage.summary.lifetimeTokens, 12345);
    expect(usage.summary.peakDailyTokens, isNull);
  });

  testWidgets('账号额度页展示窗口和摘要，刷新失败保留旧数据', (tester) async {
    final api = _FakeAccountUsageApi();
    await _pump(tester, api);

    expect(find.text('ChatGPT'), findsOneWidget);
    expect(find.text('Pro'), findsNWidgets(2));
    expect(find.text('72%'), findsOneWidget);
    expect(find.text('累计 Token'), findsOneWidget);
    expect(find.text('12.3K'), findsOneWidget);
    expect(find.text('单日峰值'), findsNothing);

    api.failRefresh = true;
    await tester.tap(find.byTooltip('刷新'));
    await tester.pumpAndSettle();

    expect(find.text('72%'), findsOneWidget);
    expect(find.text('额度刷新失败'), findsOneWidget);
  });

  testWidgets('官方额度和 Provider 有限额度同时展示', (tester) async {
    final api = _FakeAccountUsageApi(providerSupported: true);
    await _pump(tester, api);

    expect(find.text('Codex 账号'), findsOneWidget);
    expect(find.text('Provider 可用额度'), findsOneWidget);
    expect(find.text('NewAPI Main'), findsOneWidget);
    expect(find.text(r'$120.50'), findsOneWidget);
    expect(find.text(r'$20.25'), findsOneWidget);
    expect(find.text(r'$100.25'), findsOneWidget);
  });

  testWidgets('官方不支持时仍展示 Provider 不限额和已用量', (tester) async {
    final api = _FakeAccountUsageApi(
      supported: false,
      providerSupported: true,
      providerUnlimited: true,
    );
    await _pump(tester, api);

    expect(find.text('Provider 可用额度'), findsOneWidget);
    expect(find.text('不限额'), findsOneWidget);
    expect(find.text(r'$19,041.08'), findsOneWidget);
    expect(find.text('剩余'), findsNothing);
    expect(find.text('当前认证方式不提供额度信息'), findsNothing);
  });

  testWidgets('两个来源都不支持时展示明确降级状态', (tester) async {
    final api = _FakeAccountUsageApi(supported: false);
    await _pump(tester, api);

    expect(find.text('当前认证方式不提供额度信息'), findsOneWidget);
    expect(find.text('当前 Provider 暂不支持额度查询。'), findsOneWidget);
    expect(find.text('额度窗口'), findsNothing);
  });

  testWidgets('Provider 刷新失败保留旧额度，窄屏长名称不溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 760);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final api = _FakeAccountUsageApi(
      supported: false,
      providerSupported: true,
      providerName: 'NewAPI Provider With A Very Long Display Name',
    );
    await _pump(tester, api);
    expect(tester.takeException(), isNull);

    api.failProviderRefresh = true;
    await tester.tap(find.byTooltip('刷新'));
    await tester.pumpAndSettle();

    expect(find.text(r'$120.50'), findsOneWidget);
    expect(find.text('Provider 额度刷新失败'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

Future<void> _pump(WidgetTester tester, _FakeAccountUsageApi api) async {
  await tester.pumpWidget(
    MaterialApp(
      home: CodexAccountUsageScreen(config: _config, gatewayApi: api),
    ),
  );
  await tester.pumpAndSettle();
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

class _FakeAccountUsageApi extends GatewayApi {
  _FakeAccountUsageApi({
    this.supported = true,
    this.providerSupported = false,
    this.providerUnlimited = false,
    this.providerName = 'NewAPI Main',
  });

  final bool supported;
  final bool providerSupported;
  final bool providerUnlimited;
  final String providerName;
  bool failRefresh = false;
  bool failProviderRefresh = false;

  @override
  Future<CodexAccountUsageModel> fetchCodexAccountUsage(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    if (refresh && failRefresh) throw Exception('额度刷新失败');
    return CodexAccountUsageModel(
      supported: supported,
      accountType: supported ? 'chatgpt' : 'apiKey',
      planType: supported ? 'pro' : null,
      requiresOpenaiAuth: false,
      rateLimits: supported
          ? [
              CodexRateLimitModel(
                id: 'codex',
                name: 'Codex',
                planType: 'pro',
                primary: CodexRateLimitWindowModel(
                  usedPercent: 72,
                  windowDurationMins: 10080,
                  resetsAt:
                      DateTime.now()
                          .add(const Duration(days: 2))
                          .millisecondsSinceEpoch ~/
                      1000,
                ),
              ),
            ]
          : const [],
      summary: supported
          ? const CodexAccountUsageSummaryModel(
              lifetimeTokens: 12345,
              currentStreakDays: 8,
            )
          : const CodexAccountUsageSummaryModel(),
      dailyUsage: const [],
      fetchedAt: DateTime(2026, 8, 12, 16),
    );
  }

  @override
  Future<ProviderUsageModel> fetchProviderUsage(
    AuthConfig config, {
    bool refresh = false,
  }) async {
    if (refresh && failProviderRefresh) {
      throw Exception('Provider 额度刷新失败');
    }
    return ProviderUsageModel(
      supported: providerSupported,
      source: providerSupported ? 'newapi' : null,
      scope: providerSupported ? 'provider_key' : null,
      providerName: providerName,
      unit: ProviderUsageUnit.usd,
      unitSymbol: r'$',
      unlimited: providerUnlimited,
      limit: providerSupported && !providerUnlimited ? 120.5 : null,
      used: providerSupported
          ? providerUnlimited
                ? 19041.080288
                : 20.25
          : null,
      remaining: providerSupported && !providerUnlimited ? 100.25 : null,
      fetchedAt: DateTime(2026, 8, 12, 16),
    );
  }
}
