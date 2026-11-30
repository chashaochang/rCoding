import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/codex_extension.dart';
import '../settings_ui.dart';
import 'extension_list_states.dart';

class McpListView extends StatelessWidget {
  const McpListView({
    super.key,
    required this.items,
    required this.query,
    required this.connectingNames,
    required this.onConnect,
  });

  final List<CodexMcpServerModel> items;
  final String query;
  final Set<String> connectingNames;
  final ValueChanged<CodexMcpServerModel> onConnect;

  @override
  Widget build(BuildContext context) {
    final visible = items
        .where((server) {
          return query.isEmpty ||
              server.name.toLowerCase().contains(query) ||
              (server.title?.toLowerCase().contains(query) ?? false) ||
              (server.description?.toLowerCase().contains(query) ?? false);
        })
        .toList(growable: false);
    if (visible.isEmpty) {
      return ExtensionListEmpty(
        title: context.tr('没有可用的 MCP Server'),
        icon: Icons.hub_outlined,
      );
    }
    return ListView.separated(
      itemCount: visible.length,
      separatorBuilder: (_, _) => const SettingsItemGap(),
      itemBuilder: (context, index) {
        final server = visible[index];
        final connecting = connectingNames.contains(server.name);
        final connected = _isConnected(server.authStatus);
        final metrics =
            '${server.toolCount} ${context.tr('工具')} · '
            '${server.resourceCount} ${context.tr('资源')}';
        return SettingsActionRow(
          icon: Icons.hub_outlined,
          title: server.title ?? server.name,
          subtitle: extensionSubtitle([server.description, metrics]),
          value: _authLabel(context, server.authStatus),
          showChevron: false,
          onTap: connected || connecting ? null : () => onConnect(server),
          trailing: connected
              ? const Icon(Icons.check_circle_outline_rounded, size: 21)
              : SizedBox.square(
                  dimension: 48,
                  child: connecting
                      ? const Padding(
                          padding: EdgeInsets.all(9),
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : IconButton.filledTonal(
                          tooltip: context.tr('连接'),
                          onPressed: () => onConnect(server),
                          icon: const Icon(Icons.link_rounded, size: 19),
                        ),
                ),
        );
      },
    );
  }
}

bool _isConnected(String status) {
  final normalized = status.toLowerCase();
  return normalized.contains('oauth') ||
      normalized.contains('token') ||
      normalized == 'notrequired' ||
      normalized == 'none';
}

String _authLabel(BuildContext context, String status) {
  final normalized = status.toLowerCase();
  if (normalized.contains('oauth')) return context.tr('OAuth 已连接');
  if (normalized.contains('token')) return context.tr('令牌已配置');
  if (normalized == 'notrequired' || normalized == 'none') {
    return context.tr('无需登录');
  }
  return context.tr('未登录');
}
