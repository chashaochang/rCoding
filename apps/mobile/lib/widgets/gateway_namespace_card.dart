import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_namespace.dart';
import '../services/local_storage_service.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import 'app_toast.dart';
import 'gateway_connection_sheet.dart';

class GatewayNamespaceCard extends StatefulWidget {
  const GatewayNamespaceCard({
    super.key,
    required this.namespace,
    required this.selected,
    required this.expanded,
    required this.deleting,
    required this.actionsDisabled,
    required this.storageService,
    required this.onToggle,
    required this.onSwitch,
    required this.onDelete,
    required this.onSave,
  });

  final GatewayNamespace namespace;
  final bool selected;
  final bool expanded;
  final bool deleting;
  final bool actionsDisabled;
  final LocalStorageService storageService;
  final VoidCallback? onToggle;
  final VoidCallback onSwitch;
  final VoidCallback onDelete;
  final Future<GatewayNamespace> Function(String name, AuthConfig config)
  onSave;

  @override
  State<GatewayNamespaceCard> createState() => _GatewayNamespaceCardState();
}

class _GatewayNamespaceCardState extends State<GatewayNamespaceCard> {
  late final TextEditingController _nameController;
  late bool _editorCreated;

  @override
  void initState() {
    super.initState();
    _nameController = TextEditingController(text: widget.namespace.name);
    _editorCreated = widget.expanded;
  }

  @override
  void didUpdateWidget(covariant GatewayNamespaceCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    _editorCreated = _editorCreated || widget.expanded;
    if (oldWidget.namespace.name != widget.namespace.name) {
      _nameController.text = widget.namespace.name;
    }
  }

  @override
  void dispose() {
    _nameController.dispose();
    super.dispose();
  }

  Future<void> _save(AuthConfig config) async {
    final updated = await widget.onSave(_nameController.text, config);
    if (mounted) {
      _nameController.text = updated.name;
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Material(
      color: widget.selected ? tokens.primarySoft : tokens.surface,
      borderRadius: AppSettingsStyle.panelRadius,
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // 仅标题响应展开，避免点击表单留白时收起正在编辑的内容。
          InkWell(
            key: ValueKey('namespace-header-${widget.namespace.id}'),
            onTap: widget.onToggle,
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.namespace.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.titleSmall
                              ?.copyWith(fontWeight: FontWeight.w600),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          widget.namespace.config.baseUrl,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(color: tokens.textSecondary),
                        ),
                      ],
                    ),
                  ),
                  if (widget.selected) ...[
                    const SizedBox(width: 8),
                    Icon(
                      Icons.check_circle_rounded,
                      color: Theme.of(context).colorScheme.primary,
                      size: 18,
                    ),
                  ],
                  const SizedBox(width: 4),
                  Icon(
                    widget.expanded
                        ? Icons.expand_less_rounded
                        : Icons.expand_more_rounded,
                    color: tokens.textMuted,
                  ),
                ],
              ),
            ),
          ),
          // 首次展开才创建表单；之后收起保留草稿，并停止隐藏子树动画。
          if (_editorCreated)
            Visibility(
              visible: widget.expanded,
              maintainState: true,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${context.tr('账号')}：${widget.namespace.config.username}',
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textSecondary,
                      ),
                    ),
                    const SizedBox(height: 16),
                    TextField(
                      key: const ValueKey('namespace-name-field'),
                      controller: _nameController,
                      enabled: !widget.actionsDisabled,
                      maxLength: 40,
                      decoration: InputDecoration(
                        labelText: context.tr('空间名称'),
                        counterText: '',
                      ),
                    ),
                    const SizedBox(height: 12),
                    GatewayConnectionPanel(
                      config: widget.namespace.config,
                      storageService: widget.storageService,
                      enabled: !widget.actionsDisabled,
                      onSave: _save,
                      onConfigChanged: (_) =>
                          AppToast.showSuccess(context, context.tr('已保存')),
                      popOnSave: false,
                      showHeader: false,
                    ),
                    const SizedBox(height: 18),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        if (!widget.selected)
                          FilledButton.tonal(
                            onPressed: widget.actionsDisabled
                                ? null
                                : widget.onSwitch,
                            child: Text(context.tr('切换到此空间')),
                          ),
                        TextButton.icon(
                          onPressed: widget.actionsDisabled
                              ? null
                              : widget.onDelete,
                          style: TextButton.styleFrom(
                            foregroundColor: Theme.of(
                              context,
                            ).colorScheme.error,
                          ),
                          icon: widget.deleting
                              ? const SizedBox.square(
                                  dimension: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : const Icon(Icons.delete_outline_rounded),
                          label: Text(
                            context.tr(widget.deleting ? '正在删除...' : '删除空间'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}
