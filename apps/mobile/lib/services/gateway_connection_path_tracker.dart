import 'package:flutter/foundation.dart';

import '../models/auth_config.dart';
import 'gateway_endpoint.dart';

enum GatewayConnectionPathKind { unknown, lanDirect, relay, primaryDirect }

class GatewayConnectionPathSnapshot {
  const GatewayConnectionPathSnapshot({
    required this.kind,
    this.baseUrl,
    this.gatewayId,
    this.confirmedAt,
    this.configIdentity,
  });

  const GatewayConnectionPathSnapshot.unknown()
    : kind = GatewayConnectionPathKind.unknown,
      baseUrl = null,
      gatewayId = null,
      confirmedAt = null,
      configIdentity = null;

  final GatewayConnectionPathKind kind;
  final String? baseUrl;
  final String? gatewayId;
  final DateTime? confirmedAt;
  final String? configIdentity;
}

class GatewayConnectionPathTracker
    extends ValueNotifier<GatewayConnectionPathSnapshot> {
  GatewayConnectionPathTracker({DateTime Function()? clock})
    : _clock = clock ?? DateTime.now,
      super(const GatewayConnectionPathSnapshot.unknown());

  static final GatewayConnectionPathTracker instance =
      GatewayConnectionPathTracker();

  final DateTime Function() _clock;

  void reportSuccess({
    required AuthConfig original,
    required AuthConfig effective,
  }) {
    final effectiveBaseUrl = GatewayEndpoint.normalizeBaseUrl(
      effective.baseUrl,
    );
    final lanBaseUrl = _normalizeOptional(original.lanBaseUrl);
    final kind = lanBaseUrl != null && effectiveBaseUrl == lanBaseUrl
        ? GatewayConnectionPathKind.lanDirect
        : GatewayEndpoint.isRelayGatewayBaseUrl(effectiveBaseUrl)
        ? GatewayConnectionPathKind.relay
        : GatewayConnectionPathKind.primaryDirect;
    final configIdentity = identityFor(original);

    // 高频 HTTP 请求和流式连接会重复确认同一路径；只在真实路径变化时通知 UI，
    // 避免页面反复重建或重复弹出中继提示。
    if (value.kind == kind &&
        value.baseUrl == effectiveBaseUrl &&
        value.configIdentity == configIdentity) {
      return;
    }

    value = GatewayConnectionPathSnapshot(
      kind: kind,
      baseUrl: effectiveBaseUrl,
      gatewayId: GatewayEndpoint.gatewayIdFromBaseUrl(effectiveBaseUrl),
      confirmedAt: _clock(),
      configIdentity: configIdentity,
    );
  }

  bool matches(AuthConfig config) {
    final snapshotIdentity = value.configIdentity;
    return snapshotIdentity != null && snapshotIdentity == identityFor(config);
  }

  String identityFor(AuthConfig config) {
    final normalizedBaseUrl = _normalizeOrTrim(config.baseUrl);
    final normalizedLanBaseUrl = _normalizeOptional(config.lanBaseUrl) ?? '';
    return <String>[
      normalizedBaseUrl,
      normalizedLanBaseUrl,
      config.connectionMode.storageValue,
      config.username.trim(),
    ].join('\u001f');
  }

  void reset() {
    if (value.kind == GatewayConnectionPathKind.unknown) {
      return;
    }
    value = const GatewayConnectionPathSnapshot.unknown();
  }

  String _normalizeOrTrim(String rawBaseUrl) {
    try {
      return GatewayEndpoint.normalizeBaseUrl(rawBaseUrl);
    } catch (_) {
      return rawBaseUrl.trim();
    }
  }

  String? _normalizeOptional(String? rawBaseUrl) {
    final trimmed = rawBaseUrl?.trim() ?? '';
    if (trimmed.isEmpty) {
      return null;
    }
    return _normalizeOrTrim(trimmed);
  }
}
