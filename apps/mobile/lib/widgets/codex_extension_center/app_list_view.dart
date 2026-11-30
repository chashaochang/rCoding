import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/codex_extension.dart';
import '../settings_ui.dart';
import 'extension_list_states.dart';

class AppListView extends StatelessWidget {
  const AppListView({
    super.key,
    required this.items,
    required this.query,
    required this.onOpenConnection,
    this.supported = true,
    this.accountType,
    this.emptyReason,
  });

  final List<CodexAppModel> items;
  final String query;
  final ValueChanged<CodexAppModel> onOpenConnection;
  final bool supported;
  final String? accountType;
  final String? emptyReason;

  @override
  Widget build(BuildContext context) {
    final visible = items
        .where((app) {
          return query.isEmpty ||
              app.name.toLowerCase().contains(query) ||
              (app.description?.toLowerCase().contains(query) ?? false) ||
              app.pluginDisplayNames.any(
                (name) => name.toLowerCase().contains(query),
              );
        })
        .toList(growable: false);
    if (visible.isEmpty) {
      final empty = _emptyCopy(context);
      return ExtensionListEmpty(
        title: empty.$1,
        message: empty.$2,
        icon: Icons.apps_rounded,
      );
    }
    return ListView.separated(
      itemCount: visible.length,
      separatorBuilder: (_, _) => const SettingsItemGap(),
      itemBuilder: (context, index) {
        final app = visible[index];
        final status = app.callable
            ? context.tr('可调用')
            : app.runtimeEnabled
            ? context.tr('已启用，暂不可调用')
            : app.isAccessible
            ? context.tr('可访问')
            : context.tr('未连接');
        final source = app.pluginDisplayNames.join('、');
        return SettingsActionRow(
          icon: Icons.apps_rounded,
          title: app.name,
          subtitle: extensionSubtitle([app.description, source]),
          value: status,
          showChevron: false,
          onTap: app.installUrl == null ? null : () => onOpenConnection(app),
          trailing: app.installUrl == null
              ? null
              : IconButton(
                  tooltip: context.tr('连接'),
                  onPressed: () => onOpenConnection(app),
                  icon: const Icon(Icons.open_in_new_rounded),
                ),
        );
      },
    );
  }

  (String, String?) _emptyCopy(BuildContext context) {
    if (query.isNotEmpty) {
      return (context.tr('没有匹配的 App'), null);
    }
    if (!supported || emptyReason == 'unsupported') {
      return (context.tr('当前 Codex 不支持 Apps'), context.tr('请更新 Codex 后刷新此页面'));
    }
    if (emptyReason == 'account_has_no_apps' || accountType == 'apiKey') {
      return (
        context.tr('当前 Codex 账号没有可访问的 Apps'),
        context.tr('Apps 取决于当前 Codex 登录账号和工作区权限'),
      );
    }
    return (context.tr('当前没有可用的 Apps'), context.tr('当前账号或工作区暂未提供 Apps'));
  }
}
