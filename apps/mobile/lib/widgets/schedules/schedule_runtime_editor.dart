import '../../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../../models/runtime_model_catalog.dart';
import '../../models/schedule_configuration.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_sheet_content.dart';
import '../session_runtime_config_sheet.dart';
import '../session_runtime_quick_selector.dart';
import 'schedule_layout.dart';
import 'schedule_picker_sheet.dart';
import 'schedule_ui.dart';

class ScheduleRuntimeEditor extends StatelessWidget {
  const ScheduleRuntimeEditor({
    super.key,
    required this.input,
    required this.options,
    required this.onChanged,
  });
  final Map<String, dynamic> input;
  final ScheduleConfigurationOptionsModel options;
  final ValueChanged<Map<String, dynamic>> onChanged;

  @override
  Widget build(BuildContext context) {
    final heartbeat = input['executionMode'] == 'heartbeat';
    final provider = options.catalog.providerConfig(
      input['providerConfigId'] as String?,
    );
    final config = SessionRuntimeConfigDraft(
      model: input['model'] as String?,
      reasoningEffort: input['reasoningEffort'] as String?,
      serviceTier: input['serviceTier'] as String?,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (heartbeat)
          ScheduleHint(AppText.current('Provider、模型和权限沿用目标会话。'))
        else ...[
          ScheduleSelectRow(
            icon: Icons.hub_outlined,
            label: AppText.current('Agent Provider'),
            value: provider?.label ?? AppText.current('请选择可用的 Provider'),
            onTap: () async {
              final selected =
                  await showAppModalBottomSheet<RuntimeModelProviderModel>(
                    context: context,
                    isScrollControlled: true,
                    builder: (context) => SchedulePickerSheet(
                      title: AppText.current('选择 Provider'),
                      itemCount: options.catalog.providers.isEmpty
                          ? 1
                          : options.catalog.providers.length,
                      itemBuilder: (context, index) {
                        if (options.catalog.providers.isEmpty) {
                          return ScheduleHint(
                            AppText.current('暂无可用 Provider，请先在设置中配置。'),
                          );
                        }
                        final item = options.catalog.providers[index];
                        return AppSheetOption(
                          title: Text(item.label),
                          selected:
                              provider?.providerConfigId ==
                              item.providerConfigId,
                          enabled: item.enabled,
                          onTap: () => Navigator.pop(context, item),
                        );
                      },
                    ),
                  );
              if (selected != null &&
                  selected.providerConfigId != provider?.providerConfigId) {
                onChanged({
                  ...input,
                  'providerConfigId': selected.providerConfigId,
                  'model': null,
                  'reasoningEffort': null,
                  'serviceTier': null,
                });
              }
            },
          ),
          const SizedBox(height: 12),
          Text(
            AppText.current('模型与推理'),
            style: ScheduleType.secondary(context),
          ),
          const SizedBox(height: 4),
          Align(
            alignment: Alignment.centerLeft,
            child: IntrinsicWidth(
              child: SessionRuntimeQuickSelector(
                unifiedPanel: true,
                alignMenuToStart: true,
                providerHint: provider?.provider,
                startWithModels: true,
                minAnchorHeight: 48,
                menuHorizontalInset: 12,
                menuMaxWidth: 560,
                key: ValueKey(input['providerConfigId']),
                providerConfigId: input['providerConfigId'] as String?,
                modelLabel: config.modelLabel,
                selectedModel: config.model,
                effectiveModel: config.model ?? '',
                reasoningEffort: config.reasoningEffort,
                serviceTier: config.serviceTier,
                includePermissionMode: false,
                showContextUsage: false,
                enabled: provider != null,
                supportsModel: true,
                supportsReasoningEffort:
                    provider?.capabilities.runtimeConfig.reasoningEffort ??
                    false,
                allowUnsetReasoning: input['executionMode'] == 'assistant',
                supportsServiceTier:
                    provider?.capabilities.runtimeConfig.serviceTier ?? false,
                loadAvailableModels: () async => provider?.models ?? [],
                loadProviderCatalog: () async => provider,
                onSelected: (selection) async => onChanged({
                  ...input,
                  'model': selection.model,
                  'reasoningEffort': selection.reasoningEffort,
                  'serviceTier': selection.serviceTier,
                }),
              ),
            ),
          ),
        ],
      ],
    );
  }
}

Future<Set<String>?> selectScheduleChannels(
  BuildContext context,
  ScheduleConfigurationOptionsModel options,
  Set<String> initial,
) => showAppModalBottomSheet<Set<String>>(
  context: context,
  isScrollControlled: true,
  builder: (context) => _ChannelPicker(options: options, initial: initial),
);

class _ChannelPicker extends StatefulWidget {
  const _ChannelPicker({required this.options, required this.initial});
  final ScheduleConfigurationOptionsModel options;
  final Set<String> initial;
  @override
  State<_ChannelPicker> createState() => _ChannelPickerState();
}

class _ChannelPickerState extends State<_ChannelPicker> {
  late final Set<String> _selected = {...widget.initial};
  @override
  Widget build(BuildContext context) {
    final removed = _selected
        .where((id) => !widget.options.channels.any((c) => c.id == id))
        .toList();
    return SchedulePickerSheet(
      title: AppText.current('通知渠道'),
      subtitle: AppText.current('最多选择 5 个；取消不改变当前设置。'),
      itemCount:
          widget.options.channels.length +
          removed.length +
          (widget.options.channels.isEmpty ? 1 : 0),
      itemBuilder: (context, index) {
        if (index < widget.options.channels.length) {
          final channel = widget.options.channels[index];
          return CheckboxListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 12,
              vertical: 8,
            ),
            title: Text(channel.name, style: ScheduleType.section(context)),
            subtitle: channel.ready
                ? null
                : Text(
                    AppText.current('暂不可用，可取消选择后保存'),
                    style: ScheduleType.secondary(context),
                  ),
            value: _selected.contains(channel.id),
            onChanged:
                (!channel.ready || _selected.length >= 5) &&
                    !_selected.contains(channel.id)
                ? null
                : (value) => setState(() {
                    value == true
                        ? _selected.add(channel.id)
                        : _selected.remove(channel.id);
                  }),
          );
        }
        final removedIndex = index - widget.options.channels.length;
        if (removedIndex < removed.length) {
          return CheckboxListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 12,
              vertical: 8,
            ),
            title: Text(
              AppText.current('渠道已移除'),
              style: ScheduleType.section(context),
            ),
            value: true,
            onChanged: (_) =>
                setState(() => _selected.remove(removed[removedIndex])),
          );
        }
        return ScheduleHint(AppText.current('暂无通知渠道，可先仅保留执行记录。'));
      },
      footer: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          FilledButton(
            onPressed: () => Navigator.pop(context, _selected),
            child: Text(AppText.current('完成')),
          ),
          const SizedBox(height: 8),
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(AppText.current('取消')),
          ),
        ],
      ),
    );
  }
}
