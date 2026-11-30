import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import 'agent_provider_card.dart';
import 'app_modal_bottom_sheet.dart';
import 'app_sheet_content.dart';

Future<AgentProviderType?> showAgentProviderTypeSheet(
  BuildContext context, {
  VoidCallback? onImport,
}) {
  return showAppModalBottomSheet<AgentProviderType>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (context) => AgentProviderTypeSheet(onImport: onImport),
  );
}

class AgentProviderTypeSheet extends StatelessWidget {
  const AgentProviderTypeSheet({super.key, this.onImport});
  final VoidCallback? onImport;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
        child: ListView(
          key: const ValueKey('agent-provider-type-sheet'),
          shrinkWrap: true,
          padding: EdgeInsets.zero,
          children: [
            AppSheetHeader(
              title: context.tr('选择 Provider 类型'),
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
            ),
            if (onImport != null)
              AppSheetOption(
                leading: const Icon(Icons.file_download_outlined),
                title: Text(context.tr('从 Codex 导入')),
                subtitle: Text(context.tr('使用已有的 Provider 配置')),
                onTap: () {
                  onImport!();
                  Navigator.of(context).pop();
                },
              ),
            for (final type in AgentProviderType.values)
              AppSheetOption(
                key: ValueKey('agent-provider-type-${type.wireValue}'),
                leading: Icon(agentProviderTypeIcon(type)),
                title: Text(agentProviderTypeLabel(type)),
                subtitle: Text(_typeDescription(type)),
                onTap: () => Navigator.of(context).pop(type),
              ),
          ],
        ),
      ),
    );
  }

  String _typeDescription(AgentProviderType type) {
    return AppText.current(switch (type) {
      AgentProviderType.codex => '使用 Codex CLI 官方或自定义 API',
      AgentProviderType.openAiCompatible => '接入 OpenAI 协议兼容服务',
      AgentProviderType.claudeCode => '使用本机 Claude Code CLI',
      AgentProviderType.piAgent => '使用 PI Agent 多模型运行时',
      AgentProviderType.deepSeekHarness => '使用 DeepSeek Harness 运行时',
      AgentProviderType.antigravity => '使用本机 Antigravity CLI',
      AgentProviderType.devecoCode => '使用本机 DevEco Code CLI',
    });
  }
}
