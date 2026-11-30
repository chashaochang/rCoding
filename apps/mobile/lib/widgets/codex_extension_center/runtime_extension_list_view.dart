import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/extension_center.dart';
import '../settings_ui.dart';
import 'extension_category_bar.dart';
import 'extension_list_states.dart';

class RuntimeExtensionListView extends StatelessWidget {
  const RuntimeExtensionListView({
    super.key,
    required this.items,
    required this.query,
    required this.category,
    this.statusMessage,
  });

  final List<RuntimeExtensionItemModel> items;
  final String query;
  final ExtensionCategoryModel category;
  final String? statusMessage;

  @override
  Widget build(BuildContext context) {
    final visible = items
        .where((item) {
          return query.isEmpty ||
              item.effectiveDisplayName.toLowerCase().contains(query) ||
              item.name.toLowerCase().contains(query) ||
              (item.description?.toLowerCase().contains(query) ?? false) ||
              (item.status?.toLowerCase().contains(query) ?? false);
        })
        .toList(growable: false);
    if (visible.isEmpty) {
      return ExtensionListEmpty(
        title: context.tr('当前分类暂无扩展'),
        message: statusMessage ?? category.reason,
        icon: extensionCategoryIcon(category.id),
      );
    }
    return ListView.separated(
      itemCount: visible.length,
      separatorBuilder: (_, _) => const SettingsItemGap(),
      itemBuilder: (context, index) {
        final item = visible[index];
        return SettingsInfoRow(
          icon: _itemIcon(item.kind, category.id),
          title: item.effectiveDisplayName,
          subtitle: extensionSubtitle([
            item.description,
            _metadata(context, item),
          ]),
        );
      },
    );
  }
}

String _metadata(BuildContext context, RuntimeExtensionItemModel item) {
  return extensionSubtitle([
    _scopeLabel(context, item.scope),
    _statusLabel(context, item.status),
    item.enabled == null
        ? null
        : item.enabled!
        ? context.tr('已启用')
        : context.tr('已停用'),
    item.revision == null ? null : '${context.tr('修订')} ${item.revision}',
    item.model == null ? null : '${context.tr('模型')} ${item.model}',
    item.pluginName == null
        ? null
        : '${context.tr('所属插件')} ${item.pluginName}',
    item.isDefault == true ? context.tr('默认') : null,
    item.authorable == true ? context.tr('支持创作') : null,
    item.modelInvocable == true ? context.tr('可由模型调用') : null,
  ]);
}

String? _scopeLabel(BuildContext context, String? scope) {
  return switch (scope) {
    'gateway' => 'Gateway',
    'deployment' => context.tr('部署级'),
    'global' => context.tr('全局'),
    'workspace' => context.tr('工作区'),
    'package' => context.tr('包资源'),
    'builtin' => context.tr('内置'),
    _ => null,
  };
}

String? _statusLabel(BuildContext context, String? status) {
  return switch (status) {
    'available' => context.tr('可用'),
    'disabled' => context.tr('已停用'),
    'unavailable' => context.tr('暂不可用'),
    'isolated' => context.tr('来源隔离'),
    // Claude MCP 连接状态。
    'connected' => context.tr('已连接'),
    'failed' => context.tr('连接失败'),
    'needs-auth' => context.tr('需要授权'),
    'pending' => context.tr('等待连接'),
    null || '' => null,
    _ => status,
  };
}

IconData _itemIcon(String kind, String category) {
  return switch (kind) {
    'runtime-status' => Icons.info_outline_rounded,
    'deepseek-agent-preset' => Icons.tune_rounded,
    'deepseek-skill' || 'pi-skill' || 'claude-skill' =>
      Icons.auto_awesome_outlined,
    'claude-agent' => Icons.smart_toy_outlined,
    'claude-mcp' => Icons.hub_outlined,
    'pi-prompt' => Icons.chat_bubble_outline_rounded,
    _ => extensionCategoryIcon(category),
  };
}
