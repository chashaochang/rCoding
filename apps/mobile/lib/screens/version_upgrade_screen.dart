import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:url_launcher/url_launcher.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/gateway_namespace.dart';
import '../models/diagnostics_info.dart';
import '../models/update_manifest.dart';
import '../services/apk_update_installer.dart';
import '../services/gateway_api.dart';
import '../services/harmony_install_service.dart';
import '../services/update_manifest_api.dart';
import '../widgets/app_toast.dart';
import '../widgets/settings_ui.dart';
import '../widgets/gateway_version_section.dart';
import '../widgets/version_upgrade_panels.dart';
import 'document_viewer_screen.dart';
import 'gateway_update_screen.dart';

class VersionUpgradeScreen extends StatefulWidget {
  const VersionUpgradeScreen({
    super.key,
    required this.namespace,
    this.gatewayApi = const GatewayApi(),
    this.updateManifestApi,
  });

  final GatewayNamespace namespace;
  final GatewayApi gatewayApi;
  final UpdateManifestApi? updateManifestApi;

  @override
  State<VersionUpgradeScreen> createState() => _VersionUpgradeScreenState();
}

class _VersionUpgradeScreenState extends State<VersionUpgradeScreen> {
  GatewayApi get _gatewayApi => widget.gatewayApi;
  late final UpdateManifestApi _updateManifestApi =
      widget.updateManifestApi ?? UpdateManifestApi();
  final ApkUpdateInstaller _apkUpdateInstaller = ApkUpdateInstaller();

  final _gatewayVersionKey = GlobalKey<GatewayVersionSectionState>();
  bool _loading = false;
  bool _openingDetail = false;
  String? _openingDocumentUrl;
  bool _packageDownloading = false;
  double? _packageDownloadProgress;
  String? _errorMessage;
  String? _updateErrorMessage;
  DiagnosticsInfoModel? _diagnostics;
  AppUpdateStatusModel? _appUpdateStatus;

  @override
  void initState() {
    super.initState();
    _loadVersionInfo();
  }

  @override
  void dispose() {
    _apkUpdateInstaller.close();
    super.dispose();
  }

