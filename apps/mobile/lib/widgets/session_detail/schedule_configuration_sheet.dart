import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/runtime_model_catalog.dart';
import '../../models/schedule_configuration.dart';
import '../../models/schedule_draft.dart';

typedef ScheduleConfigurationLoader =
    Future<ScheduleConfigurationData> Function();
typedef ScheduleConfigurationSaver =
    Future<ScheduleDraftModel> Function(
      Map<String, dynamic> settings,
      int? expectedVersion,
    );

class ScheduleConfigurationSheet extends StatefulWidget {
  const ScheduleConfigurationSheet({
    super.key,
    required this.load,
    required this.save,
  });

  final ScheduleConfigurationLoader load;
  final ScheduleConfigurationSaver save;

  @override
  State<ScheduleConfigurationSheet> createState() =>
      _ScheduleConfigurationSheetState();
}

class _ScheduleConfigurationSheetState
    extends State<ScheduleConfigurationSheet> {
  ScheduleConfigurationData? _data;
  String? _providerId;
  String? _model;
  String _notificationMode = 'none';
  final Set<String> _channels = {};
  bool _loading = true;
  bool _saving = false;
  String _error = '';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = '';
    });
    try {
      final data = await widget.load();
      if (!mounted) return;
      setState(() {
        _data = data;
        _providerId = data.input.providerConfigId;
        _model = data.input.model;
        _notificationMode =
            data.input.notificationMode ??
            (data.input.notificationChannelIds.isEmpty ? 'none' : 'channels');
        _channels
          ..clear()
          ..addAll(data.input.notificationChannelIds);
      });
    } catch (error) {
      if (mounted) {
        setState(() {
          _error = error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
        });
      }
    }
  }

  RuntimeModelProviderModel? get _provider =>
      _data?.options.catalog.providerConfig(_providerId);
  bool get _heartbeat => _data?.input.executionMode == 'heartbeat';

  Future<void> _save() async {
    final data = _data;
    if (_saving || _loading || data == null) return;
    String? validation;
    if (!_heartbeat && (_provider == null || !_provider!.enabled)) {
      validation = context.tr('请选择可用的 Provider。');
    } else if (!_heartbeat &&
        !_provider!.models.any((item) => item.id == _model)) {
      validation = context.tr('请选择该 Provider 下的可用模型。');
    } else if (_notificationMode == 'channels' &&
        (_channels.isEmpty ||
            _channels.length > 5 ||
            _channels.any(
              (id) => !data.options.channels.any(
                (item) => item.id == id && item.ready,
              ),
            ))) {
      validation = context.tr('请选择一至五个已就绪的通知渠道。');
    }
    if (validation != null) {
      setState(() {
        _error = validation!;
      });
      return;
    }
    setState(() {
      _saving = true;
      _error = '';
    });
    try {
      final sameRuntime =
          data.input.providerConfigId == _providerId &&
          data.input.model == _model;
      final selectedModel = _provider?.models
          .where((item) => item.id == _model)
          .firstOrNull;
      final updated = await widget.save({
        if (!_heartbeat) ...{
          'providerConfigId': _providerId,
          'model': _model,
          // 只调整通知时保留推理选项；切换模型时不携带旧模型的专属参数。
          'reasoningEffort':
              sameRuntime &&
                  (selectedModel?.supportedReasoningEfforts.contains(
                        data.input.reasoningEffort,
                      ) ??
                      false)
              ? data.input.reasoningEffort
              : null,
          'serviceTier':
              sameRuntime &&
                  (selectedModel?.supportedServiceTiers.contains(
                        data.input.serviceTier,
                      ) ??
                      false)
              ? data.input.serviceTier
              : null,
        },
        'notificationMode': _notificationMode,
        'notificationChannelIds': _notificationMode == 'channels'
            ? _channels.toList(growable: false)
            : <String>[],
      }, data.expectedVersion);
      if (!mounted) return;
      setState(() {
        _saving = false;
      });
      Navigator.of(context).pop(updated);
    } catch (error) {
      if (mounted) {
        setState(() {
          _error = error.toString().replaceFirst('Exception: ', '');
          _saving = false;
        });
      }
    }
  }

  Widget _select({
    required String id,
    required String label,
    required String? value,
    required List<DropdownMenuItem<String>> items,
    required ValueChanged<String?> onChanged,
    bool disabled = false,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: DropdownButtonFormField<String>(
        key: ValueKey('$id:$value'),
        initialValue: value,
        isExpanded: true,
        itemHeight: null,
        decoration: InputDecoration(
          labelText: label,
          border: const OutlineInputBorder(),
        ),
        items: items,
        onChanged: disabled || _saving ? null : onChanged,
      ),
    );
  }

  DropdownMenuItem<String> _item(
    String value,
    String label, {
    bool enabled = true,
  }) => DropdownMenuItem(
    value: value,
    enabled: enabled,
    child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
  );

  @override
  Widget build(BuildContext context) {
    final data = _data;
    final providers =
        data?.options.catalog.providers
            .where((item) => item.enabled && item.providerConfigId != null)
            .toList() ??
        <RuntimeModelProviderModel>[];
    final models = _provider?.models ?? <RuntimeModelOptionModel>[];
    final channels = <String, ScheduleNotificationChannelModel>{
      for (final channel
          in data?.options.channels ?? <ScheduleNotificationChannelModel>[])
        channel.id: channel,
      for (final id in _channels)
        if (!(data?.options.channels.any((channel) => channel.id == id) ??
            false))
          id: ScheduleNotificationChannelModel(
            id: id,
            name:
                data?.input.notificationChannelNames[id] ?? context.tr('原通知渠道'),
            ready: false,
          ),
    };
    return PopScope(
      canPop: !_saving,
      child: SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(context).height * .88,
            maxWidth: 600,
          ),
          child: SingleChildScrollView(
            padding: EdgeInsets.fromLTRB(
              20,
              20,
              20,
              20 + MediaQuery.viewInsetsOf(context).bottom,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  context.tr('修改任务配置'),
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                const SizedBox(height: 12),
                Text(context.tr('确认后从下一次执行生效，正在运行的任务保持原配置。')),
                const SizedBox(height: 20),
                if (_loading)
                  const Center(child: CircularProgressIndicator())
                else if (data != null) ...[
                  if (_heartbeat) ...[
                    Text(context.tr('此任务沿用目标会话的 Provider 和模型。')),
                    const SizedBox(height: 12),
                  ],
                  _select(
                    id: 'schedule-provider',
                    label: context.tr('Provider'),
                    value: _providerId,
                    disabled: _heartbeat,
                    items: [
                      for (final provider in providers)
                        _item(provider.providerConfigId!, provider.label),
                      if (_providerId != null &&
                          !providers.any(
                            (item) => item.providerConfigId == _providerId,
                          ))
                        _item(
                          _providerId!,
                          '${data.input.providerDisplayName ?? context.tr('原 Provider')} (${context.tr('不可用')})',
                          enabled: false,
                        ),
                    ],
                    onChanged: (value) => setState(() {
                      _providerId = value;
                      _model = _provider?.defaultModelOption?.id;
                      _error = '';
                    }),
                  ),
                  _select(
                    id: 'schedule-model',
                    label: context.tr('模型'),
                    value: _model,
                    disabled: _heartbeat,
                    items: [
                      for (final model in models) _item(model.id, model.label),
                      if (_model != null &&
                          !models.any((item) => item.id == _model))
                        _item(
                          _model!,
                          '$_model (${context.tr('不可用')})',
                          enabled: false,
                        ),
                    ],
                    onChanged: (value) => setState(() {
                      _model = value;
                      _error = '';
                    }),
                  ),
                  _select(
                    id: 'schedule-notification',
                    label: context.tr('通知方式'),
                    value: _notificationMode,
                    items: [
                      _item('none', context.tr('仅在会话中显示')),
                      _item('channels', context.tr('推送到通知渠道')),
                    ],
                    onChanged: (value) => setState(() {
                      _notificationMode = value ?? 'none';
                    }),
                  ),
                  if (_notificationMode == 'channels') ...[
                    if (channels.isEmpty) Text(context.tr('没有可用通知渠道')),
                    for (final channel in channels.values)
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(channel.name),
                        subtitle: channel.ready
                            ? null
                            : Text(context.tr('未就绪')),
                        value: _channels.contains(channel.id),
                        controlAffinity: ListTileControlAffinity.leading,
                        onChanged:
                            _saving ||
                                (!channel.ready &&
                                    !_channels.contains(channel.id))
                            ? null
                            : (checked) => setState(() {
                                if (checked == true) {
                                  _channels.add(channel.id);
                                } else {
                                  _channels.remove(channel.id);
                                }
                              }),
                      ),
                  ],
                ],
                if (_error.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: Text(
                      _error,
                      key: const ValueKey('schedule-configuration-error'),
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ),
                const SizedBox(height: 12),
                Wrap(
                  alignment: WrapAlignment.end,
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    TextButton(
                      onPressed: _saving
                          ? null
                          : () => Navigator.of(context).pop(),
                      child: Text(context.tr('取消')),
                    ),
                    if (!_loading && data == null)
                      FilledButton(
                        onPressed: _load,
                        child: Text(context.tr('重试')),
                      )
                    else
                      FilledButton(
                        onPressed: _loading || _saving ? null : _save,
                        child: _saving
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : Text(context.tr('保存配置')),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
