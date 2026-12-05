import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_console_launch_plan.dart';

void main() {
  test('Gateway Console 地址兼容直连与 Relay 路径', () {
    final direct = GatewayConsoleLaunchPlan.fromConfig(
      const AuthConfig(
        baseUrl: 'http://192.0.2.142:8787',
        username: 'alice',
        token: 'direct-token',
      ),
    );
    final relay = GatewayConsoleLaunchPlan.fromConfig(
      const AuthConfig(
        baseUrl: 'https://relay.rcodex.org/gw-1234567890abcdef',
        username: 'alice',
        token: 'relay-token',
      ),
    );

    expect(direct.consoleUri.toString(), 'http://192.0.2.142:8787/console');
    expect(
      relay.consoleUri.toString(),
      'https://relay.rcodex.org/gw-1234567890abcdef/console',
    );
    expect(direct.consoleUri.query, isEmpty);
    expect(relay.consoleUri.query, isEmpty);
  });

  test('自动登录脚本按 Gateway 域保存 token 且不把凭证放进 URL', () {
    const token = 'secret"\nvalue';
    final plan = GatewayConsoleLaunchPlan.fromConfig(
      const AuthConfig(
        baseUrl: 'https://gateway.example.com',
        username: 'alice',
        token: token,
      ),
    );

    expect(plan.consoleUri.toString(), 'https://gateway.example.com/console');
    expect(plan.consoleUri.toString(), isNot(contains(token)));
    expect(plan.bootstrapScript, contains(jsonEncode(token)));
    expect(plan.bootstrapScript, contains('rcodexConsoleToken:'));
    expect(plan.bootstrapScript, contains('window.location.origin'));
    expect(plan.bootstrapScript, contains('window.localStorage.setItem'));
    expect(plan.bootstrapScript, contains('window.location.reload()'));
  });

  test('页面导航仅允许当前 Gateway、内嵌页面和同源 Blob', () {
    final direct = GatewayConsoleNavigationPolicy(
      Uri.parse('http://192.0.2.142:8787/console'),
    );
    final relay = GatewayConsoleNavigationPolicy(
      Uri.parse('https://relay.rcodex.org/gw-1234567890abcdef/console'),
    );

    expect(direct.allows('http://192.0.2.142:8787/console'), isTrue);
    expect(direct.allows('http://192.0.2.142:8787/healthz'), isTrue);
    expect(direct.allows('blob:http://192.0.2.142:8787/asset-id'), isTrue);
    expect(direct.allows('data:text/html,<p>preview</p>'), isTrue);
    expect(direct.allows('about:blank'), isTrue);
    expect(direct.allows('https://example.com/console'), isFalse);

    expect(
      relay.allows(
        'https://relay.rcodex.org/gw-1234567890abcdef/console/sessions',
      ),
      isTrue,
    );
    expect(
      relay.allows('https://relay.rcodex.org/gw-fedcba0987654321/console'),
      isFalse,
    );
  });
}