  Future<void> _loadVersionInfo() async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _errorMessage = null;
      _updateErrorMessage = null;
      _diagnostics = null;
      _appUpdateStatus = null;
    });

    final gatewayRefresh = _gatewayVersionKey.currentState?.refresh();
    try {
      final diagnostics = await _gatewayApi.fetchDiagnostics(
        widget.namespace.config,
      );
      AppUpdateStatusModel? appUpdateStatus;
      String? updateErrorMessage;
      if (diagnostics.updateSourceUrl.trim().isNotEmpty) {
        try {
          final manifest = await _updateManifestApi.fetchManifest(
            diagnostics.updateSourceUrl,
          );
          appUpdateStatus = await _updateManifestApi.buildAppStatus(manifest);
        } catch (error) {
          updateErrorMessage = error.toString().replaceFirst('Exception: ', '');
        }
      }

      if (!mounted) {
        return;
      }

      setState(() {
        _diagnostics = diagnostics;
        _appUpdateStatus = appUpdateStatus;
        _updateErrorMessage = updateErrorMessage;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }

      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      await gatewayRefresh;
      if (mounted) {
        setState(() {
          _loading = false;
        });
      }
    }
  }

  Future<void> _openExternalLink(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null) {
      AppToast.showError(context, context.tr('链接地址无效。'));
      return;
    }

    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!opened && mounted) {
      AppToast.showError(context, context.tr('打开链接失败。'));
    }
  }

  Future<void> _downloadOrOpenPackage(String url) async {
    if (!_isAndroidAppUpdate) {
      await _openExternalLink(url);
      return;
    }
    if (_packageDownloading) {
      return;
    }

    setState(() {
      _packageDownloading = true;
      _packageDownloadProgress = null;
    });

    try {
      await _apkUpdateInstaller.downloadAndInstall(
        url,
        onProgress: (receivedBytes, totalBytes) {
          if (!mounted || totalBytes == null || totalBytes <= 0) {
            return;
          }
          setState(() {
            _packageDownloadProgress = (receivedBytes / totalBytes)
                .clamp(0.0, 1.0)
                .toDouble();
          });
        },
      );
      if (!mounted) {
        return;
      }
      AppToast.showSuccess(context, context.tr('APK 下载完成，请继续安装。'));
    } on ApkUpdateException catch (error) {
      if (!mounted) {
        return;
      }
      AppToast.showError(context, context.tr(error.message));
    } catch (error) {
      if (!mounted) {
        return;
      }
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    } finally {
      if (mounted) {
        setState(() {
          _packageDownloading = false;
          _packageDownloadProgress = null;
        });
      }
    }
  }

  Future<void> _openDetailPage(
    Future<Widget> Function() loadPage, {
    String? documentUrl,
  }) async {
    // 两个说明入口及 Gateway 操作共享互斥状态，覆盖请求、导航和返回，
    // 防止慢网络连续点击或切换入口后把多个页面压入同一个导航栈。
    if (_openingDetail) return;
    setState(() {
      _openingDetail = true;
      _openingDocumentUrl = documentUrl;
    });
    try {
      final page = await loadPage();
      if (!mounted) return;
      await Navigator.of(
        context,
      ).push<void>(MaterialPageRoute(builder: (_) => page));
    } catch (error) {
      if (!mounted) return;
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    } finally {
      if (mounted) {
        setState(() {
          _openingDetail = false;
          _openingDocumentUrl = null;
        });
      }
    }
  }

  Future<void> _openDocumentPage(String url) => _openDetailPage(() async {
    final document = await _gatewayApi.fetchRenderedDocument(
      widget.namespace.config,
      url: url,
    );
    return DocumentViewerScreen(document: document);
  }, documentUrl: url);

  Future<void> _openGatewayUpdate() async {
    if (_openingDetail) return;
    await _openDetailPage(
      () async =>
          GatewayUpdateScreen(namespace: widget.namespace, api: _gatewayApi),
    );
    if (mounted) await _gatewayVersionKey.currentState?.refresh();
  }

  String _appStatusText() {
    final appUpdateStatus = _appUpdateStatus;
    if (appUpdateStatus == null) {
      return _updateErrorMessage == null
          ? AppText.current('暂未读取 App 最新版本信息')
          : _updateErrorMessage!;
    }
    if (appUpdateStatus.forceUpgrade) {
      return AppText.current('当前 App 版本低于最低兼容要求，建议优先升级');
    }
    if (appUpdateStatus.hasUpdate) {
      if (_isHarmonyAppUpdate) {
        return AppText.current('发现新版 App，可下载 HAP 更新');
      }
      return _isIosAppUpdate
          ? AppText.current('发现新版 App，可下载 IPA 更新')
          : AppText.current('发现新版 App，可下载 APK 更新');
    }
    return AppText.current('当前 App 已是最新版本或暂未发布更新');
  }

  bool get _isIosAppUpdate => defaultTargetPlatform == TargetPlatform.iOS;

  bool get _isHarmonyAppUpdate => HarmonyInstallService.supported;

  bool get _isAndroidAppUpdate =>
      !_isHarmonyAppUpdate && defaultTargetPlatform == TargetPlatform.android;

  String get _appPackageLabel {
    if (_isHarmonyAppUpdate) {
      return 'HAP';
    }
    return _isIosAppUpdate ? 'IPA' : 'APK';
  }

  String get _appDownloadUrl {
    final status = _appUpdateStatus;
    if (status == null) {
      return '';
    }
    if (_isHarmonyAppUpdate) {
      return 'https://dl.rcoding.hmos.site/rcoding/rCoding-latest.hap';
    }
    return _isIosAppUpdate ? status.ipaUrl : status.apkUrl;
  }

  bool get _canDownloadAppPackage {
    final status = _appUpdateStatus;
    if (status == null || _appDownloadUrl.isEmpty) {
      return false;
    }
    return status.hasUpdate || status.forceUpgrade;
  }

  String get _packageUnavailableText {
    final status = _appUpdateStatus;
    if (status != null &&
        !status.hasUpdate &&
        !status.forceUpgrade &&
        _appDownloadUrl.isNotEmpty) {
      return AppText.current('当前已是最新版本');
    }
    return AppText.packageUnavailable(_appPackageLabel);
  }

  Widget _buildBody(BuildContext context) {
    final diagnostics = _diagnostics;
    final status = _appUpdateStatus;
    final releaseNotesUrl = status?.releaseNotesUrl ?? '';
    final upgradeDocUrl = diagnostics?.gatewayUpdate?.upgradeDocUrl ?? '';
    return SettingsPageBody(
      onRefresh: _loadVersionInfo,
      children: [
        if (_loading && diagnostics == null && _errorMessage == null)
          SettingsLoadingState(label: context.tr('正在读取版本信息'))
        else if (_errorMessage != null)
          SettingsErrorState(
            title: context.tr('无法读取版本信息'),
            message: _errorMessage,
            onRetry: _loadVersionInfo,
            icon: Icons.system_update_alt_rounded,
          )
        else ...[
          SettingsSectionLabel(context.tr('App 版本')),
          SettingsNotice(
            icon: Icons.system_update_alt_rounded,
            message: _appStatusText(),
          ),
          const SizedBox(height: 14),
          SettingsPanel(
            children: [
              SettingsInfoRow(
                icon: Icons.info_outline_rounded,
                title: context.tr('App 版本'),
                value: status == null
                    ? context.tr('当前版本未知')
                    : '${status.currentVersion}'
                          '${status.hasUpdate ? ' -> ${status.latestVersion}' : ''}',
              ),
              if (diagnostics?.updateSourceUrl.trim().isNotEmpty == true)
                SettingsInfoRow(
                  icon: Icons.info_outline_rounded,
                  title: context.tr('版本源'),
                  value: diagnostics!.updateSourceUrl,
                ),
            ],
          ),
        ],
        const SettingsSectionGap(),
        GatewayVersionSection(
          key: _gatewayVersionKey,
          namespace: widget.namespace,
          api: _gatewayApi,
          enabled: !_openingDetail,
          onOpenUpdate: _openGatewayUpdate,
        ),
        if (diagnostics != null) ...[
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('状态与维护')),
          VersionActionPanel(
            packageLabel: _appPackageLabel,
            onDownloadPackage: !_canDownloadAppPackage
                ? null
                : () => _downloadOrOpenPackage(_appDownloadUrl),
            unavailableText: _packageUnavailableText,
            isPackageDownloading: _packageDownloading,
            packageDownloadProgress: _packageDownloadProgress,
            onOpenReleaseNotes: _openingDetail || releaseNotesUrl.isEmpty
                ? null
                : () => _openDocumentPage(releaseNotesUrl),
            onOpenGatewayUpgrade: _openingDetail || upgradeDocUrl.isEmpty
                ? null
                : () => _openDocumentPage(upgradeDocUrl),
            openingReleaseNotes: _openingDocumentUrl == releaseNotesUrl,
            openingGatewayUpgrade: _openingDocumentUrl == upgradeDocUrl,
          ),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.trCompact('版本与升级')),
        actions: [
          IconButton(
            tooltip: context.trCompact('刷新'),
            onPressed: _loading ? null : _loadVersionInfo,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _buildBody(context),
    );
  }
}
