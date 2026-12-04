class BuildConfig {
  const BuildConfig._();

  static const bool isDevBuild = bool.fromEnvironment('RCODING_DEV_BUILD');

  static const String defaultGatewayUrl = String.fromEnvironment(
    'RCODING_DEFAULT_GATEWAY_URL',
    defaultValue: isDevBuild
        ? 'http://192.168.1.10:8788'
        : 'http://192.168.1.10:8787',
  );

  static const String appTitle = isDevBuild ? 'rCoding Dev' : 'rCoding';
}
