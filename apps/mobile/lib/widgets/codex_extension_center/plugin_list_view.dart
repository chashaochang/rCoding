import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/codex_extension.dart';
import '../settings_ui.dart';
import 'extension_list_states.dart';

class PluginListView extends StatelessWidget {
  const PluginListView({
    super.key,
    required this.items,
    required this.query,
    required this.updatingIds,
    required this.onToggleInstalled,
  });

  final List<CodexPluginModel> items;
  final String query;
  final Set<String> updatingIds;
  final ValueChanged<CodexPluginModel> onToggleInstalled;

  @override
  Widget build(BuildContext context) {
    final visible = items
        .where((plugin) {
          return query.isEmpty ||
              plugin.displayName.toLowerCase().contains(query) ||
              plugin.name.toLowerCase().contains(query) ||
              (plugin.description?.toLowerCase().contains(query) ?? false) ||
              plugin.marketplaceName.toLowerCase().contains(query);
        })
        .toList(growable: false);
    if (visible.isEmpty) {
      return ExtensionListEmpty(
        title: context.tr('没有找到插件'),
        icon: Icons.extension_outlined,
      );
    }
    return ListView.separated(
      itemCount: visible.length,
      separatorBuilder: (_, _) => const SettingsItemGap(),
      itemBuilder: (context, index) {
        final plugin = visible[index];
        final updating = updatingIds.contains(plugin.id);
        final versions =
            plugin.localVersion != null &&
                plugin.version != null &&
                plugin.localVersion != plugin.version
            ? '${context.tr('本地')} ${plugin.localVersion} · ${context.tr('最新')} ${plugin.version}'
            : plugin.localVersion ?? plugin.version;
        final metadata = extensionSubtitle([
          plugin.marketplaceName,
          _sourceLabel(context, plugin.sourceType),
          versions,
          plugin.installed ? context.tr('已安装') : context.tr('未安装'),
        ]);
        return SettingsActionRow(
          icon: Icons.extension_outlined,
          title: plugin.displayName,
          subtitle: extensionSubtitle([plugin.description, metadata]),
          showChevron: false,
          onTap: updating ? null : () => onToggleInstalled(plugin),
          trailing: SizedBox.square(
            dimension: 38,
            child: updating
                ? const Padding(
                    padding: EdgeInsets.all(9),
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : IconButton.filledTonal(
                    tooltip: plugin.installed
                        ? context.tr('卸载')
                        : context.tr('安装'),
                    onPressed: () => onToggleInstalled(plugin),
                    icon: Icon(
                      plugin.installed
                          ? Icons.delete_outline_rounded
                          : Icons.download_rounded,
                      size: 19,
                    ),
                  ),
          ),
        );
      },
    );
  }
}

String _sourceLabel(BuildContext context, String sourceType) {
  return switch (sourceType) {
    'local' => context.tr('本地来源'),
    'git' => 'Git',
    'npm' => 'npm',
    'remote' => context.tr('远程来源'),
    _ => context.tr('来源未知'),
  };
}
