import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';

import '../l10n/app_text.dart';
import '../models/update_manifest.dart';

class UpdateManifestApi {
  static const String publicManifestUrl =
      'https://dl.rcoding.hmos.site/rcoding/version.json';

  Map<String, dynamic>? _tryDecodeJsonObject(String body) {
    final trimmed = body.trim();
    if (trimmed.isEmpty ||
        (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
      return null;
    }

    try {
      final decoded = jsonDecode(trimmed);
      return decoded is Map<String, dynamic> ? decoded : null;
    } catch (_) {
      return null;
    }
  }

  int _compareVersions(String left, String right) {
    List<int> toParts(String value) {
      final normalized = value.trim().replaceFirst(RegExp(r'^[vV]'), '');
      return normalized
          .split('-')
          .first
          .split('.')
          .map((item) => int.tryParse(item) ?? 0)
          .toList();
    }

    final leftParts = toParts(left);
    final rightParts = toParts(right);
    final maxLength = leftParts.length > rightParts.length
        ? leftParts.length
        : rightParts.length;

    for (var index = 0; index < maxLength; index += 1) {
      final leftValue = index < leftParts.length ? leftParts[index] : 0;
      final rightValue = index < rightParts.length ? rightParts[index] : 0;
      if (leftValue > rightValue) {
        return 1;
      }
      if (leftValue < rightValue) {
        return -1;
      }
    }

    return 0;
  }

  Future<UpdateManifestModel> fetchManifest(String url) async {
    final response = await http
        .get(Uri.parse(url), headers: const {'Accept': 'application/json'})
        .timeout(const Duration(seconds: 15));
    if (response.statusCode != 200) {
      throw Exception(AppText.versionManifestHttp(response.statusCode));
    }

    final json = _tryDecodeJsonObject(response.body);
    if (json == null) {
      throw Exception(AppText.current('版本清单不是合法 JSON。'));
    }

    return UpdateManifestModel.fromJson(json);
  }

  Future<AppUpdateStatusModel> buildAppStatus(
    UpdateManifestModel manifest,
  ) async {
    final packageInfo = await PackageInfo.fromPlatform();
    final currentVersion = packageInfo.version;
    final latestVersion = manifest.app.latestVersion;
    final minSupportedVersion = manifest.compatibility.minAppVersion;

    return AppUpdateStatusModel(
      currentVersion: currentVersion,
      latestVersion: latestVersion,
      minSupportedVersion: minSupportedVersion,
      hasUpdate:
          latestVersion.isNotEmpty &&
          _compareVersions(latestVersion, currentVersion) > 0,
      forceUpgrade:
          minSupportedVersion.isNotEmpty &&
          _compareVersions(currentVersion, minSupportedVersion) < 0,
      apkUrl: manifest.app.apkUrl,
      ipaUrl: manifest.app.ipaUrl,
      releaseNotesUrl: manifest.app.releaseNotesUrl,
    );
  }
}
