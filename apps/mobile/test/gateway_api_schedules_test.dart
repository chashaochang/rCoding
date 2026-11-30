import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/schedule_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_resolver.dart';

class RetryResolver extends GatewayConnectionResolver {
  const RetryResolver();
  @override
  Future<AuthConfig> resolve(AuthConfig config) async => config;
  @override
  bool shouldRetryPrimary(AuthConfig original, AuthConfig effective) => true;
  @override
  AuthConfig primaryConfig(AuthConfig original) => original;
}

void main() {
  test('50条执行名称查找最多4并发，缓存和空间互相隔离', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    var active = 0, peak = 0, names = 0;
    server.listen((request) async {
      final space = request.headers.value('authorization') == 'Bearer a'
          ? 'A'
          : 'B';
      if (request.uri.path == '/schedule-runs') {
        request.response.write(
          jsonEncode({
            'items': List.generate(
              50,
              (i) => {'id': 'run-$i', 'scheduleId': 'task-$i'},
            ),
            'total': 50,
            'offset': 0,
          }),
        );
      } else {
        active++;
        names++;
        if (active > peak) peak = active;
        await Future<void>.delayed(const Duration(milliseconds: 2));
        final id = request.uri.path.split('/').last;
        request.response.write(
          jsonEncode({
            'schedule': {'id': id, 'name': '$space $id'},
          }),
        );
        active--;
      }
      await request.response.close();
    });
    ScheduleRepository repo(String id) => ScheduleRepository(
      namespaceId: id,
      config: AuthConfig(
        baseUrl: 'http://127.0.0.1:${server.port}',
        token: id,
        username: 'test',
      ),
    );
    final a = repo('a'), b = repo('b');
    final page = await a.runs();
    expect(page.items.first.scheduleName, 'A task-0');
    expect(names, 50);
    expect(peak, lessThanOrEqualTo(4));
    await a.runs();
    expect(names, 50);
    final other = await b.runs();
    expect(other.items.first.scheduleName, 'B task-0');
    expect(names, 100);
  });
  test('隔离 HTTP 验证认证、分页、任务版本、冲突与写入不重试', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    final bodies = <Map<String, dynamic>>[];
    final requests = <String>[];
    var conflict = false;
    var timeout = false;
    server.listen((request) async {
      requests.add('${request.method} ${request.uri.path}');
      expect(
        request.headers.value('authorization'),
        'Bearer isolated-test-token',
      );
      if (request.method != 'GET') {
        bodies.add(
          jsonDecode(await utf8.decoder.bind(request).join())
              as Map<String, dynamic>,
        );
      }
      if (timeout) {
        await Future<void>.delayed(const Duration(milliseconds: 150));
      }
      if (conflict) {
        request.response.statusCode = 409;
        request.response.write(
          jsonEncode({'error': 'schedule_version_conflict'}),
        );
      } else if (request.uri.path == '/schedules' && request.method == 'GET') {
        expect(request.uri.queryParameters, {
          'offset': '50',
          'limit': '50',
          'status': 'paused',
          'search': '日报',
        });
        request.response.write(
          jsonEncode({
            'items': [
              {'id': 'task', 'name': '日报', 'version': 9},
            ],
            'total': 51,
            'offset': 50,
          }),
        );
      } else {
        request.response.write(
          jsonEncode({
            'schedule': {'id': 'task', 'version': 10},
            'run': {'id': 'run'},
          }),
        );
      }
      await request.response.close();
    });
    final config = AuthConfig(
      baseUrl: 'http://127.0.0.1:${server.port}',
      token: 'isolated-test-token',
      username: 'test',
    );
    final repo = ScheduleRepository(
      config: config,
      namespaceId: 'one',
      api: const GatewayApi(
        resolver: RetryResolver(),
        requestTimeout: Duration(milliseconds: 80),
      ),
    );
    final page = await repo.tasks(offset: 50, status: 'paused', search: '日报');
    expect(page.hasMore, false);
    final task = page.items.single;
    await repo.save({'name': '新日报'}, existing: task);
    expect(bodies.single, {
      'input': {'name': '新日报'},
      'expectedVersion': 9,
    });
    conflict = true;
    await expectLater(
      repo.change(task, 'pause'),
      throwsA(
        isA<GatewayApiException>().having(
          (e) => e.message,
          'message',
          contains('刷新'),
        ),
      ),
    );
    conflict = false;
    timeout = true;
    await expectLater(repo.runNow(task), throwsA(anything));
    expect(requests.where((r) => r.contains('/run-once')), hasLength(1));
  });
}
