import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/codex_extension.dart';
import '../settings_ui.dart';
import 'extension_list_states.dart';

class SkillListView extends StatelessWidget {
  const SkillListView({
    super.key,
    required this.items,
    required this.query,
    required this.updatingIds,
    required this.onChanged,
  });

  final List<CodexSkillModel> items;
  final String query;
  final Set<String> updatingIds;
  final void Function(CodexSkillModel skill, bool enabled) onChanged;

  @override
  Widget build(BuildContext context) {
    final visible = items
        .where((skill) {
          return query.isEmpty ||
              skill.displayName.toLowerCase().contains(query) ||
              skill.name.toLowerCase().contains(query) ||
              skill.description.toLowerCase().contains(query);
        })
        .toList(growable: false);
    if (visible.isEmpty) {
      return ExtensionListEmpty(
        title: context.tr('没有找到 Skill'),
        icon: Icons.auto_awesome_outlined,
      );
    }
    return ListView.separated(
      itemCount: visible.length,
      separatorBuilder: (_, _) => const SettingsItemGap(),
      itemBuilder: (context, index) {
        final skill = visible[index];
        final updating = updatingIds.contains(skill.id);
        return SettingsSwitchRow(
          icon: Icons.auto_awesome_outlined,
          title: skill.displayName,
          subtitle: skill.shortDescription ?? skill.description,
          value: skill.enabled,
          enabled: !updating,
          onChanged: updating ? null : (enabled) => onChanged(skill, enabled),
        );
      },
    );
  }
}
