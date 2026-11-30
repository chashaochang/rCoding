import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import 'settings_ui.dart';

class VersionActionPanel extends StatelessWidget {
  const VersionActionPanel({
    super.key,
    this.packageLabel = 'APK',
    required this.onDownloadPackage,
    this.unavailableText,
    this.isPackageDownloading = false,
    this.packageDownloadProgress,
    required this.onOpenReleaseNotes,
    required this.onOpenGatewayUpgrade,
    this.openingReleaseNotes = false,
    this.openingGatewayUpgrade = false,
  });

  final String packageLabel;
  final VoidCallback? onDownloadPackage;
  final String? unavailableText;
  final bool isPackageDownloading;
  final double? packageDownloadProgress;
  final VoidCallback? onOpenReleaseNotes;
  final VoidCallback? onOpenGatewayUpgrade;
  final bool openingReleaseNotes;
  final bool openingGatewayUpgrade;

  @override
  Widget build(BuildContext context) {
    final progress = packageDownloadProgress?.clamp(0.0, 1.0).toDouble();
    final progressPercent = progress == null ? null : (progress * 100).round();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (onDownloadPackage == null)
          _VersionDownloadUnavailableRow(
            packageLabel: packageLabel,
            text: unavailableText,
          )
        else ...[
          FilledButton.icon(
            onPressed: isPackageDownloading ? null : onDownloadPackage,
            icon: isPackageDownloading
                ? SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2.2),
                  )
                : const Icon(Icons.download_rounded),
            label: Text(
              isPackageDownloading
                  ? AppText.packageDownloadProgress(
                      packageLabel,
                      progressPercent,
                    )
                  : AppText.downloadPackage(packageLabel),
            ),
          ),
          if (isPackageDownloading) ...[
            const SizedBox(height: 8),
            LinearProgressIndicator(value: progress),
          ],
        ],
        const SizedBox(height: 8),
        SettingsPanel(
          children: [
            _VersionActionRow(
              icon: Icons.article_outlined,
              label: context.trCompact('更新说明'),
              description: context.tr('查看本次 App 版本变化'),
              onTap: onOpenReleaseNotes,
              loading: openingReleaseNotes,
            ),
            const SettingsItemGap(),
            _VersionActionRow(
              icon: Icons.dns_outlined,
              label: context.trCompact('Gateway 升级说明'),
              description: context.tr('查看网关部署和回滚说明'),
              onTap: onOpenGatewayUpgrade,
              loading: openingGatewayUpgrade,
            ),
          ],
        ),
      ],
    );
  }
}

class _VersionDownloadUnavailableRow extends StatelessWidget {
  const _VersionDownloadUnavailableRow({required this.packageLabel, this.text});

  final String packageLabel;
  final String? text;

  @override
  Widget build(BuildContext context) {
    return SettingsNotice(
      message: text ?? AppText.packageUnavailable(packageLabel),
    );
  }
}

class _VersionActionRow extends StatelessWidget {
  const _VersionActionRow({
    required this.icon,
    required this.label,
    required this.description,
    required this.onTap,
    this.loading = false,
  });

  final IconData icon;
  final String label;
  final String description;
  final VoidCallback? onTap;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    return SettingsActionRow(
      icon: icon,
      title: label,
      subtitle: description,
      onTap: onTap,
      enabled: onTap != null,
      loading: loading,
    );
  }
}
