import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/utils/single_flight_gate.dart';

void main() {
  test('连续动作只放行第一个，完成后允许再次执行', () async {
    final gate = SingleFlightGate();
    final blocker = Completer<void>();
    var executedCount = 0;

    final first = gate.run(() async {
      executedCount += 1;
      await blocker.future;
    });

    final second = await gate.run(() async {
      executedCount += 1;
    });

    expect(second, isFalse);
    expect(gate.isRunning, isTrue);
    expect(executedCount, 1);

    blocker.complete();
    expect(await first, isTrue);
    expect(gate.isRunning, isFalse);

    final third = await gate.run(() async {
      executedCount += 1;
    });

    expect(third, isTrue);
    expect(executedCount, 2);
  });
}
