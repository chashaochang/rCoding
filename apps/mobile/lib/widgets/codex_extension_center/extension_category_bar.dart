import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/extension_center.dart';

class ExtensionCategoryBar extends StatelessWidget {
  const ExtensionCategoryBar({
    super.key,
    required this.categories,
    required this.selected,
    required this.onSelected,
  });

  final List<ExtensionCategoryModel> categories;
  final String selected;
  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: 2),
      child: Row(
        children: categories
            .map((category) {
              return Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  key: ValueKey('extension-category-${category.id}'),
                  selected: selected == category.id,
                  onSelected: (_) => onSelected(category.id),
                  avatar: Icon(extensionCategoryIcon(category.id), size: 17),
                  label: Text(context.tr(category.label)),
                  showCheckmark: false,
                  visualDensity: VisualDensity.standard,
                  materialTapTargetSize: MaterialTapTargetSize.padded,
                ),
              );
            })
            .toList(growable: false),
      ),
    );
  }
}

IconData extensionCategoryIcon(String categoryId) {
  return switch (categoryId) {
    'skills' => Icons.auto_awesome_outlined,
    'plugins' || 'extensions' => Icons.extension_outlined,
    'apps' => Icons.apps_rounded,
    'mcp' => Icons.hub_outlined,
    'hooks' => Icons.webhook_outlined,
    'agent-presets' => Icons.tune_rounded,
    'agents' => Icons.smart_toy_outlined,
    'prompts' => Icons.chat_bubble_outline_rounded,
    'status' => Icons.info_outline_rounded,
    _ => Icons.category_outlined,
  };
}
