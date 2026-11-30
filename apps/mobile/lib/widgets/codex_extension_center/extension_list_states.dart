import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../settings_ui.dart';

class ExtensionListLoading extends StatelessWidget {
  const ExtensionListLoading({super.key});

  @override
  Widget build(BuildContext context) {
    return SettingsLoadingState(label: context.tr('正在加载扩展...'));
  }
}

class ExtensionListEmpty extends StatelessWidget {
  const ExtensionListEmpty({
    super.key,
    required this.title,
    required this.icon,
    this.message,
  });

  final String title;
  final IconData icon;
  final String? message;

  @override
  Widget build(BuildContext context) {
    return SettingsErrorState(title: title, message: message, icon: icon);
  }
}

class ExtensionListFailure extends StatelessWidget {
  const ExtensionListFailure({
    super.key,
    required this.message,
    required this.onRetry,
  });

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return SettingsErrorState(
      title: context.tr('扩展加载失败'),
      message: message,
      onRetry: onRetry,
    );
  }
}

String extensionSubtitle(Iterable<String?> values) {
  return values
      .map((value) => value?.trim() ?? '')
      .where((value) => value.isNotEmpty)
      .join(' · ');
}
