import '../l10n/app_text.dart';

const sessionPermissionModes = <String>['ask', 'auto', 'full'];

String normalizeSessionPermissionMode(String? value) {
  final normalized = value?.trim().toLowerCase();
  return sessionPermissionModes.contains(normalized) ? normalized! : 'ask';
}

String sessionPermissionModeLabel(String? value) {
  return switch (normalizeSessionPermissionMode(value)) {
    'auto' => AppText.current('帮我批准'),
    'full' => AppText.current('完全访问'),
    _ => AppText.current('请求批准'),
  };
}

String sessionPermissionModeDescription(String? value) {
  return switch (normalizeSessionPermissionMode(value)) {
    'auto' => AppText.current('风险操作由当前 AI 助手自动审查。'),
    'full' => AppText.current('可访问网络和服务器上的文件。'),
    _ => AppText.current('编辑外部文件和使用网络时询问。'),
  };
}
