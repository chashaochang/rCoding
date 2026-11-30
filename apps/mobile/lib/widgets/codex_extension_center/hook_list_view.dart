import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/codex_extension.dart';
import '../settings_ui.dart';
import 'extension_list_states.dart';

class HookListView extends StatelessWidget {
  const HookListView({super.key, required this.items, required this.query});

  final List<CodexHookModel> items;
  final String query;

  @override
  Widget build(BuildContext context) {
    final visible = items
        .where((hook) {
          return query.isEmpty ||
              hook.name.toLowerCase().contains(query) ||
              hook.eventName.toLowerCase().contains(query) ||
              hook.source.toLowerCase().contains(query) ||
              (hook.pluginId?.toLowerCase().contains(query) ?? false);
        })
        .toList(growable: false);
    if (visible.isEmpty) {
      return ExtensionListEmpty(
        title: context.tr('没有配置 Hooks'),
        icon: Icons.webhook_outlined,
      );
    }
    return ListView.separated(
      itemCount: visible.length,
      separatorBuilder: (_, _) => const SettingsItemGap(),
      itemBuilder: (context, index) {
        final hook = visible[index];
        final metadata = extensionSubtitle([
          hook.eventName,
          hook.handlerType,
          hook.pluginId ?? hook.source,
          hook.timeoutSec > 0 ? '${hook.timeoutSec}s' : null,
        ]);
        return SettingsInfoRow(
          icon: Icons.webhook_outlined,
          title: hook.name,
          subtitle: extensionSubtitle([hook.statusMessage, metadata]),
          value: hook.enabled ? context.tr('已启用') : context.tr('已停用'),
        );
      },
    );
  }
}
