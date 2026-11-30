import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_namespace.dart';
import '../services/gateway_namespace_repository.dart';
import '../services/local_storage_service.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/gateway_namespace_card.dart';
import '../widgets/settings_ui.dart';
import 'gateway_namespace_add_screen.dart';

class GatewayConnectionScreen extends StatefulWidget {
  const GatewayConnectionScreen({
    super.key,
    required this.namespace,
    required this.namespaceRepository,
    required this.storageService,
    required this.onNamespaceChanged,
  });

  final GatewayNamespace namespace;
  final GatewayNamespaceRepository namespaceRepository;
  final LocalStorageService storageService;
  final ValueChanged<GatewayNamespace?> onNamespaceChanged;

  @override
  State<GatewayConnectionScreen> createState() =>
      _GatewayConnectionScreenState();
}

class _GatewayConnectionScreenState extends State<GatewayConnectionScreen> {
  late GatewayNamespace _activeNamespace;
  List<GatewayNamespace> _namespaces = const [];
  final Set<String> _expandedNamespaceIds = <String>{};
  bool _loadingNamespaces = true;
  String? _deletingNamespaceId;
  String? _savingNamespaceId;
  String? _switchingNamespaceId;
  String? _namespaceError;

  bool get _actionsDisabled =>
      _loadingNamespaces ||
      _deletingNamespaceId != null ||
      _savingNamespaceId != null ||
      _switchingNamespaceId != null;

  @override
  void initState() {
    super.initState();
    _activeNamespace = widget.namespace;
    unawaited(_reloadNamespaces());
  }

