import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/app_cache_usage.dart';
import '../services/app_cache_management_service.dart';
import '../widgets/app_toast.dart';
import '../widgets/settings_ui.dart';
import '../widgets/settings_surface.dart';

class CacheManagementScreen extends StatefulWidget {
  const CacheManagementScreen({
    super.key,
    required this.namespaceId,
    this.cacheManagement,
  });

  final String namespaceId;
  final AppCacheManagement? cacheManagement;

  @override
  State<CacheManagementScreen> createState() => _CacheManagementScreenState();
}

class _CacheManagementScreenState extends State<CacheManagementScreen> {
  late final AppCacheManagement _cacheManagement;
  AppCacheUsage? _usage;
  bool _loading = true;
  bool _clearing = false;
  bool _loadFailed = false;

  @override
  void initState() {
    super.initState();
    _cacheManagement =
        widget.cacheManagement ?? AppCacheManagementService.instance;
    unawaited(_loadUsage());
  }

  Future<void> _loadUsage() async {
    if (mounted) {
      setState(() {
        _loading = true;
        _loadFailed = false;
      });
    }
    try {
      final usage = await _cacheManagement.loadUsage(
        namespaceId: widget.namespaceId,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _usage = usage;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _loadFailed = true;
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
        });
      }
    }
  }

  Future<void> _confirmClear({required bool all}) async {
    if (_clearing) {
      return;
    }
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr(all ? '清理全部缓存' : '清理当前空间缓存'),
      message: context.tr(
        all
            ? '将清理本机所有空间的生成图片缓存，不会删除 Gateway 会话、账号、设置、相册或下载文件。'
            : '将清理当前空间的生成图片缓存，不会删除 Gateway 会话、账号、设置、相册或下载文件。',
      ),
      confirmLabel: context.tr('清理'),
      destructive: true,
      icon: all ? Icons.delete_forever_outlined : Icons.delete_sweep_outlined,
    );
    if (!confirmed || !mounted) {
      return;
    }

    setState(() {
      _clearing = true;
    });
    try {
      if (all) {
        await _cacheManagement.clearAll();
      } else {
        await _cacheManagement.clearNamespace(widget.namespaceId);
      }
      await _loadUsage();
      if (mounted) {
        AppToast.showSuccess(context, context.tr('缓存已清理'));
      }
    } catch (_) {
      if (mounted) {
        AppToast.showError(context, context.tr('部分缓存未能清理，请重试'));
        await _loadUsage();
      }
    } finally {
      if (mounted) {
        setState(() {
          _clearing = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('存储与缓存')),
        actions: [
          IconButton(
            tooltip: context.tr('刷新'),
            onPressed: _loading || _clearing ? null : _loadUsage,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _buildBody(context),
    );
  }

  Widget _buildBody(BuildContext context) {
    if (_loading && _usage == null) {
      return const SettingsLoadingState();
    }
    if (_loadFailed && _usage == null) {
      return SettingsErrorState(
        title: context.tr('无法读取缓存信息'),
        onRetry: _loadUsage,
        icon: Icons.storage_rounded,
      );
    }

    final usage = _usage!;
    return SettingsPageBody(
      onRefresh: _loadUsage,
      children: [
        SettingsSectionLabel(context.tr('存储概览')),
        KeyedSubtree(
          key: const ValueKey('cache-overview-section'),
          child: _CacheOverviewRow(
            total: _formatBytes(usage.totalBytes),
            currentNamespace: _formatBytes(usage.currentNamespaceBytes),
          ),
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('当前空间')),
        KeyedSubtree(
          key: const ValueKey('cache-current-section'),
          child: SettingsPanel(
            children: [
              SettingsInfoRow(
                icon: Icons.image_outlined,
                title: context.tr('生成图片'),
                value: _formatBytes(usage.currentNamespaceImageBytes),
                subtitle: AppText.cacheImageDetail(
                  usage.currentNamespaceImageFileCount,
                ),
              ),
            ],
          ),
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('全部缓存')),
        KeyedSubtree(
          key: const ValueKey('cache-all-section'),
          child: SettingsPanel(
            children: [
              SettingsInfoRow(
                icon: Icons.image_outlined,
                title: context.tr('生成图片'),
                value: _formatBytes(usage.imageBytes),
                subtitle: AppText.cacheImageDetail(usage.imageFileCount),
              ),
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.history_rounded,
                title: context.tr('最近清理'),
                value: usage.lastClearedAt == null
                    ? context.tr('从未清理')
                    : _formatDateTime(usage.lastClearedAt!),
              ),
            ],
          ),
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('缓存清理')),
        KeyedSubtree(
          key: const ValueKey('cache-cleanup-section'),
          child: SettingsPanel(
            children: [
              SettingsActionRow(
                key: const ValueKey('cache-clear-current-action'),
                icon: Icons.delete_sweep_outlined,
                title: context.tr('清理当前空间缓存'),
                subtitle: context.tr('只清理当前空间的生成图片缓存。'),
                enabled: !_clearing,
                onTap: () => unawaited(_confirmClear(all: false)),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                key: const ValueKey('cache-clear-all-action'),
                icon: Icons.delete_forever_outlined,
                title: context.tr(_clearing ? '正在清理...' : '清理全部缓存'),
                subtitle: context.tr('清理本机所有空间的生成图片缓存。'),
                enabled: !_clearing,
                destructive: true,
                loading: _clearing,
                onTap: () => unawaited(_confirmClear(all: true)),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _CacheOverviewRow extends StatelessWidget {
  const _CacheOverviewRow({
    required this.total,
    required this.currentNamespace,
  });

  final String total;
  final String currentNamespace;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final compact = MediaQuery.sizeOf(context).width <= 380;
    return SettingsSurface(
      child: Row(
        children: [
          Icon(
            Icons.storage_rounded,
            color: colorScheme.primary,
            size: compact ? 24 : 28,
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  total,
                  style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 3),
                Text(
                  AppText.cacheTotalDetail(currentNamespace),
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

String _formatBytes(int bytes) {
  if (bytes < 1024) {
    return '$bytes B';
  }
  final kilobytes = bytes / 1024;
  if (kilobytes < 1024) {
    return '${kilobytes.toStringAsFixed(kilobytes >= 10 ? 0 : 1)} KB';
  }
  final megabytes = kilobytes / 1024;
  if (megabytes < 1024) {
    return '${megabytes.toStringAsFixed(megabytes >= 10 ? 1 : 2)} MB';
  }
  return '${(megabytes / 1024).toStringAsFixed(2)} GB';
}

String _formatDateTime(DateTime value) {
  final local = value.toLocal();
  String two(int number) => number.toString().padLeft(2, '0');
  return '${local.year}-${two(local.month)}-${two(local.day)} '
      '${two(local.hour)}:${two(local.minute)}';
}
