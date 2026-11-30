import 'dart:io';

import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/services/session_event_window.dart';

void main() {
  final existing = List.generate(2000, _event);
  final incoming = List.generate(80, (index) => _event(2000 + index));

  // 预热 JIT，降低首次编译对结果的干扰。
  mergeSessionEventWindow(existing, incoming);
  _legacyMerge(existing, incoming);

  final optimized = _measure(
    () => mergeSessionEventWindow(existing, incoming),
    iterations: 10,
  );
  final legacy = _measure(
    () => _legacyMerge(existing, incoming),
    iterations: 10,
  );

  stdout.writeln({
    'existingEvents': existing.length,
    'incomingEvents': incoming.length,
    'payloadCharsPerEvent': 8192,
    'optimizedAverageMicros': optimized.averageMicros,
    'legacyAverageMicros': legacy.averageMicros,
    'optimizedResultCount': optimized.resultCount,
    'legacyResultCount': legacy.resultCount,
  });
}

GatewayEvent _event(int index) {
  return GatewayEvent(
    type: 'session-output',
    sessionId: 'benchmark-session',
    timestamp: DateTime.utc(
      2026,
      7,
      11,
    ).add(Duration(milliseconds: index)).toIso8601String(),
    payload: {
      'eventType': 'turn/diff/updated',
      'chunk': 'delta-$index',
      'jsonPayload': {
        'threadId': 'thread-1',
        'turnId': 'turn-1',
        'itemId': 'item-$index',
        'diff': 'x' * 8192,
      },
    },
  );
}

_BenchmarkResult _measure(
  List<GatewayEvent> Function() action, {
  required int iterations,
}) {
  final stopwatch = Stopwatch()..start();
  var resultCount = 0;
  for (var index = 0; index < iterations; index += 1) {
    resultCount = action().length;
  }
  stopwatch.stop();
  return _BenchmarkResult(
    averageMicros: stopwatch.elapsedMicroseconds ~/ iterations,
    resultCount: resultCount,
  );
}

List<GatewayEvent> _legacyMerge(
  List<GatewayEvent> olderEvents,
  List<GatewayEvent> currentEvents,
) {
  final seen = <String>{};
  final merged = <GatewayEvent>[];
  for (final event in [...olderEvents, ...currentEvents]) {
    final key = [
      event.type,
      event.sessionId ?? '',
      event.timestamp,
      event.payload?.toString() ?? '',
    ].join('\u0000');
    if (seen.add(key)) {
      merged.add(event);
    }
  }
  return merged;
}

class _BenchmarkResult {
  const _BenchmarkResult({
    required this.averageMicros,
    required this.resultCount,
  });

  final int averageMicros;
  final int resultCount;
}
