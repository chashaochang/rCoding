import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import 'settings_ui.dart';

const piModelApis = [
  'auto',
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
];
const piCompatibilityFields = {
  'supportsStrictMode': '严格工具校验（OpenAI）',
  'supportsStrictTools': '严格工具校验（Anthropic）',
  'supportsDeveloperRole': 'Developer 角色',
  'supportsReasoningEffort': '推理强度参数',
  'supportsUsageInStreaming': '流式用量统计',
  'supportsFinishReason': '流式结束标记',
  'supportsMaxOutputTokens': '最大输出参数（Responses）',
};

class PiCompatibilityEditor extends StatelessWidget {
  const PiCompatibilityEditor({
    super.key,
    required this.value,
    required this.onChanged,
    this.enabled = true,
  });
  final Map<String, dynamic> value;
  final ValueChanged<Map<String, dynamic>> onChanged;
  final bool enabled;

  @override
  Widget build(BuildContext context) => ExpansionTile(
    title: Text(AppText.current('协议兼容选项')),
    children: [
      Padding(
        padding: const EdgeInsets.all(12),
        child: Text(AppText.current('自动继承协议默认值；自定义接口默认关闭严格工具校验。')),
      ),
      for (final entry in piCompatibilityFields.entries)
        SettingsFormBlock(
          label: AppText.current(entry.value),
          child: DropdownButtonFormField<String>(
            key: ValueKey('pi-compat-${entry.key}-${value[entry.key]}'),
            initialValue: value[entry.key]?.toString() ?? '',
            isExpanded: true,
            items: [
              for (final item in {
                '': '自动',
                'true': '支持',
                'false': '不支持',
              }.entries)
                DropdownMenuItem(
                  value: item.key,
                  child: Text(AppText.current(item.value)),
                ),
            ],
            onChanged: !enabled
                ? null
                : (selected) {
                    final next = {...value}..remove(entry.key);
                    if (selected?.isNotEmpty == true) {
                      next[entry.key] = selected == 'true';
                    }
                    onChanged(next);
                  },
          ),
        ),
      SettingsFormBlock(
        label: AppText.current('输出 Token 字段'),
        child: DropdownButtonFormField<String>(
          key: ValueKey('pi-compat-maxTokensField-${value['maxTokensField']}'),
          initialValue: value['maxTokensField'] as String? ?? '',
          isExpanded: true,
          items: [
            for (final item in ['', 'max_tokens', 'max_completion_tokens'])
              DropdownMenuItem(
                value: item,
                child: Text(item.isEmpty ? AppText.current('自动') : item),
              ),
          ],
          onChanged: !enabled
              ? null
              : (selected) {
                  final next = {...value}..remove('maxTokensField');
                  if (selected?.isNotEmpty == true) {
                    next['maxTokensField'] = selected;
                  }
                  onChanged(next);
                },
        ),
      ),
    ],
  );
}
