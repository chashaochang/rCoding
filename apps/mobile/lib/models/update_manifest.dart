class UpdateManifestModel {
  const UpdateManifestModel({
    required this.channel,
    required this.publishedAt,
    required this.gateway,
    required this.app,
    required this.compatibility,
  });

  final String channel;
  final String publishedAt;
  final UpdateManifestGatewayModel gateway;
  final UpdateManifestAppModel app;
  final UpdateManifestCompatibilityModel compatibility;

  factory UpdateManifestModel.fromJson(Map<String, dynamic> json) {
    return UpdateManifestModel(
      channel: json['channel'] as String? ?? '',
      publishedAt: json['publishedAt'] as String? ?? '',
      gateway: UpdateManifestGatewayModel.fromJson(
        (json['gateway'] as Map?)?.cast<String, dynamic>() ?? const {},
      ),
      app: UpdateManifestAppModel.fromJson(
        (json['app'] as Map?)?.cast<String, dynamic>() ?? const {},
      ),
      compatibility: UpdateManifestCompatibilityModel.fromJson(
        (json['compatibility'] as Map?)?.cast<String, dynamic>() ?? const {},
      ),
    );
  }
}

class UpdateManifestGatewayModel {
  const UpdateManifestGatewayModel({
    required this.latestVersion,
    required this.image,
    required this.upgradeDocUrl,
  });

  final String latestVersion;
  final String image;
  final String upgradeDocUrl;

  factory UpdateManifestGatewayModel.fromJson(Map<String, dynamic> json) {
    return UpdateManifestGatewayModel(
      latestVersion: json['latestVersion'] as String? ?? '',
      image: json['image'] as String? ?? '',
      upgradeDocUrl: json['upgradeDocUrl'] as String? ?? '',
    );
  }
}

class UpdateManifestAppModel {
  const UpdateManifestAppModel({
    required this.latestVersion,
    required this.apkUrl,
    required this.ipaUrl,
    required this.releaseNotesUrl,
  });

  final String latestVersion;
  final String apkUrl;
  final String ipaUrl;
  final String releaseNotesUrl;

  factory UpdateManifestAppModel.fromJson(Map<String, dynamic> json) {
    return UpdateManifestAppModel(
      latestVersion: json['latestVersion'] as String? ?? '',
      apkUrl: json['apkUrl'] as String? ?? '',
      ipaUrl: json['ipaUrl'] as String? ?? '',
      releaseNotesUrl: json['releaseNotesUrl'] as String? ?? '',
    );
  }
}

class UpdateManifestCompatibilityModel {
  const UpdateManifestCompatibilityModel({
    required this.minAppVersion,
    required this.minGatewayVersion,
  });

  final String minAppVersion;
  final String minGatewayVersion;

  factory UpdateManifestCompatibilityModel.fromJson(Map<String, dynamic> json) {
    return UpdateManifestCompatibilityModel(
      minAppVersion: json['minAppVersion'] as String? ?? '',
      minGatewayVersion: json['minGatewayVersion'] as String? ?? '',
    );
  }
}

class AppUpdateStatusModel {
  const AppUpdateStatusModel({
    required this.currentVersion,
    required this.latestVersion,
    required this.minSupportedVersion,
    required this.hasUpdate,
    required this.forceUpgrade,
    required this.apkUrl,
    required this.ipaUrl,
    required this.releaseNotesUrl,
  });

  final String currentVersion;
  final String latestVersion;
  final String minSupportedVersion;
  final bool hasUpdate;
  final bool forceUpgrade;
  final String apkUrl;
  final String ipaUrl;
  final String releaseNotesUrl;
}
