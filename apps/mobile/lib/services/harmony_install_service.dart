import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';

typedef HarmonyNativeInvoker =
    Future<Object?> Function(String method, Map<String, Object?> arguments);

class HarmonyDebugCertificate {
  const HarmonyDebugCertificate({
    required this.id,
    required this.name,
    required this.expiresAt,
    required this.expired,
  });

  factory HarmonyDebugCertificate.fromJson(Map<String, dynamic> json) {
    final id = json['id'];
    final name = json['name'];
    final expiry = json['expireTime'];
    if (id is! String ||
        !RegExp(r'^[A-Za-z0-9_-]{1,64}$').hasMatch(id) ||
        name is! String ||
        name.length > 256 ||
        expiry is! num ||
        !expiry.isFinite ||
        expiry < 0 ||
        expiry > 8640000000000000) {
      throw const FormatException('调试证书信息无效，请刷新列表');
    }
    return HarmonyDebugCertificate(
      id: id,
      name: name.isEmpty ? 'AGC 调试证书' : name,
      expiresAt: expiry == 0
          ? null
          : DateTime.fromMillisecondsSinceEpoch(expiry.toInt()),
      expired:
          json['expired'] == true ||
          (expiry > 0 && expiry <= DateTime.now().millisecondsSinceEpoch),
    );
  }

  final String id;
  final String name;
  final DateTime? expiresAt;
  final bool expired;
}

class HarmonyInstallService {
  HarmonyInstallService({HarmonyNativeInvoker? invoke})
    : _invoke = invoke ?? _channel.invokeMethod<Object?>;

  static const _channel = MethodChannel('rcodex/harmony_install');
  static final instance = HarmonyInstallService();
  static bool get supported => Platform.operatingSystem == 'ohos';
  final HarmonyNativeInvoker _invoke;

  static String? packageExtension(String name) {
    final lower = name.toLowerCase();
    if (lower.endsWith('.hap')) return 'hap';
    if (lower.endsWith('.app')) return 'app';
    return null;
  }

  Future<Map<String, dynamic>> call(
    String method, [
    Map<String, Object?> arguments = const {},
  ]) async {
    final result = await _invoke(method, arguments);
    if (result is! String) throw const FormatException('鸿蒙安装组件返回了无效结果');
    final decoded = jsonDecode(result);
    if (decoded is! Map<String, dynamic>) {
      throw const FormatException('鸿蒙安装状态无效');
    }
    return decoded;
  }

  Future<void> cancel() async {
    await _invoke('cancel', const {});
  }

  Future<void> ensureConnected(int port) async {
    _validatePort(port);
    await call('ensureConnected', {'port': port});
  }

  Future<void> confirmSelfUpdate(
    int requestId, {
    required bool confirmed,
  }) async {
    if (requestId <= 0) throw const FormatException('应用更新确认已失效');
    await call('confirmSelfUpdate', {
      'requestId': requestId,
      'confirmed': confirmed,
    });
  }

  static void _validatePort(int port) {
    if (port < 1024 || port > 65535) {
      throw const FormatException('端口须在 1024～65535 之间');
    }
  }

  Future<List<HarmonyDebugCertificate>> listCertificates() async {
    final result = await call('listCertificates');
    final rows = result['certificates'];
    if (rows is! List || rows.length > 100) {
      throw const FormatException('调试证书列表不完整，请重试');
    }
    return rows
        .map((row) {
          if (row is! Map<String, dynamic>) {
            throw const FormatException('调试证书信息无效，请刷新列表');
          }
          return HarmonyDebugCertificate.fromJson(row);
        })
        .toList(growable: false);
  }

  Future<void> selectCertificate(String id) async {
    if (id.isNotEmpty && !RegExp(r'^[A-Za-z0-9_-]{1,64}$').hasMatch(id)) {
      throw const FormatException('请选择有效的 AGC 调试证书');
    }
    await call('selectCertificate', {'id': id});
  }

  Future<void> deleteCertificate(String id) async {
    if (!RegExp(r'^[A-Za-z0-9_-]{1,32}$').hasMatch(id)) {
      throw const FormatException('请选择有效的 AGC 调试证书');
    }
    await call('deleteCertificate', {'id': id});
  }

  Future<Map<String, dynamic>> inspect(File file, String name) {
    final extension = packageExtension(name);
    if (extension == null) throw ArgumentError('仅支持 HAP 或 APP 安装包');
    return call('inspect', {'path': file.path, 'extension': extension});
  }

  Future<void> install(
    File file,
    String name, {
    required bool resign,
    int? port,
  }) async {
    final extension = packageExtension(name);
    if (extension == null) throw ArgumentError('仅支持 HAP 或 APP 安装包');
    if (port != null) _validatePort(port);
    final arguments = <String, dynamic>{
      'path': file.path,
      'extension': extension,
      'resign': resign,
      'confirmed': true,
    };
    if (port != null) arguments['port'] = port;
    await call('install', arguments);
  }
}
