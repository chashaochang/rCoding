import 'dart:convert';

import 'package:http/http.dart' as http;

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_connection_qr.dart';
import 'gateway_endpoint.dart';
import 'relay_e2ee_http_client.dart';
import 'relay_e2ee_key_store.dart';

class AuthCaptchaChallenge {
  const AuthCaptchaChallenge({
    required this.captchaId,
    required this.imageSvg,
    required this.expiresInSeconds,
  });

  final String captchaId;
  final String imageSvg;
  final int expiresInSeconds;

  factory AuthCaptchaChallenge.fromJson(Map<String, dynamic> json) {
    final captchaId = json['captchaId']?.toString() ?? '';
    final imageSvg = json['imageSvg']?.toString() ?? '';
    final expiresInSeconds = int.tryParse(
      json['expiresInSeconds']?.toString() ?? '',
    );
    if (captchaId.isEmpty || imageSvg.isEmpty) {
      throw FormatException(AppText.current('验证码响应缺少必要信息，请刷新后重试。'));
    }

    return AuthCaptchaChallenge(
      captchaId: captchaId,
      imageSvg: imageSvg,
      expiresInSeconds: expiresInSeconds ?? 120,
    );
  }
}

class AuthService {
  const AuthService();

  Future<String> checkGateway(String baseUrl) async {
    try {
      final sanitizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
      final healthUri = GatewayEndpoint.healthUri(sanitizedBaseUrl);
      final response = await sharedRelayE2eeHttpClient
          .get(healthUri)
          .timeout(const Duration(seconds: 6));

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
        return AppText.current('网关在线，可以继续登录。');
      }

      if (response.statusCode == 404) {
        throw Exception(AppText.current('健康检查接口不存在，请确认网关版本和地址是否正确。'));
      }

      throw Exception(
        '${AppText.current('网关有响应，但状态异常（HTTP ')}${response.statusCode}${AppText.current('）。')}',
      );
    } on FormatException catch (error) {
      throw Exception(error.message);
    } on http.ClientException {
      throw Exception(AppText.current('无法连接到网关，请检查地址、端口或远端服务是否已启动。'));
    } on Exception catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      if (message.contains('TimeoutException')) {
        throw Exception(AppText.current('连接网关超时，请检查网络或确认远端服务是否已启动。'));
      }

      rethrow;
    }
  }

  Future<AuthCaptchaChallenge> fetchCaptcha(String baseUrl) async {
    try {
      final sanitizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
      final response = await sharedRelayE2eeHttpClient
          .get(GatewayEndpoint.buildCaptchaUri(sanitizedBaseUrl))
          .timeout(const Duration(seconds: 6));

      final json = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw Exception(
          json['message']?.toString() ?? AppText.current('获取验证码失败'),
        );
      }

      return AuthCaptchaChallenge.fromJson(json);
    } on FormatException catch (error) {
      throw Exception(error.message);
    } on http.ClientException {
      throw Exception(AppText.current('无法连接到网关，请检查地址、端口或远端服务是否已启动。'));
    } on Exception catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      if (message.contains('TimeoutException')) {
        throw Exception(AppText.current('获取验证码超时，请检查网关连接后重试。'));
      }

      rethrow;
    }
  }

  Future<AuthConfig> login({
    required String baseUrl,
    required String username,
    required String password,
    required String captchaId,
    required String captchaAnswer,
  }) async {
    try {
      final sanitizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(baseUrl);
      final body = <String, String>{
        'username': username,
        'password': password,
        'captchaId': captchaId.trim(),
        'captchaAnswer': captchaAnswer.trim(),
      };

      final response = await sharedRelayE2eeHttpClient
          .post(
            GatewayEndpoint.buildLoginUri(sanitizedBaseUrl),
            headers: const {'Content-Type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 10));

      final json = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw Exception(json['message']?.toString() ?? AppText.current('登录失败'));
      }

      return AuthConfig(
        baseUrl: sanitizedBaseUrl,
        username: json['username']?.toString() ?? username,
        token: json['token']?.toString() ?? '',
      );
    } on FormatException catch (error) {
      throw Exception(error.message);
    } on http.ClientException {
      throw Exception(AppText.current('无法连接到网关，请检查地址、端口或确认远端服务是否已启动。'));
    } on Exception catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      if (message.contains('TimeoutException')) {
        throw Exception(AppText.current('登录超时，请检查网络或确认远端服务是否已启动。'));
      }

      rethrow;
    }
  }

  Future<AuthConfig> qrLogin(GatewayConnectionQrPayload payload) async {
    try {
      final sanitizedBaseUrl = GatewayEndpoint.normalizeBaseUrl(
        payload.baseUrl,
      );
      await RelayE2eeKeyStore.instance.pinFromQrPayload(
        baseUrl: sanitizedBaseUrl,
        e2eePublicKey: payload.e2eePk,
      );
      final lanBaseUrl = _normalizeOptionalBaseUrl(payload.lanBaseUrl);
      final body = <String, String>{
        'pairingToken': payload.pairingToken,
        'baseUrl': sanitizedBaseUrl,
      };
      if (lanBaseUrl != null) {
        body['lanBaseUrl'] = lanBaseUrl;
      }

      final response = await sharedRelayE2eeHttpClient
          .post(
            GatewayEndpoint.buildQrLoginUri(sanitizedBaseUrl),
            headers: const {'Content-Type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 10));

      final json = jsonDecode(response.body) as Map<String, dynamic>;
      if (response.statusCode != 200) {
        throw Exception(
          json['message']?.toString() ?? AppText.current('扫码登录失败'),
        );
      }

      final token = json['token']?.toString() ?? '';
      if (token.trim().isEmpty) {
        throw FormatException(AppText.current('扫码登录响应缺少认证信息。'));
      }

      final responseBaseUrl = GatewayEndpoint.normalizeBaseUrl(
        json['baseUrl']?.toString() ?? sanitizedBaseUrl,
      );
      final responseLanBaseUrl = _normalizeOptionalBaseUrl(
        json['lanBaseUrl']?.toString() ?? lanBaseUrl,
      );

      return AuthConfig(
        baseUrl: responseBaseUrl,
        username: json['username']?.toString() ?? payload.username ?? 'admin',
        token: token,
        lanBaseUrl: responseLanBaseUrl,
        connectionMode: GatewayConnectionMode.autoLan,
      );
    } on FormatException catch (error) {
      throw Exception(error.message);
    } on http.ClientException {
      throw Exception(AppText.current('无法连接到网关，请检查地址、端口或确认远端服务是否已启动。'));
    } on Exception catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      if (message.contains('TimeoutException')) {
        throw Exception(AppText.current('扫码登录超时，请检查网络或重新刷新二维码。'));
      }

      rethrow;
    }
  }
}

String? _normalizeOptionalBaseUrl(String? value) {
  final trimmed = value?.trim();
  if (trimmed == null || trimmed.isEmpty) {
    return null;
  }
  return GatewayEndpoint.normalizeBaseUrl(trimmed);
}
