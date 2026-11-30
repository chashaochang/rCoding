import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/antigravity_account_panel.dart';

void main() {
  testWidgets('Antigravity 账号面板支持发起登录、回填授权码、切换账号与退出', (tester) async {
    final api = _FakeAntigravityAccountApi();
    final repo = AgentProviderRepository(api: api);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: AntigravityAccountPanel(
              config: _config,
              providerId: 'agy-1',
              repository: repo,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('使用 Google 账号登录 Antigravity CLI。'), findsOneWidget);
    expect(find.text('登录 Google 账号'), findsOneWidget);

    await tester.tap(find.byKey(const Key('antigravity-account-login-btn')));
    await tester.pumpAndSettle();

    expect(find.text('打开授权页面'), findsOneWidget);
    expect(find.text('复制授权链接'), findsOneWidget);
    expect(find.byKey(const Key('antigravity-account-code-field')), findsOneWidget);

    await tester.enterText(
      find.byKey(const Key('antigravity-account-code-field')),
      'auth-code-xyz',
    );
    await tester.tap(find.byKey(const Key('antigravity-account-submit-btn')));
    await tester.pumpAndSettle();

    expect(
      find.text('Antigravity 账号已登录 · Google AI Pro · v1.5.20'),
      findsOneWidget,
    );
    expect(find.text('切换账号'), findsOneWidget);
    expect(find.text('退出账号'), findsOneWidget);
    expect(api.submittedCodes, ['login-1:auth-code-xyz']);

    await tester.enterText(
      find.byKey(const Key('antigravity-account-label-field')),
      '个人 Pro 号',
    );
    await tester.tap(find.byKey(const Key('antigravity-account-save-label-btn')));
    await tester.pumpAndSettle();
    expect(find.text('账号备注已保存'), findsOneWidget);
    expect(api.accountLabel, '个人 Pro 号');

    await tester.tap(find.byKey(const Key('antigravity-account-logout-btn')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('退出'));
    await tester.pumpAndSettle();

    expect(find.text('使用 Google 账号登录 Antigravity CLI。'), findsOneWidget);
    expect(api.logoutCalls, 1);
  });

  testWidgets('Antigravity 停用时禁用登录并展示提示', (tester) async {
    final api = _FakeAntigravityAccountApi();
    final repo = AgentProviderRepository(api: api);

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: AntigravityAccountPanel(
            config: _config,
            providerId: 'agy-1',
            repository: repo,
            providerEnabled: false,
            pendingEnableSave: true,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('启用设置尚未保存，请先点击下方“保存”后再登录。'), findsOneWidget);
    expect(api.statusCalls, 0);
    final loginBtn = tester.widget<FilledButton>(
      find.byKey(const Key('antigravity-account-login-btn')),
    );
    expect(loginBtn.onPressed, isNull);
  });
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

class _FakeAntigravityAccountApi extends GatewayApi {
  bool loggedIn = false;
  int statusCalls = 0;
  int logoutCalls = 0;
  String? accountLabel;
  final List<String> submittedCodes = [];

  @override
  Future<Map<String, dynamic>> fetchAntigravityAccount(
    AuthConfig config,
    String providerId, {
    bool forceRefresh = false,
  }) async {
    statusCalls += 1;
    return {
      'installed': true,
      'loggedIn': loggedIn,
      'version': '1.5.20',
      if (loggedIn) 'tierName': 'Google AI Pro',
      if (loggedIn && accountLabel != null) 'accountLabel': accountLabel,
    };
  }

  @override
  Future<Map<String, dynamic>> startAntigravityLogin(
    AuthConfig config,
    String providerId,
  ) async {
    return {
      'loginId': 'login-1',
      'verificationUrl': 'https://accounts.google.com/o/oauth2/auth?state=ok',
      'expiresAt': '2026-11-30T09:00:00.000Z',
    };
  }

  @override
  Future<Map<String, dynamic>> submitAntigravityLoginCode(
    AuthConfig config,
    String providerId,
    String loginId,
    String code,
  ) async {
    submittedCodes.add('$loginId:$code');
    loggedIn = true;
    return {'ok': true, 'loggedIn': true};
  }

  @override
  Future<void> cancelAntigravityLogin(
    AuthConfig config,
    String providerId, {
    String? loginId,
  }) async {}

  @override
  Future<void> logoutAntigravityAccount(
    AuthConfig config,
    String providerId,
  ) async {
    logoutCalls += 1;
    loggedIn = false;
    accountLabel = null;
  }

  @override
  Future<Map<String, dynamic>> updateAntigravityAccountLabel(
    AuthConfig config,
    String providerId,
    String label,
  ) async {
    accountLabel = label.trim().isEmpty ? null : label.trim();
    return {'ok': true, if (accountLabel != null) 'accountLabel': accountLabel};
  }
}
