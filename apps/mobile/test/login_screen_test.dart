import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/screens/login_screen.dart';
import 'package:remote_vibecoding_mobile/services/auth_service.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';

const _captchaSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="56" viewBox="0 0 180 56"><text x="20" y="36">3 + 4 = ?</text></svg>';

void main() {
  testWidgets('普通登录页展示品牌区与单一登录表面', (tester) async {
    await _pumpLoginScreen(tester, authService: _FakeAuthService());

    expect(find.byKey(const ValueKey('login-hero')), findsOneWidget);
    expect(find.byKey(const ValueKey('login-surface')), findsOneWidget);
    expect(find.text('rCoding'), findsOneWidget);
    expect(find.text('连接网关'), findsOneWidget);
  });

  testWidgets('登录页使用单一完整 Gateway 地址输入框', (tester) async {
    final authService = _FakeAuthService();

    await _pumpLoginScreen(tester, authService: authService);

    expect(find.widgetWithText(TextFormField, 'Gateway 地址'), findsOneWidget);
    expect(find.text('域名或 IP'), findsNothing);
    expect(find.text('端口'), findsNothing);
    expect(find.byType(SegmentedButton<String>), findsNothing);

    await tester.enterText(
      find.widgetWithText(TextFormField, '密码'),
      'password',
    );
    await tester.enterText(find.widgetWithText(TextFormField, '算术验证'), '7');
    await _tapLoginButton(tester);

    expect(authService.lastLoginBaseUrl, 'http://192.168.1.10:8787');
    expect(authService.lastCaptchaId, 'captcha-1');
    expect(authService.lastCaptchaAnswer, '7');
  });

  testWidgets('登录页输入框沿用圆角实体表面并保留聚焦提示', (tester) async {
    final authService = _FakeAuthService();

    await _pumpLoginScreen(tester, authService: authService);

    final addressField = tester.widget<TextField>(
      find.descendant(
        of: find.widgetWithText(TextFormField, 'Gateway 地址'),
        matching: find.byType(TextField),
      ),
    );
    expect(addressField.decoration?.enabledBorder, isA<OutlineInputBorder>());
    expect(addressField.decoration?.focusedBorder, isA<OutlineInputBorder>());
    expect(addressField.decoration?.filled, isTrue);
    expect(addressField.decoration?.enabledBorder?.borderSide, BorderSide.none);
  });

  testWidgets('登录页支持普通 HTTPS 域名直连', (tester) async {
    final authService = _FakeAuthService();

    await _pumpLoginScreen(tester, authService: authService);

    await tester.enterText(
      find.widgetWithText(TextFormField, 'Gateway 地址'),
      'https://code.rcodex.org',
    );
    await _waitForCaptchaReload(tester);
    await tester.enterText(
      find.widgetWithText(TextFormField, '密码'),
      'password',
    );
    await tester.enterText(find.widgetWithText(TextFormField, '算术验证'), '7');
    await _tapLoginButton(tester);

    expect(authService.lastLoginBaseUrl, 'https://code.rcodex.org');
  });

  testWidgets('登录页支持带端口的域名直连', (tester) async {
    final authService = _FakeAuthService();

    await _pumpLoginScreen(tester, authService: authService);

    await tester.enterText(
      find.widgetWithText(TextFormField, 'Gateway 地址'),
      'https://code.rcodex.org:8443',
    );
    await _waitForCaptchaReload(tester);
    await tester.enterText(
      find.widgetWithText(TextFormField, '密码'),
      'password',
    );
    await tester.enterText(find.widgetWithText(TextFormField, '算术验证'), '7');
    await _tapLoginButton(tester);

    expect(authService.lastLoginBaseUrl, 'https://code.rcodex.org:8443');
  });

  testWidgets('登录页完整 Relay 地址不会丢失 Gateway ID', (tester) async {
    final authService = _FakeAuthService();

    await _pumpLoginScreen(tester, authService: authService);

    await tester.enterText(
      find.widgetWithText(TextFormField, 'Gateway 地址'),
      'https://relay.rcodex.org/gw-1234567890abcdef',
    );
    await _waitForCaptchaReload(tester);
    await tester.enterText(
      find.widgetWithText(TextFormField, '密码'),
      'password',
    );
    await tester.enterText(find.widgetWithText(TextFormField, '算术验证'), '7');
    await _tapLoginButton(tester);

    expect(
      authService.lastCaptchaBaseUrl,
      'https://relay.rcodex.org/gw-1234567890abcdef',
    );
    expect(
      authService.lastLoginBaseUrl,
      'https://relay.rcodex.org/gw-1234567890abcdef',
    );
  });

  testWidgets('登录页为无协议 Relay 地址自动补充 HTTPS', (tester) async {
    final authService = _FakeAuthService();

    await _pumpLoginScreen(tester, authService: authService);

    await tester.enterText(
      find.widgetWithText(TextFormField, 'Gateway 地址'),
      'relay.rcodex.org/gw-1234567890abcdef',
    );
    await _waitForCaptchaReload(tester);
    await tester.enterText(
      find.widgetWithText(TextFormField, '密码'),
      'password',
    );
    await tester.enterText(find.widgetWithText(TextFormField, '算术验证'), '7');
    await _tapLoginButton(tester);

    expect(
      authService.lastLoginBaseUrl,
      'https://relay.rcodex.org/gw-1234567890abcdef',
    );
  });

  testWidgets('登录失败后会刷新一次性验证码', (tester) async {
    final authService = _FakeAuthService(shouldFailLogin: true);

    await _pumpLoginScreen(tester, authService: authService);

    await tester.enterText(
      find.widgetWithText(TextFormField, '密码'),
      'wrong-password',
    );
    await tester.enterText(find.widgetWithText(TextFormField, '算术验证'), '7');
    await _tapLoginButton(tester);

    expect(authService.fetchCaptchaCount, 2);
    expect(find.text('账号或密码错误'), findsOneWidget);
  });

  testWidgets('添加空间登录可只返回认证结果而不覆盖当前配置', (tester) async {
    final authService = _FakeAuthService();
    final storageService = _FakeStorageService();
    AuthConfig? result;

    await _pumpLoginScreen(
      tester,
      authService: authService,
      storageService: storageService,
      persistAuthConfig: false,
      onLoginSuccess: (config) => result = config,
    );
    await tester.enterText(
      find.widgetWithText(TextFormField, '密码'),
      'password',
    );
    await tester.enterText(find.widgetWithText(TextFormField, '算术验证'), '7');
    await _tapLoginButton(tester);

    expect(result, isNotNull);
    expect(storageService.savedConfigs, isEmpty);
  });

  testWidgets('添加空间手动登录使用设置流程样式', (tester) async {
    await _pumpLoginScreen(
      tester,
      authService: _FakeAuthService(),
      persistAuthConfig: false,
      settingsFlow: true,
    );

    expect(find.text('手动登录 Gateway'), findsOneWidget);
    expect(find.byType(SettingsSectionLabel), findsOneWidget);
    expect(find.byType(SettingsNotice), findsOneWidget);
    expect(find.byKey(const ValueKey('login-hero')), findsNothing);
    expect(find.byKey(const ValueKey('login-surface')), findsOneWidget);
  });
}

