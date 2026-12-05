import 'dart:convert';

import '../models/auth_config.dart';
import 'gateway_endpoint.dart';

class GatewayConsoleLaunchPlan {
  const GatewayConsoleLaunchPlan({
    required this.consoleUri,
    required this.bootstrapScript,
  });

  factory GatewayConsoleLaunchPlan.fromConfig(AuthConfig config) {
    return GatewayConsoleLaunchPlan(
      consoleUri: GatewayEndpoint.buildHttpUri(config, '/console'),
      bootstrapScript: _buildBootstrapScript(config.token),
    );
  }

  final Uri consoleUri;
  final String bootstrapScript;

  static String _buildBootstrapScript(String token) {
    final encodedToken = jsonEncode(token);
    return '''
(() => {
  const token = $encodedToken;
  const storageKey = 'rcodexConsoleToken:' + window.location.origin;
  window.localStorage.setItem(storageKey, token);
  window.location.reload();
})();
''';
  }
}

class GatewayConsoleNavigationPolicy {
  GatewayConsoleNavigationPolicy(this.consoleUri)
    : _gatewayPathPrefix = _buildGatewayPathPrefix(consoleUri);

  final Uri consoleUri;
  final String _gatewayPathPrefix;

  bool allows(String url) {
    final candidate = Uri.tryParse(url);
    if (candidate == null) {
      return false;
    }
    if (candidate.scheme == 'data') {
      return true;
    }
    if (candidate.scheme == 'about') {
      return candidate.path == 'blank';
    }
    if (candidate.scheme == 'blob') {
      return url.startsWith('blob:${consoleUri.origin}/');
    }
    if (candidate.scheme != 'http' && candidate.scheme != 'https') {
      return false;
    }
    if (candidate.origin != consoleUri.origin) {
      return false;
    }

    // Relay 上不同 Gateway 共用同一域名，必须继续限制 gw-id 路径，避免跨空间跳转。
    if (_gatewayPathPrefix.isEmpty) {
      return true;
    }
    return candidate.path == _gatewayPathPrefix ||
        candidate.path.startsWith('$_gatewayPathPrefix/');
  }

  static String _buildGatewayPathPrefix(Uri consoleUri) {
    final segments = consoleUri.pathSegments.toList();
    if (segments.isNotEmpty && segments.last == 'console') {
      segments.removeLast();
    }
    return segments.isEmpty ? '' : '/${segments.join('/')}';
  }
}
