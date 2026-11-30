import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import 'gateway_endpoint.dart';
import 'relay_e2ee_key_store.dart';

typedef GatewayProbe =
    Future<GatewayProbeResult> Function(String baseUrl, Duration timeout);
typedef GatewayProbeClock = DateTime Function();

class GatewayProbeResult {
  const GatewayProbeResult({
    required this.baseUrl,
    required this.reachable,
    this.latency,
    this.message,
  });

  final String baseUrl;
  final bool reachable;
  final Duration? latency;
  final String? message;
}

class GatewayConnectionSelfTest {
  const GatewayConnectionSelfTest({
    required this.primary,
    required this.lan,
    required this.recommendedBaseUrl,
  });

  final GatewayProbeResult primary;
  final GatewayProbeResult? lan;
  final String recommendedBaseUrl;
}

class GatewayConnectionResolver {
  const GatewayConnectionResolver({
    this.probe = _defaultProbe,
    this.probeTimeout = const Duration(milliseconds: 1000),
    this.probeCacheTtl = const Duration(seconds: 2),
    this.clock = _systemClock,
  });

  static const int _maxProbeCacheEntries = 32;
  static final Map<_GatewayProbeKey, Future<GatewayProbeResult>>
  _inFlightProbes = <_GatewayProbeKey, Future<GatewayProbeResult>>{};
  static final Map<_GatewayProbeKey, _GatewayProbeCacheEntry> _probeCache =
      <_GatewayProbeKey, _GatewayProbeCacheEntry>{};

  final GatewayProbe probe;
  final Duration probeTimeout;
  final Duration probeCacheTtl;
  final GatewayProbeClock clock;

  Future<AuthConfig> resolve(AuthConfig config) async {
    switch (config.connectionMode) {
      case GatewayConnectionMode.primaryOnly:
        return config.copyWith(baseUrl: config.baseUrl);
      case GatewayConnectionMode.lanOnly:
        final lanBaseUrl = config.lanBaseUrl?.trim();
        if (lanBaseUrl == null || lanBaseUrl.isEmpty) {
          throw Exception(AppText.current('已选择只用局域网，但还没有填写局域网地址。'));
        }
        return config.copyWith(
          baseUrl: GatewayEndpoint.normalizeBaseUrl(lanBaseUrl),
        );
      case GatewayConnectionMode.autoLan:
        final lanBaseUrl = config.lanBaseUrl?.trim();
        if (lanBaseUrl == null || lanBaseUrl.isEmpty) {
          return config.copyWith(baseUrl: config.baseUrl);
        }

        final normalizedLanBaseUrl = GatewayEndpoint.normalizeBaseUrl(
          lanBaseUrl,
        );
        final result = await _probeLanAddress(normalizedLanBaseUrl);
        if (result.reachable) {
          return config.copyWith(baseUrl: normalizedLanBaseUrl);
        }

        return config.copyWith(baseUrl: config.baseUrl);
    }
  }

  Future<GatewayProbeResult> _probeLanAddress(String baseUrl) {
    final now = clock();
    final key = _GatewayProbeKey(
      baseUrl: baseUrl,
      timeout: probeTimeout,
      probe: probe,
      cacheTtl: probeCacheTtl,
      clock: clock,
    );
    final cached = _probeCache[key];
    if (cached != null && cached.expiresAt.isAfter(now)) {
      return Future<GatewayProbeResult>.value(cached.result);
    }
    if (cached != null) {
      _probeCache.remove(key);
    }

    final inFlight = _inFlightProbes[key];
    if (inFlight != null) {
      return inFlight;
    }

    late final Future<GatewayProbeResult> nextProbe;
    nextProbe = probe(baseUrl, probeTimeout)
        .then((result) {
          final completedAt = clock();
          _probeCache[key] = _GatewayProbeCacheEntry(
            result: result,
            expiresAt: completedAt.add(probeCacheTtl),
          );
          _pruneProbeCache();
          return result;
        })
        .whenComplete(() {
          if (identical(_inFlightProbes[key], nextProbe)) {
            _inFlightProbes.remove(key);
          }
        });
    _inFlightProbes[key] = nextProbe;
    return nextProbe;
  }

