import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/agent_preset_catalog.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_theme_tokens.dart';
import 'app_modal_bottom_sheet.dart';
import 'app_sheet_content.dart';

class SessionAgentPresetSelector extends StatefulWidget {
  const SessionAgentPresetSelector({
    super.key,
    required this.provider,
    required this.providerConfigId,
    required this.selectedPreset,
    required this.enabled,
    this.supported = true,
    this.compact = false,
    required this.loadPresets,
    required this.onChanged,
  });

  final String provider;
  final String? providerConfigId;
  final String? selectedPreset;
  final bool enabled;
  final bool supported;
  final bool compact;
  final Future<AgentPresetCatalogModel> Function() loadPresets;
  final ValueChanged<String?> onChanged;

  @override
  State<SessionAgentPresetSelector> createState() =>
      _SessionAgentPresetSelectorState();
}

class _SessionAgentPresetSelectorState
    extends State<SessionAgentPresetSelector> {
  List<AgentPresetOptionModel> _presets = const [];
  String? _selectedPreset;
  bool _loading = false;
  bool _loadFailed = false;
  int _loadGeneration = 0;

  bool get _supported =>
      widget.supported && (widget.providerConfigId?.trim().isNotEmpty ?? false);

  @override
  void initState() {
    super.initState();
    _selectedPreset = _normalize(widget.selectedPreset);
    if (_supported) {
      unawaited(_load());
    }
  }

  @override
  void didUpdateWidget(covariant SessionAgentPresetSelector oldWidget) {
    super.didUpdateWidget(oldWidget);
    final sourceChanged =
        oldWidget.provider != widget.provider ||
        oldWidget.providerConfigId != widget.providerConfigId;
    if (sourceChanged) {
      _loadGeneration += 1;
      _presets = const [];
      _selectedPreset = _normalize(widget.selectedPreset);
      _loading = false;
      _loadFailed = false;
      if (_supported) {
        unawaited(_load());
      }
      return;
    }
    final nextSelected = _normalize(widget.selectedPreset);
    if (nextSelected != _selectedPreset &&
        (nextSelected == null ||
            _presets.any(
              (preset) => preset.id == nextSelected && preset.available,
            ))) {
      setState(() => _selectedPreset = nextSelected);
    }
  }

  String? _normalize(String? value) {
    final normalized = value?.trim() ?? '';
    return normalized.isEmpty ? null : normalized;
  }

  AgentPresetOptionModel? _selectedOption() {
    final selected = _selectedPreset;
    if (selected == null) {
      return null;
    }
    for (final preset in _presets) {
      if (preset.id == selected) {
        return preset;
      }
    }
    return null;
  }

  Future<void> _load() async {
    if (!_supported || _loading) {
      return;
    }
    final generation = ++_loadGeneration;
    setState(() {
      _loading = true;
      _loadFailed = false;
    });
    try {
      final catalog = await widget.loadPresets();
      if (!mounted || generation != _loadGeneration) {
        return;
      }
      final presets = catalog.presets
          .take(AgentPresetCatalogModel.maxPresets)
          .toList(growable: false);
      final requested = _normalize(widget.selectedPreset);
      AgentPresetOptionModel? resolved;
      for (final preset in presets) {
        if (preset.available && preset.id == requested) {
          resolved = preset;
          break;
        }
      }
      if (resolved == null) {
        for (final preset in presets) {
          if (preset.available && preset.isDefault) {
            resolved = preset;
            break;
          }
        }
      }
      if (resolved == null) {
        for (final preset in presets) {
          if (preset.available) {
            resolved = preset;
            break;
          }
        }
      }
      setState(() {
        _presets = presets;
        _selectedPreset = resolved?.id;
        _loading = false;
      });
      if (resolved?.id != requested) {
        widget.onChanged(resolved?.id);
      }
    } catch (_) {
      if (!mounted || generation != _loadGeneration) {
        return;
      }
      setState(() {
        _presets = const [];
        _selectedPreset = null;
        _loading = false;
        _loadFailed = true;
      });
      if (_normalize(widget.selectedPreset) != null) {
        widget.onChanged(null);
      }
    }
  }

  Future<void> _choosePreset() async {
    if (!widget.enabled || _presets.isEmpty) {
      return;
    }
    final selected = await showAppModalBottomSheet<AgentPresetOptionModel>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 16),
          children: [
            AppSheetHeader(
              title: context.tr('选择 Agent 模式'),
              padding: const EdgeInsets.fromLTRB(8, 0, 8, 16),
            ),
            for (final preset in _presets)
              AppSheetOption(
                key: ValueKey('session-agent-preset-option-${preset.id}'),
                enabled: preset.available,
                leading: const Icon(Icons.psychology_alt_outlined),
                title: Text(preset.name),
                subtitle: Text(
                  preset.broken ??
                      preset.description ??
                      AppText.current('Harness 原生 Agent 模式'),
                ),
                selected: preset.id == _selectedPreset,
                onTap: preset.available
                    ? () => Navigator.of(context).pop(preset)
                    : null,
              ),
          ],
        ),
      ),
    );
    if (selected == null || !mounted || selected.id == _selectedPreset) {
      return;
    }
    setState(() => _selectedPreset = selected.id);
    widget.onChanged(selected.id);
  }

  @override
  Widget build(BuildContext context) {
    if (!_supported) {
      return const SizedBox.shrink();
    }
    if (_loading) {
      return _PresetSelectorShell(
        compact: widget.compact,
        icon: const SizedBox.square(
          dimension: 16,
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
        label: AppText.current('正在加载 Agent 模式...'),
      );
    }
    final selected = _selectedOption();
    if (_loadFailed || selected == null) {
      return _PresetSelectorShell(
        compact: widget.compact,
        icon: const Icon(Icons.psychology_alt_outlined, size: 18),
        label: AppText.current('默认模式'),
        subtitle: _loadFailed
            ? AppText.current('Agent 模式暂时不可用')
            : AppText.current('跟随 Harness 默认模式'),
        trailing: _loadFailed
            ? IconButton(
                tooltip: AppText.current('重新加载'),
                onPressed: widget.enabled ? () => unawaited(_load()) : null,
                icon: const Icon(Icons.refresh_rounded, size: 18),
              )
            : null,
      );
    }
    return Material(
      color: Colors.transparent,
      child: InkWell(
        key: const ValueKey('session-agent-preset-selector'),
        onTap: widget.enabled ? () => unawaited(_choosePreset()) : null,
        borderRadius: AppSettingsStyle.controlRadius,
        child: _PresetSelectorShell(
          compact: widget.compact,
          icon: const Icon(Icons.psychology_alt_outlined, size: 18),
          label: selected.name,
          subtitle: selected.description ?? AppText.current('Agent 模式'),
          trailing: const Icon(Icons.expand_more_rounded, size: 20),
        ),
      ),
    );
  }
}

class _PresetSelectorShell extends StatelessWidget {
  const _PresetSelectorShell({
    required this.compact,
    required this.icon,
    required this.label,
    this.subtitle,
    this.trailing,
  });

  final bool compact;
  final Widget icon;
  final String label;
  final String? subtitle;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      constraints: BoxConstraints(minHeight: compact ? 42 : 48),
      padding: EdgeInsets.symmetric(
        horizontal: compact ? 10 : 12,
        vertical: compact ? 7 : 9,
      ),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        children: [
          icon,
          const SizedBox(width: 9),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(
                    context,
                  ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w700),
                ),
                if (subtitle != null && subtitle!.isNotEmpty)
                  Text(
                    subtitle!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
              ],
            ),
          ),
          if (trailing != null) ...[const SizedBox(width: 8), trailing!],
        ],
      ),
    );
  }
}
