import 'package:flutter/widgets.dart';

import '../../l10n/app_text.dart';
import '../../models/extension_center.dart';

String extensionSourceDisplayName(
  BuildContext context,
  ExtensionSourceModel source,
) {
  if (source.sourceId == ExtensionSourceModel.codexSourceId &&
      source.providerId == null) {
    return context.tr('Codex（Gateway 环境）');
  }
  return source.displayName;
}

String extensionSourceSubtitle(
  BuildContext context,
  ExtensionSourceModel source,
) =>
    '${_runtimeLabel(context, source.runtime)} · '
    '${_availabilityLabel(context, source.availability)}';

String _runtimeLabel(BuildContext context, ExtensionRuntimeType runtimeType) {
  return switch (runtimeType) {
    ExtensionRuntimeType.codex => 'Codex',
    ExtensionRuntimeType.claudeCode => 'Claude Code',
    ExtensionRuntimeType.deepSeekHarness => 'DeepSeek Harness',
    ExtensionRuntimeType.piAgent => 'PI Agent',
    ExtensionRuntimeType.unknown => context.tr('未知运行时'),
  };
}

String _availabilityLabel(
  BuildContext context,
  ExtensionSourceAvailability availability,
) {
  return switch (availability) {
    ExtensionSourceAvailability.available => context.tr('可用'),
    ExtensionSourceAvailability.disabled => context.tr('已停用'),
    ExtensionSourceAvailability.unavailable => context.tr('暂不可用'),
    ExtensionSourceAvailability.isolated => context.tr('来源隔离'),
    ExtensionSourceAvailability.unknown => context.tr('状态未知'),
  };
}
