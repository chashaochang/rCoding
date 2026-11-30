import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';
import 'package:remote_vibecoding_mobile/services/session_submission_recovery.dart';

void main() {
  const badGateway = GatewayApiException(message: 'HTTP 502', statusCode: 502);

  testWidgets('接收确认最多等待三秒，读取迟迟不返回时保留失败', (tester) async {
    final stalled = Completer<void>();
    bool? accepted;
    var reads = 0;
    unawaited(
      recoverSessionSubmission(
        error: badGateway,
        isConfirmed: () => false,
        reconcileEvents: () {
          reads++;
          return stalled.future;
        },
      ).then((value) => accepted = value),
    );
    await tester.pump(const Duration(milliseconds: 2999));
    expect(accepted, isNull);
    await tester.pump(const Duration(milliseconds: 1));
    expect(accepted, isFalse);
    expect(reads, 1);
    stalled.complete();
    await tester.pump();
  });

  test('读取失败期间收到权威事件仍可确认接收', () async {
    var confirmed = false;
    expect(
      await recoverSessionSubmission(
        error: badGateway,
        isConfirmed: () => confirmed,
        reconcileEvents: () async {
          confirmed = true;
          throw TimeoutException('事件读取失败');
        },
      ),
      isTrue,
    );
  });

  test('已有接收确认不额外发起查询', () async {
    expect(
      await recoverSessionSubmission(
        error: badGateway,
        isConfirmed: () => true,
        reconcileEvents: () async => fail('不应重复查询'),
      ),
      isTrue,
    );
  });

  test('明确业务拒绝和未知业务码不会被已有同文事件掩盖', () async {
    for (final error in [
      const GatewayApiException(message: '未授权', statusCode: 401),
      const GatewayApiException(message: '无活动轮次', statusCode: 409),
      const GatewayApiException(
        message: 'Provider 不可用',
        statusCode: 502,
        code: 'session_provider_unavailable',
      ),
    ]) {
      expect(
        await recoverSessionSubmission(
          error: error,
          isConfirmed: () => true,
          reconcileEvents: () async => fail('业务拒绝不进入确认查询'),
        ),
        isFalse,
      );
    }
  });
}