  void _pruneProbeCache() {
    if (_probeCache.length <= _maxProbeCacheEntries) {
      return;
    }
    final entries = _probeCache.entries.toList()
      ..sort(
        (left, right) => left.value.expiresAt.compareTo(right.value.expiresAt),
      );
    for (final entry in entries.take(
      _probeCache.length - _maxProbeCacheEntries,
    )) {
      _probeCache.remove(entry.key);
    }
  }

  bool shouldRetryPrimary(AuthConfig original, AuthConfig selected) {
    if (original.connectionMode != GatewayConnectionMode.autoLan) {
      return false;
    }

    final lanBaseUrl = original.lanBaseUrl?.trim();
    if (lanBaseUrl == null || lanBaseUrl.isEmpty) {
      return false;
    }

    return GatewayEndpoint.normalizeBaseUrl(lanBaseUrl) == selected.baseUrl &&
        GatewayEndpoint.normalizeBaseUrl(original.baseUrl) != selected.baseUrl;
  }

  AuthConfig primaryConfig(AuthConfig config) {
    return config.copyWith(
      baseUrl: GatewayEndpoint.normalizeBaseUrl(config.baseUrl),
      connectionMode: GatewayConnectionMode.primaryOnly,
    );
  }

  Future<GatewayConnectionSelfTest> selfTest(AuthConfig config) async {
    final primaryBaseUrl = GatewayEndpoint.normalizeBaseUrl(config.baseUrl);
    final lanBaseUrl = config.lanBaseUrl?.trim();
    final primaryResult = await probe(
      primaryBaseUrl,
      const Duration(seconds: 3),
    );
    GatewayProbeResult? lanResult;
    if (lanBaseUrl != null && lanBaseUrl.isNotEmpty) {
      lanResult = await probe(
        GatewayEndpoint.normalizeBaseUrl(lanBaseUrl),
        const Duration(seconds: 3),
      );
    }

    final recommendedBaseUrl = lanResult?.reachable == true
        ? lanResult!.baseUrl
        : primaryBaseUrl;

    return GatewayConnectionSelfTest(
      primary: primaryResult,
      lan: lanResult,
      recommendedBaseUrl: recommendedBaseUrl,
    );
  }
}

class _GatewayProbeKey {
  const _GatewayProbeKey({
    required this.baseUrl,
    required this.timeout,
    required this.probe,
    required this.cacheTtl,
    required this.clock,
  });

  final String baseUrl;
  final Duration timeout;
  final GatewayProbe probe;
  final Duration cacheTtl;
  final GatewayProbeClock clock;

  @override
  bool operator ==(Object other) {
    return other is _GatewayProbeKey &&
        other.baseUrl == baseUrl &&
        other.timeout == timeout &&
        identical(other.probe, probe) &&
        other.cacheTtl == cacheTtl &&
        identical(other.clock, clock);
  }

  @override
  int get hashCode => Object.hash(
    baseUrl,
    timeout,
    identityHashCode(probe),
    cacheTtl,
    identityHashCode(clock),
  );
}

class _GatewayProbeCacheEntry {
  const _GatewayProbeCacheEntry({
    required this.result,
    required this.expiresAt,
  });

  final GatewayProbeResult result;
  final DateTime expiresAt;
}

DateTime _systemClock() => DateTime.now();

Future<GatewayProbeResult> _defaultProbe(
  String baseUrl,
  Duration timeout,
) async {
  final normalizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
  final stopwatch = Stopwatch()..start();
  try {
    final healthUri = GatewayEndpoint.healthUri(normalizedBaseUrl);
    final response = await http.get(healthUri).timeout(timeout);
    stopwatch.stop();
    final reachable = response.statusCode >= 200 && response.statusCode < 400;
    if (response.statusCode == 200) {
      try {
        final decoded = jsonDecode(response.body);
        if (decoded is Map<String, dynamic>) {
          await RelayE2eeKeyStore.instance.tryAutoPinFromHealthPayload(
            healthUri,
            decoded,
          );
        }
      } catch (_) {}
    }
    return GatewayProbeResult(
      baseUrl: normalizedBaseUrl,
      reachable: reachable,
      latency: stopwatch.elapsed,
      message: reachable ? null : 'HTTP ${response.statusCode}',
    );
  } catch (error) {
    stopwatch.stop();
    return GatewayProbeResult(
      baseUrl: normalizedBaseUrl,
      reachable: false,
      latency: stopwatch.elapsed,
      message: error.toString().replaceFirst('Exception: ', ''),
    );
  }
}
