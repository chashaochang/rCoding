import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';

void main() {
  test('多 Provider 外围状态文案具备英文翻译', () {
    const keys = [
      '导入来源',
      '可导入',
      '暂无历史',
      '暂不支持导入',
      '未启用',
      '可以选择并导入此运行时的历史会话。',
      '当前没有可导入的历史会话。',
      '当前不支持导入此运行时的外部历史会话。',
      '请先在模型管理中启用此 Provider。',
      'Codex 官方',
      'OpenAI 兼容 API',
      '原 Provider 不可用，请重新选择',
      '使用 ChatGPT 账号登录官方 Codex，无需填写 API Key。',
      '登录官方账号',
      '刷新账号状态',
      '取消授权',
      '退出官方账号',
      '授权已超时，请重新登录。',
    ];

    for (final key in keys) {
      expect(AppText.translate(key, const Locale('en')), isNot(key));
    }
  });
}
