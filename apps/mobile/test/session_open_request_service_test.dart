import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_open_request_service.dart';
import 'package:remote_vibecoding_mobile/models/session_open_request.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel('rcoding/session_overlay_open_test');

  test('应用内定时任务入口发送明确的空间和执行会话', () async {
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);
    final pending = service.requests.first;
    service.openSession(
      const SessionOpenRequest(
        namespaceId: 'schedule-space',
        sessionId: 'run-session',
      ),
    );
    final request = await pending;
    expect(request.namespaceId, 'schedule-space');
    expect(request.sessionId, 'run-session');
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, null);
  });

  test('冷启动会消费原生暂存的会话打开请求', () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (call) async {
          expect(call.method, 'consumePendingOpenRequest');
          return {
            'requestId': 'request-1',
            'namespaceId': 'space-a',
            'sessionId': 'session-1',
            'resultMarker': 'completed:2026-07-28T12:00:00.000Z',
          };
        });
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);
    final requestFuture = service.requests.first;

    await service.initialize();
    final request = await requestFuture;

    expect(request.requestId, 'request-1');
    expect(request.namespaceId, 'space-a');
    expect(request.sessionId, 'session-1');
    expect(request.resultMarker, 'completed:2026-07-28T12:00:00.000Z');
  });

  test('App 运行中收到原生 openSession 调用时立即下发请求', () async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => null);
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);
    await service.initialize();
    final requestFuture = service.requests.first;

    final handled = await service.handlePlatformMethodCall(
      const MethodCall('openSession', {
        'requestId': 'request-2',
        'namespaceId': 'space-b',
        'sessionId': 'session-2',
      }),
    );
    final request = await requestFuture;

    expect(request.requestId, 'request-2');
    expect(handled, isTrue);
    expect(request.namespaceId, 'space-b');
    expect(request.sessionId, 'session-2');
  });

  test('同一原生请求经缓存和主动回调只下发一次', () async {
    const payload = {
      'requestId': 'request-duplicate',
      'namespaceId': 'space-c',
      'sessionId': 'session-3',
    };
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(channel, (_) async => payload);
    final service = SessionOpenRequestService(channel: channel);
    addTearDown(service.dispose);
    final received = <String>[];
    final subscription = service.requests.listen(
      (request) => received.add(request.requestId ?? ''),
    );
    addTearDown(subscription.cancel);

    await service.initialize();
    await service.handlePlatformMethodCall(
      const MethodCall('openSession', payload),
    );

    expect(received, ['request-duplicate']);
  });
}
