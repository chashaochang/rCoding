import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_connection_qr.dart';

void main() {
  test('解析只包含主地址和票据的短 Gateway 登录二维码', () {
    final payload = GatewayConnectionQrPayload.parse(
      'rcodex-gateway://login?baseUrl=https%3A%2F%2Frelay.rcodex.org%2Fgw-1234567890abcdef&pairingToken=pairing-token',
    );

    expect(payload.baseUrl, 'https://relay.rcodex.org/gw-1234567890abcdef');
    expect(payload.lanBaseUrl, isNull);
    expect(payload.name, isNull);
    expect(payload.username, isNull);
    expect(payload.pairingToken, 'pairing-token');
  });

  test('解析 Gateway 登录二维码 URI', () {
    final payload = GatewayConnectionQrPayload.parse(
      'rcodex-gateway://login?baseUrl=https%3A%2F%2Fcode.rcodex.org&lanBaseUrl=http%3A%2F%2F192.168.1.10%3A8787&name=home&username=admin&pairingToken=pairing-token',
    );

    expect(payload.baseUrl, 'https://code.rcodex.org');
    expect(payload.lanBaseUrl, 'http://192.168.1.10:8787');
    expect(payload.name, 'home');
    expect(payload.username, 'admin');
    expect(payload.pairingToken, 'pairing-token');
  });

  test('拒绝非 Gateway 登录二维码', () {
    expect(
      () => GatewayConnectionQrPayload.parse('mailto:test@example.com'),
      throwsA(isA<FormatException>()),
    );
    expect(
      () => GatewayConnectionQrPayload.parse('rcodex-gateway://connect'),
      throwsA(isA<FormatException>()),
    );
    expect(
      () => GatewayConnectionQrPayload.parse('https://code.rcodex.org/console'),
      throwsA(isA<FormatException>()),
    );
    expect(
      () => GatewayConnectionQrPayload.parse(
        'rcodex-gateway://login?baseUrl=https%3A%2F%2Fcode.rcodex.org',
      ),
      throwsA(isA<FormatException>()),
    );
  });
}
