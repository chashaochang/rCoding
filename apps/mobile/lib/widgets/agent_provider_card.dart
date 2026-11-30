import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import '../theme/app_settings_style.dart';

class AgentProviderCard extends StatelessWidget {
  const AgentProviderCard({
    super.key,
    required this.provider,
    required this.onTap,
  });

  final AgentProviderConfigModel provider;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Material(
      color: colors.surface,
      borderRadius: AppSettingsStyle.panelRadius,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        key: ValueKey('agent-provider-card-${provider.id}'),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 20),
          child: Row(
            children: [
              Container(
                width: 42,
                height: 42,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: colors.primaryContainer,
                  borderRadius: AppSettingsStyle.controlRadius,
                ),
                child: Icon(
                  agentProviderTypeIcon(provider.type),
                  color: colors.onPrimaryContainer,
                  size: 22,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      provider.displayName,
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 8),
                    _ProviderStatusBadge(enabled: provider.enabled),
                    const SizedBox(height: 4),
                    Text(
                      provider.type.usesCliDefaults
                          ? agentProviderTypeLabel(provider.type)
                          : '${agentProviderTypeLabel(provider.type)} · '
                                '${AppText.current('模型')} ${provider.models.length}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: colors.onSurfaceVariant,
                      ),
                    ),
                    if (provider.baseUrl?.isNotEmpty == true) ...[
                      const SizedBox(height: 2),
                      Text(
                        provider.baseUrl!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.labelSmall?.copyWith(
                          color: colors.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 6),
              Icon(Icons.chevron_right_rounded, color: colors.onSurfaceVariant),
            ],
          ),
        ),
      ),
    );
  }
}

class _ProviderStatusBadge extends StatelessWidget {
  const _ProviderStatusBadge({required this.enabled});

  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final foreground = enabled ? colors.primary : colors.onSurfaceVariant;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: foreground.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        AppText.current(enabled ? '已启用' : '已停用'),
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: foreground,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}

String agentProviderTypeLabel(AgentProviderType type) {
  return AppText.current(switch (type) {
    AgentProviderType.codex => 'Codex 官方',
    AgentProviderType.openAiCompatible => 'OpenAI 兼容 API',
    AgentProviderType.claudeCode => 'Claude Code',
    AgentProviderType.piAgent => 'PI Agent',
    AgentProviderType.deepSeekHarness => 'DeepSeek Harness',
    AgentProviderType.antigravity => 'Antigravity CLI',
    AgentProviderType.devecoCode => 'DevEco Code',
  });
}

IconData agentProviderTypeIcon(AgentProviderType type) {
  return switch (type) {
    AgentProviderType.codex => Icons.auto_awesome_rounded,
    AgentProviderType.openAiCompatible => Icons.api_rounded,
    AgentProviderType.claudeCode => Icons.code_rounded,
    AgentProviderType.piAgent => Icons.psychology_alt_rounded,
    AgentProviderType.deepSeekHarness => Icons.account_tree_rounded,
    AgentProviderType.antigravity => Icons.terminal_rounded,
    AgentProviderType.devecoCode => Icons.terminal_rounded,
  };
}
