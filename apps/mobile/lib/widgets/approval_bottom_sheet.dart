import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/approval_request.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_settings_style.dart';

class ApprovalBottomSheet extends StatelessWidget {
  const ApprovalBottomSheet({
    super.key,
    required this.approvals,
    required this.submitting,
    required this.onResolve,
    this.providerDisplayName = 'AI 助手',
    this.errorMessage,
  });

  final List<ApprovalRequestModel> approvals;
  final bool submitting;
  final String providerDisplayName;
  final String? errorMessage;
  final Future<void> Function(ApprovalRequestModel approval, String decision)
  onResolve;

  @override
  Widget build(BuildContext context) {
    final normalizedProviderName = providerDisplayName.trim();
    final providerName =
        normalizedProviderName.isEmpty || normalizedProviderName == 'AI 助手'
        ? AppText.current('AI 助手')
        : normalizedProviderName;
    final trimmedError = errorMessage?.trim() ?? '';
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _ApprovalSheetHeader(
              count: approvals.length,
              providerDisplayName: providerName,
            ),
            if (trimmedError.isNotEmpty) ...[
              const SizedBox(height: 12),
              _ErrorBanner(text: trimmedError),
            ],
            const SizedBox(height: 14),
            Flexible(
              child: ConstrainedBox(
                constraints: BoxConstraints(
                  maxHeight: MediaQuery.sizeOf(context).height * 0.72,
                ),
                child: SingleChildScrollView(
                  child: Column(
                    children: [
                      for (final approval in approvals)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: _ApprovalRequestCard(
                            approval: approval,
                            submitting: submitting,
                            providerDisplayName: providerName,
                            onResolve: onResolve,
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ApprovalSheetHeader extends StatelessWidget {
  const _ApprovalSheetHeader({
    required this.count,
    required this.providerDisplayName,
  });

  final int count;
  final String providerDisplayName;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 36,
          height: 36,
          decoration: BoxDecoration(
            color: tokens.warningSoft,
            shape: BoxShape.circle,
          ),
          child: Icon(Icons.shield_outlined, color: tokens.warning),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                AppText.authorizationActionTitle(count),
                style: Theme.of(context).textTheme.titleLarge?.copyWith(
                  color: tokens.textPrimary,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                AppText.providerWaitingForApproval(providerDisplayName),
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _ApprovalRequestCard extends StatelessWidget {
  const _ApprovalRequestCard({
    required this.approval,
    required this.submitting,
    required this.providerDisplayName,
    required this.onResolve,
  });

  final ApprovalRequestModel approval;
  final bool submitting;
  final String providerDisplayName;
  final Future<void> Function(ApprovalRequestModel approval, String decision)
  onResolve;

  String _shortPath(String value) {
    final parts = value.split('/').where((item) => item.isNotEmpty).toList();
    if (parts.length < 2) {
      return value;
    }
    return '.../${parts[parts.length - 2]}/${parts.last}';
  }

  String _requestLabel(BuildContext context, String? method) {
    switch (method) {
      case 'item/commandExecution/requestApproval':
      case 'execCommandApproval':
      case 'antigravity/request_permission:execute':
      case 'deveco-code/request_permission:execute':
        return context.tr('命令执行');
      case 'item/fileChange/requestApproval':
      case 'applyPatchApproval':
      case 'antigravity/request_permission:edit':
      case 'antigravity/request_permission:write':
      case 'deveco-code/request_permission:edit':
      case 'deveco-code/request_permission:write':
        return context.tr('文件变更');
      case 'antigravity/request_permission:read':
      case 'deveco-code/request_permission:read':
        return context.tr('文件读取');
      default:
        return context.tr('授权请求');
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final command = approval.command?.trim() ?? '';
    final cwd = approval.cwd?.trim() ?? '';
    final requestMethod = approval.requestMethod?.trim() ?? '';
    final sourceEventType = approval.sourceEventType?.trim() ?? '';
    final rawEvent = approval.rawEvent?.trim() ?? '';
    final hasDebugFields =
        (approval.threadId ?? '').isNotEmpty ||
        (approval.turnId ?? '').isNotEmpty ||
        (approval.itemId ?? '').isNotEmpty ||
        (approval.backendRequestId ?? '').isNotEmpty;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: tokens.warningSoft.withValues(alpha: 0.42),
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                _ApprovalChip(label: _requestLabel(context, requestMethod)),
                if (cwd.isNotEmpty) ...[
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      _shortPath(cwd),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 12),
            Text(
              approval.summary.trim().isEmpty
                  ? AppText.providerAuthorizationRequest(providerDisplayName)
                  : approval.summary,
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                color: tokens.textPrimary,
                fontWeight: FontWeight.w600,
              ),
            ),
            if (approval.reason.trim().isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                approval.reason,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: tokens.textSecondary,
                  height: 1.35,
                ),
              ),
            ],
            if (approval.permissionMode case final mode?) ...[
              const SizedBox(height: 6),
              Text('${context.tr('权限模式')}：$mode'),
            ],
            if (approval.isAutoApproved) ...[
              const SizedBox(height: 10),
              _InfoBanner(text: context.tr('这个请求已按当前项目规则自动允许。')),
            ],
            if (command.isNotEmpty) ...[
              const SizedBox(height: 12),
              _CommandPreview(command: command),
            ],
            if (cwd.isNotEmpty || requestMethod.isNotEmpty) ...[
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  if (cwd.isNotEmpty)
                    _MetaPill(
                      icon: Icons.folder_outlined,
                      label: _shortPath(cwd),
                    ),
                  if (requestMethod.isNotEmpty)
                    _MetaPill(icon: Icons.key_outlined, label: requestMethod),
                ],
              ),
            ],
            if (rawEvent.isNotEmpty ||
                hasDebugFields ||
                sourceEventType.isNotEmpty) ...[
              const SizedBox(height: 8),
              _TechnicalDetails(
                approval: approval,
                rawEvent: rawEvent,
                sourceEventType: sourceEventType,
              ),
            ],
            const SizedBox(height: 16),
            _ApprovalActions(
              approval: approval,
              submitting: submitting,
              onResolve: onResolve,
            ),
          ],
        ),
      ),
    );
  }
}

class _ApprovalChip extends StatelessWidget {
  const _ApprovalChip({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
      decoration: BoxDecoration(
        color: tokens.warningSoft,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: tokens.warning,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}

class _InfoBanner extends StatelessWidget {
  const _InfoBanner({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tokens.successSoft,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Text(
        text,
        style: Theme.of(context).textTheme.bodySmall?.copyWith(
          color: tokens.success,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}

class _ErrorBanner extends StatelessWidget {
  const _ErrorBanner({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: tokens.dangerSoft,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.error_outline_rounded, size: 18, color: tokens.danger),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.danger,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _CommandPreview extends StatelessWidget {
  const _CommandPreview({required this.command});

  final String command;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colorScheme.inverseSurface,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: SelectableText(
        command,
        maxLines: 4,
        style: TextStyle(
          color: colorScheme.onInverseSurface,
          fontFamily: 'JetBrainsMono',
          fontFamilyFallback: const ['monospace'],
          fontSize: 12,
          height: 1.45,
        ),
      ),
    );
  }
}

class _MetaPill extends StatelessWidget {
  const _MetaPill({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
      decoration: BoxDecoration(
        color: tokens.neutralSoft,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: tokens.textSecondary),
          const SizedBox(width: 5),
          Flexible(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 220),
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: tokens.textSecondary,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _TechnicalDetails extends StatelessWidget {
  const _TechnicalDetails({
    required this.approval,
    required this.rawEvent,
    required this.sourceEventType,
  });

  final ApprovalRequestModel approval;
  final String rawEvent;
  final String sourceEventType;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final debugText =
        'threadId: ${approval.threadId ?? ''}\n'
        'turnId: ${approval.turnId ?? ''}\n'
        'itemId: ${approval.itemId ?? ''}\n'
        'backendRequestId: ${approval.backendRequestId ?? ''}';

    return Theme(
      data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
      child: ExpansionTile(
        tilePadding: EdgeInsets.zero,
        childrenPadding: EdgeInsets.zero,
        shape: const Border(),
        collapsedShape: const Border(),
        dense: true,
        title: Text(
          context.tr('查看技术细节'),
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: tokens.textMuted,
            fontWeight: FontWeight.w700,
          ),
        ),
        children: [
          if (sourceEventType.isNotEmpty)
            _TechnicalBlock(title: context.tr('来源事件'), body: sourceEventType),
          if ((approval.threadId ?? '').isNotEmpty ||
              (approval.turnId ?? '').isNotEmpty ||
              (approval.itemId ?? '').isNotEmpty ||
              (approval.backendRequestId ?? '').isNotEmpty)
            _TechnicalBlock(title: context.tr('调试字段'), body: debugText),
          if (rawEvent.isNotEmpty)
            _TechnicalBlock(title: context.tr('原始事件'), body: rawEvent),
        ],
      ),
    );
  }
}

class _TechnicalBlock extends StatelessWidget {
  const _TechnicalBlock({required this.title, required this.body});

  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: tokens.textSecondary,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 6),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: tokens.neutralSoft,
              borderRadius: AppSettingsStyle.controlRadius,
            ),
            child: SelectableText(
              body,
              style: TextStyle(
                fontFamily: 'JetBrainsMono',
                fontFamilyFallback: const ['monospace'],
                fontSize: 11,
                height: 1.4,
                color: tokens.textSecondary,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ApprovalActions extends StatelessWidget {
  const _ApprovalActions({
    required this.approval,
    required this.submitting,
    required this.onResolve,
  });

  final ApprovalRequestModel approval;
  final bool submitting;
  final Future<void> Function(ApprovalRequestModel approval, String decision)
  onResolve;

  @override
  Widget build(BuildContext context) {
    if (!approval.isPending) return const SizedBox.shrink();
    final tokens = context.appThemeTokens;
    final allowed = approval.allowedDecisions;
    return Wrap(
      spacing: 10,
      runSpacing: 10,
      children: [
        if (allowed.contains('approved'))
          FilledButton.icon(
            onPressed: submitting
                ? null
                : () => onResolve(approval, 'approved'),
            icon: const Icon(Icons.check_rounded),
            label: Text(context.trCompact('批准一次')),
          ),
        if (allowed.contains('always'))
          FilledButton.tonalIcon(
            onPressed: submitting ? null : () => onResolve(approval, 'always'),
            icon: const Icon(Icons.verified_user_outlined),
            label: Text(context.trCompact('总是允许')),
          ),
        if (allowed.contains('rejected'))
          FilledButton.tonalIcon(
            onPressed: submitting
                ? null
                : () => onResolve(approval, 'rejected'),
            icon: const Icon(Icons.close_rounded),
            label: Text(context.tr('拒绝')),
            style: FilledButton.styleFrom(
              foregroundColor: tokens.danger,
              backgroundColor: tokens.dangerSoft,
            ),
          ),
      ],
    );
  }
}
