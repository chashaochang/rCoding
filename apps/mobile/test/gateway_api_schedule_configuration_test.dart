import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/schedule_draft.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'support/schedule_configuration_fixture.dart';

void main() {
  test('API 已确认卡读取最新配置并发送期望版本，pending 配置透传新令牌', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final requests = <String>[];
    final bodies = <Map<String, dynamic>>[];
    server.listen((request) async {
      requests.add('${request.method} ${request.uri.path}');
      if (request.method == 'POST') {
        bodies.add(
          jsonDecode(await utf8.decoder.bind(request).join())
              as Map<String, dynamic>,
        );
        request.response.write(
          jsonEncode({'draft': draftJson(revision: 3, provider: 'b')}),
        );
      } else if (request.uri.path == '/schedule-options') {
        request.response.write(jsonEncode(optionsJson()));
      } else {
        request.response.write(
          jsonEncode({
            'schedule': {...data().input.toJson(), 'version': 8},
          }),
        );
      }
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      token: 'test',
      username: 'test',
    );
    const api = GatewayApi();
    final confirmed = ScheduleDraftModel.fromJson(
      draftJson(status: 'confirmed'),
    ).copyWith(scheduleId: 'schedule');
    final current = await api.fetchScheduleConfiguration(config, confirmed);
    expect(current.expectedVersion, 8);
    await api.saveScheduleConfiguration(
      config,
      draft: confirmed,
      settings: {'providerConfigId': 'b', 'model': 'b1'},
      expectedVersion: current.expectedVersion,
    );
    expect(bodies.single['expectedVersion'], 8);
    expect(requests, contains('POST /schedules/schedule/configure-draft'));
    final pending = ScheduleDraftModel.fromJson(draftJson(revision: 2));
    final updated = await api.saveScheduleConfiguration(
      config,
      draft: pending,
      settings: {'providerConfigId': 'b', 'model': 'b1'},
    );
    expect(bodies.last['confirmationToken'], 'token-2');
    expect(updated.confirmationToken, 'token-3');
    expect(updated.input!.model, 'b1');
  });
}
