import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../services/gateway_connection_path_tracker.dart';
import 'app_modal_bottom_sheet.dart';
import 'settings_ui.dart';

String gatewayConnectionPathLabel(GatewayConnectionPathKind kind) {
  return switch (kind) {
    GatewayConnectionPathKind.unknown => AppText.current('等待确认'),
    GatewayConnectionPathKind.lanDirect => AppText.current('局域网直连'),
    GatewayConnectionPathKind.relay => AppText.current('中继连接'),
    GatewayConnectionPathKind.primaryDirect => AppText.current('主地址直连'),
  };
}

bool isEnteringRelay(
  GatewayConnectionPathSnapshot previous,
  GatewayConnectionPathSnapshot next,
) {
  return previous.kind != GatewayConnectionPathKind.relay &&
      next.kind == GatewayConnectionPathKind.relay;
}

const String relayConnectionNoticeId = 'gateway-relay-connection';
const Duration relayConnectionNoticeCooldown = Duration(seconds: 60);

bool shouldShowRelayConnectionNotice({
  required GatewayConnectionPathSnapshot previous,
  required GatewayConnectionPathSnapshot next,
  required DateTime? lastShownAt,
  required DateTime now,
}) {
  if (!isEnteringRelay(previous, next)) {
    return false;
  }
  if (lastShownAt == null) {
    return true;
  }
  final elapsed = now.difference(lastShownAt);
  return elapsed.isNegative || elapsed >= relayConnectionNoticeCooldown;
}

class GatewayConnectionPathBadge extends StatelessWidget {
  const GatewayConnectionPathBadge({
    super.key,
    required this.snapshot,
    required this.namespaceName,
    required this.onOpenDiagnostics,
    this.iconOnly = false,
  });

  final GatewayConnectionPathSnapshot snapshot;
  final String namespaceName;
  final VoidCallback onOpenDiagnostics;
  final bool iconOnly;

  @override
  Widget build(BuildContext context) {
    if (snapshot.kind != GatewayConnectionPathKind.relay) {
      return const SizedBox.shrink();
    }

    final colorScheme = Theme.of(context).colorScheme;
    final label = context.tr('中继连接');
    void openDetails() {
      unawaited(
        showGatewayConnectionPathDetails(
          context: context,
          snapshot: snapshot,
          namespaceName: namespaceName,
          onOpenDiagnostics: onOpenDiagnostics,
        ),
      );
    }

    if (iconOnly) {
      return Tooltip(
        message: label,
        child: Semantics(
          button: true,
          label: label,
          child: Material(
            key: const ValueKey('gateway-relay-path-badge'),
            color: Colors.transparent,
            shape: const CircleBorder(),
            child: InkWell(
              customBorder: const CircleBorder(),
              onTap: openDetails,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                child: Center(
                  child: Icon(
                    Icons.alt_route_rounded,
                    size: 18,
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    }

    return Material(
      key: const ValueKey('gateway-relay-path-badge'),
      color: colorScheme.primaryContainer.withValues(alpha: 0.72),
      shape: const StadiumBorder(),
      child: InkWell(
        customBorder: const StadiumBorder(),
        onTap: openDetails,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.alt_route_rounded,
                size: 16,
                color: colorScheme.onPrimaryContainer,
              ),
              const SizedBox(width: 6),
              Text(
                label,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: colorScheme.onPrimaryContainer,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

Future<void> showGatewayConnectionPathDetails({
  required BuildContext context,
  required GatewayConnectionPathSnapshot snapshot,
  required String namespaceName,
  required VoidCallback onOpenDiagnostics,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    isScrollControlled: true,
    builder: (sheetContext) {
      final gatewayId = snapshot.gatewayId?.trim() ?? '';
      final baseUrl = snapshot.baseUrl?.trim() ?? '';
      final confirmedAt = snapshot.confirmedAt;
      return SettingsBottomSheetFrame(
        title: sheetContext.tr('连接详情'),
        subtitle: snapshot.kind == GatewayConnectionPathKind.relay
            ? sheetContext.tr('当前通过 rCoding 中继服务器连接 Gateway。')
            : null,
        child: SettingsPanel(
          children: [
            SettingsInfoRow(
              icon: Icons.route_outlined,
              title: sheetContext.tr('当前连接'),
              value: gatewayConnectionPathLabel(snapshot.kind),
            ),
            const SettingsItemGap(),
            SettingsInfoRow(
              icon: Icons.layers_outlined,
              title: sheetContext.tr('空间'),
              value: namespaceName,
            ),
            if (gatewayId.isNotEmpty) ...[
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.dns_outlined,
                title: sheetContext.tr('Gateway ID'),
                value: gatewayId,
              ),
            ],
            if (baseUrl.isNotEmpty) ...[
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.link_rounded,
                title: sheetContext.tr('实际地址'),
                value: baseUrl,
              ),
            ],
            if (confirmedAt != null) ...[
              const SettingsItemGap(),
              SettingsInfoRow(
                icon: Icons.schedule_rounded,
                title: sheetContext.tr('本次连接时间'),
                value: _formatDateTime(confirmedAt),
              ),
            ],
            const SettingsItemGap(),
            SettingsActionRow(
              icon: Icons.health_and_safety_outlined,
              title: sheetContext.tr('连接诊断'),
              subtitle: sheetContext.tr('检查 Gateway 服务和当前连接状态'),
              onTap: () {
                Navigator.of(sheetContext).pop();
                onOpenDiagnostics();
              },
            ),
          ],
        ),
      );
    },
  );
}

String _formatDateTime(DateTime value) {
  final local = value.toLocal();
  return '${local.year}-${local.month.toString().padLeft(2, '0')}-'
      '${local.day.toString().padLeft(2, '0')} '
      '${local.hour.toString().padLeft(2, '0')}:'
      '${local.minute.toString().padLeft(2, '0')}';
}