Future<void> _pumpLoginScreen(
  WidgetTester tester, {
  required _FakeAuthService authService,
  _FakeStorageService? storageService,
  bool persistAuthConfig = true,
  bool settingsFlow = false,
  ValueChanged<AuthConfig>? onLoginSuccess,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      home: LoginScreen(
        storageService: storageService ?? _FakeStorageService(),
        authService: authService,
        persistAuthConfig: persistAuthConfig,
        settingsFlow: settingsFlow,
        onLoginSuccess: onLoginSuccess ?? (_) {},
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _tapLoginButton(WidgetTester tester) async {
  final loginButton = find.text('登录并进入');
  await tester.ensureVisible(loginButton);
  await tester.pumpAndSettle();
  await tester.tap(loginButton);
  await tester.pumpAndSettle();
}

Future<void> _waitForCaptchaReload(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 500));
  await tester.pumpAndSettle();
}

class _FakeAuthService extends AuthService {
  _FakeAuthService({this.shouldFailLogin = false});

  final bool shouldFailLogin;
  String? lastLoginBaseUrl;
  String? lastCaptchaBaseUrl;
  String? lastCaptchaId;
  String? lastCaptchaAnswer;
  int fetchCaptchaCount = 0;

  @override
  Future<AuthCaptchaChallenge> fetchCaptcha(String baseUrl) async {
    fetchCaptchaCount += 1;
    lastCaptchaBaseUrl = baseUrl;
    return AuthCaptchaChallenge(
      captchaId: 'captcha-$fetchCaptchaCount',
      imageSvg: _captchaSvg,
      expiresInSeconds: 120,
    );
  }

  @override
  Future<AuthConfig> login({
    required String baseUrl,
    required String username,
    required String password,
    required String captchaId,
    required String captchaAnswer,
  }) async {
    lastLoginBaseUrl = baseUrl;
    lastCaptchaId = captchaId;
    lastCaptchaAnswer = captchaAnswer;
    if (shouldFailLogin) {
      throw Exception('账号或密码错误');
    }
    return AuthConfig(baseUrl: baseUrl, username: username, token: 'token');
  }
}

class _FakeStorageService extends LocalStorageService {
  final List<AuthConfig> savedConfigs = [];

  @override
  Future<void> saveAuthConfig(AuthConfig config) async {
    savedConfigs.add(config);
  }
}
