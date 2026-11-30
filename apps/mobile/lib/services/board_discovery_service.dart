import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/board_pairing.dart';
import 'gateway_endpoint.dart';

class BoardDiscoveryResult {
  const BoardDiscoveryResult({
    required this.payload,
    required this.latency,
    required this.paired,
  });

  final BoardPairingPayload payload;
  final Duration latency;
  final bool paired;
}

class BoardDiscoveryService {
  const BoardDiscoveryService({
    this.clientFactory = _defaultClientFactory,
    this.port = 9876,
    this.requestTimeout = const Duration(milliseconds: 650),
    this.maxConcurrency = 28,
  });

  final http.Client Function() clientFactory;
  final int port;
  final Duration requestTimeout;
  final int maxConcurrency;

  Future<List<BoardDiscoveryResult>> discover(AuthConfig config) async {
    final hosts = _candidateHosts(config);
    if (hosts.isEmpty) {
      throw Exception(
        AppText.current('没有可用于查找看板的局域网地址。请先在连接设置里配置 Gateway 局域网地址。'),
      );
    }

    final client = clientFactory();
    final results = <BoardDiscoveryResult>[];
    final iterator = hosts.iterator;
    final workerCount = hosts.length < maxConcurrency
        ? hosts.length
        : maxConcurrency;

    Future<void> worker() async {
      while (true) {
        final host = _nextHost(iterator);
        if (host == null) {
          return;
        }
        final result = await _probeHost(client, host);
        if (result != null) {
          results.add(result);
        }
      }
    }

    try {
      await Future.wait(List.generate(workerCount, (_) => worker()));
    } finally {
      client.close();
    }

    results.sort((a, b) {
      if (a.paired != b.paired) {
        return a.paired ? 1 : -1;
      }
      return a.latency.compareTo(b.latency);
    });
    return results;
  }

  Future<BoardDiscoveryResult?> fetchPairingInfo(String boardUrl) async {
    final normalized = boardUrl.trim().replaceAll(RegExp(r'/+$'), '');
    if (normalized.isEmpty) {
      throw Exception(AppText.current('看板地址为空。'));
    }

    final client = clientFactory();
    try {
      return await _probeUri(
        client,
        Uri.parse(normalized).replace(path: '/pairing-info'),
      );
    } finally {
      client.close();
    }
  }

  Future<BoardDiscoveryResult?> _probeHost(http.Client client, String host) {
    return _probeUri(client, Uri.parse('http://$host:$port/pairing-info'));
  }

  Future<BoardDiscoveryResult?> _probeUri(http.Client client, Uri uri) async {
    final stopwatch = Stopwatch()..start();
    try {
      final response = await client.get(uri).timeout(requestTimeout);
      stopwatch.stop();
      if (response.statusCode != 200) {
        return null;
      }
      final decoded = jsonDecode(response.body);
      if (decoded is! Map) {
        return null;
      }
      final json = decoded.cast<String, dynamic>();
      final payload = BoardPairingPayload.fromPairingInfo(json);
      return BoardDiscoveryResult(
        payload: payload,
        latency: stopwatch.elapsed,
        paired: json['paired'] == true,
      );
    } catch (_) {
      stopwatch.stop();
      return null;
    }
  }

  List<String> _candidateHosts(AuthConfig config) {
    final subnetPrefixes = <String>{};
    for (final baseUrl in [config.lanBaseUrl, config.baseUrl]) {
      final prefix = _privateIpv4SubnetPrefix(baseUrl);
      if (prefix != null) {
        subnetPrefixes.add(prefix);
      }
    }

    final hosts = <String>[];
    for (final prefix in subnetPrefixes) {
      for (var i = 1; i <= 254; i++) {
        hosts.add('$prefix.$i');
      }
    }
    return hosts;
  }

  String? _privateIpv4SubnetPrefix(String? baseUrl) {
    if (baseUrl == null || baseUrl.trim().isEmpty) {
      return null;
    }
    final normalized = GatewayEndpoint.normalizeBaseUrl(baseUrl);
    final host = Uri.tryParse(normalized)?.host;
    if (host == null || host.isEmpty) {
      return null;
    }

    final parts = host.split('.');
    if (parts.length != 4) {
      return null;
    }
    final nums = parts.map(int.tryParse).toList();
    if (nums.any((part) => part == null || part < 0 || part > 255)) {
      return null;
    }

    final a = nums[0]!;
    final b = nums[1]!;
    final isPrivate =
        a == 10 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168);
    if (!isPrivate) {
      return null;
    }
    // 看板和 Gateway 通常在同一个家用 /24 网段，限制范围能控制流量和耗时。
    return '${nums[0]}.${nums[1]}.${nums[2]}';
  }
}

String? _nextHost(Iterator<String> iterator) {
  if (iterator.moveNext()) {
    return iterator.current;
  }
  return null;
}

http.Client _defaultClientFactory() => http.Client();
