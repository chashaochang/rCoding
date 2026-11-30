import 'gateway_event.dart';

/// 每轮回答的精确生成速度与耗时指标（来自 `thread/tokenUsage/updated` 的 `turnSpeed`）。
class SessionTurnSpeedModel {
  const SessionTurnSpeedModel({
    required this.tokensPerSecond,
    required this.outputTokens,
    required this.generationMs,
    this.totalMs,
    this.nonLlmMs,
    this.ttftMs,
  });

  final double tokensPerSecond;
  final int outputTokens;
  final int generationMs;
  final int? totalMs;
  final int? nonLlmMs;
  final int? ttftMs;

  static SessionTurnSpeedModel? fromJson(Object? raw) {
    if (raw is! Map) {
      return null;
    }
    final map = raw.cast<String, dynamic>();
    final tps = _finitePositiveDouble(map['tokensPerSecond']);
    if (tps == null) {
      return null;
    }
    return SessionTurnSpeedModel(
      tokensPerSecond: tps,
      outputTokens: _nonNegativeInt(map['outputTokens']) ?? 0,
      generationMs: _nonNegativeInt(map['generationMs']) ?? 0,
      totalMs: _positiveInt(map['totalMs']),
      nonLlmMs: _positiveInt(map['nonLlmMs']),
      ttftMs: _nonNegativeInt(map['ttftMs']),
    );
  }

  static Map<String, SessionTurnSpeedModel> collectFromEvents(
    Iterable<GatewayEvent> events,
  ) {
    final result = <String, SessionTurnSpeedModel>{};
    for (final event in events) {
      if (event.type != 'session-output') continue;
      final payload = event.payload;
      if (payload == null ||
          payload['eventType']?.toString() != 'thread/tokenUsage/updated') {
        continue;
      }
      final jsonPayload = payload['jsonPayload'];
      if (jsonPayload is! Map) continue;
      final turnId = jsonPayload['turnId']?.toString().trim() ?? '';
      if (turnId.isEmpty) continue;
      final tokenUsage = jsonPayload['tokenUsage'];
      if (tokenUsage is! Map) continue;
      final speed = SessionTurnSpeedModel.fromJson(tokenUsage['turnSpeed']);
      if (speed != null) {
        result[turnId] = speed;
      }
    }
    return result;
  }
}

double? _finitePositiveDouble(Object? value) {
  if (value is! num) return null;
  final parsed = value.toDouble();
  if (!parsed.isFinite || parsed <= 0) return null;
  return parsed;
}

int? _positiveInt(Object? value) {
  if (value is! num || !value.isFinite) return null;
  final rounded = value.round();
  return rounded > 0 ? rounded : null;
}

int? _nonNegativeInt(Object? value) {
  if (value is! num || !value.isFinite) return null;
  final rounded = value.round();
  return rounded >= 0 ? rounded : null;
}
