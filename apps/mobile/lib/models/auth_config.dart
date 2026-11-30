enum GatewayConnectionMode {
  autoLan('autoLan'),
  primaryOnly('primaryOnly'),
  lanOnly('lanOnly');

  const GatewayConnectionMode(this.storageValue);

  final String storageValue;

  static GatewayConnectionMode fromStorageValue(String? value) {
    return GatewayConnectionMode.values.firstWhere(
      (mode) => mode.storageValue == value,
      orElse: () => GatewayConnectionMode.autoLan,
    );
  }
}

class AuthConfig {
  const AuthConfig({
    required this.baseUrl,
    required this.username,
    required this.token,
    this.lanBaseUrl,
    this.connectionMode = GatewayConnectionMode.autoLan,
  });

  final String baseUrl;
  final String username;
  final String token;
  final String? lanBaseUrl;
  final GatewayConnectionMode connectionMode;

  bool get hasLanBaseUrl => lanBaseUrl != null && lanBaseUrl!.trim().isNotEmpty;

  AuthConfig copyWith({
    String? baseUrl,
    String? username,
    String? token,
    Object? lanBaseUrl = _unchanged,
    GatewayConnectionMode? connectionMode,
  }) {
    return AuthConfig(
      baseUrl: baseUrl ?? this.baseUrl,
      username: username ?? this.username,
      token: token ?? this.token,
      lanBaseUrl: identical(lanBaseUrl, _unchanged)
          ? this.lanBaseUrl
          : lanBaseUrl as String?,
      connectionMode: connectionMode ?? this.connectionMode,
    );
  }
}

const Object _unchanged = Object();