  @override
  void didUpdateWidget(covariant GatewayConnectionScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.namespace.id != widget.namespace.id ||
        oldWidget.namespace.name != widget.namespace.name ||
        oldWidget.namespace.config != widget.namespace.config) {
      _applyActiveNamespace(widget.namespace, notifyParent: false);
    }
  }

  Future<void> _reloadNamespaces() async {
    final state = await widget.namespaceRepository.load();
    if (!mounted) {
      return;
    }
    setState(() {
      _namespaces = state.namespaces;
      _loadingNamespaces = false;
      if (state.active != null) {
        _activeNamespace = state.active!;
      }
    });
  }

  void _applyActiveNamespace(
    GatewayNamespace namespace, {
    bool notifyParent = true,
  }) {
    if (!mounted) {
      return;
    }
    setState(() {
      _activeNamespace = namespace;
      _namespaces = [
        for (final item in _namespaces)
          if (item.id == namespace.id) namespace else item,
      ];
    });
    if (notifyParent) {
      widget.onNamespaceChanged(namespace);
    }
  }

  Future<void> _requestSwitch(GatewayNamespace namespace) async {
    if (namespace.id == _activeNamespace.id || _actionsDisabled) {
      return;
    }
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: AppText.switchNamespaceTitle(namespace.name),
      message: context.tr('切换后将加载该空间的会话和配置。'),
      confirmLabel: context.tr('切换'),
      icon: Icons.layers_outlined,
    );
    if (!confirmed || !mounted || _actionsDisabled) {
      return;
    }
    setState(() {
      _switchingNamespaceId = namespace.id;
      _namespaceError = null;
    });
    try {
      final active = await widget.namespaceRepository.activate(namespace.id);
      _applyActiveNamespace(active);
    } catch (_) {
      if (mounted) {
        setState(() {
          _namespaceError = context.tr('切换空间失败，请重试。');
        });
      }
    } finally {
      if (mounted) {
        setState(() => _switchingNamespaceId = null);
      }
    }
  }

  Future<void> _requestDelete(GatewayNamespace namespace) async {
    if (_actionsDisabled) {
      return;
    }
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: AppText.deleteNamespaceTitle(namespace.name),
      message: context.tr('将清除这个空间在手机上的登录信息和本地缓存，不会删除 Gateway 上的会话与数据。'),
      confirmLabel: AppText.deleteActionLabel,
      destructive: true,
      icon: Icons.delete_outline_rounded,
    );
    if (!confirmed || !mounted || _actionsDisabled) {
      return;
    }

    final deletingActive = namespace.id == _activeNamespace.id;
    setState(() {
      _deletingNamespaceId = namespace.id;
      _namespaceError = null;
    });
    try {
      final next = await widget.namespaceRepository.remove(namespace.id);
      if (!mounted) {
        return;
      }
      final state = await widget.namespaceRepository.load();
      if (!mounted) {
        return;
      }
      setState(() {
        _namespaces = state.namespaces;
        _expandedNamespaceIds.remove(namespace.id);
        if (deletingActive && next != null) {
          _activeNamespace = next;
        }
      });
      if (deletingActive) {
        widget.onNamespaceChanged(next);
      }
    } catch (error) {
      if (mounted) {
        setState(() {
          _namespaceError = error is GatewayNamespaceValidationException
              ? error.message
              : context.tr('删除空间失败，请重试。');
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _deletingNamespaceId = null;
        });
      }
    }
  }

  Future<GatewayNamespace> _saveNamespace(
    String namespaceId,
    String name,
    AuthConfig config,
  ) async {
    if (_actionsDisabled) {
      throw GatewayNamespaceValidationException(context.tr('正在处理空间，请稍后重试。'));
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _savingNamespaceId = namespaceId;
      _namespaceError = null;
    });
    try {
      final updated = await widget.namespaceRepository.update(
        namespaceId,
        name: name,
        config: config,
      );
      if (mounted) {
        if (namespaceId == _activeNamespace.id) {
          _applyActiveNamespace(updated);
        } else {
          // 保存其他空间只刷新对应卡片，不触发会话或当前连接的切换。
          setState(() {
            _namespaces = [
              for (final item in _namespaces)
                if (item.id == namespaceId) updated else item,
            ];
          });
        }
      }
      return updated;
    } finally {
      if (mounted) {
        setState(() => _savingNamespaceId = null);
      }
    }
  }

  Future<void> _openAddNamespace() async {
    if (_actionsDisabled) return;
    final added = await Navigator.of(context).push<GatewayNamespace>(
      MaterialPageRoute(
        builder: (context) => GatewayNamespaceAddScreen(
          namespaceRepository: widget.namespaceRepository,
          storageService: widget.storageService,
        ),
      ),
    );
    if (!mounted || added == null) {
      return;
    }
    await _reloadNamespaces();
    if (mounted) {
      _applyActiveNamespace(added);
    }
  }

  @override
  Widget build(BuildContext context) {
    final atLimit =
        _namespaces.length >= GatewayNamespaceRepository.maxNamespaces;
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('网关连接'))),
      body: SettingsPageBody(
        children: [
          Row(
            children: [
              Expanded(child: SettingsSectionLabel(context.tr('空间'))),
              Text(
                '${_namespaces.length}/${GatewayNamespaceRepository.maxNamespaces}',
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: context.appThemeTokens.textMuted,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (_loadingNamespaces)
            const SizedBox(
              height: 132,
              child: Center(child: CircularProgressIndicator()),
            )
          else
            Column(
              key: const ValueKey('gateway-namespace-card-list'),
              children: [
                for (var index = 0; index < _namespaces.length; index++) ...[
                  GatewayNamespaceCard(
                    key: ValueKey(
                      'gateway-namespace-card-${_namespaces[index].id}',
                    ),
                    namespace: _namespaces[index],
                    storageService: widget.storageService,
                    selected: _namespaces[index].id == _activeNamespace.id,
                    expanded: _expandedNamespaceIds.contains(
                      _namespaces[index].id,
                    ),
                    deleting: _deletingNamespaceId == _namespaces[index].id,
                    actionsDisabled: _actionsDisabled,
                    onSave: (name, config) =>
                        _saveNamespace(_namespaces[index].id, name, config),
                    onToggle: _actionsDisabled
                        ? null
                        : () {
                            FocusScope.of(context).unfocus();
                            setState(() {
                              final id = _namespaces[index].id;
                              if (!_expandedNamespaceIds.add(id)) {
                                _expandedNamespaceIds.remove(id);
                              }
                            });
                          },
                    onSwitch: () =>
                        unawaited(_requestSwitch(_namespaces[index])),
                    onDelete: () =>
                        unawaited(_requestDelete(_namespaces[index])),
                  ),
                  if (index != _namespaces.length - 1)
                    const SizedBox(height: 10),
                ],
              ],
            ),
          const SizedBox(height: 10),
          Align(
            alignment: Alignment.centerLeft,
            child: OutlinedButton.icon(
              onPressed: atLimit || _actionsDisabled
                  ? null
                  : () => unawaited(_openAddNamespace()),
              icon: const Icon(Icons.add_rounded),
              label: Text(context.tr('添加空间')),
            ),
          ),
          if (_namespaceError != null) ...[
            const SizedBox(height: 8),
            SettingsNotice(
              message: _namespaceError!,
              tone: SettingsNoticeTone.danger,
            ),
          ],
          if (atLimit) ...[
            const SizedBox(height: 6),
            SettingsNotice(
              message: context.tr('最多可以保存 20 个空间。'),
              tone: SettingsNoticeTone.warning,
            ),
          ],
        ],
      ),
    );
  }
}
