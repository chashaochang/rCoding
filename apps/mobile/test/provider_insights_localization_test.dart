import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';

void main() {
  test('新增 Provider 和诊断/Git 用户文案支持既有中英文语言设置', () {
    const labels = [
      '高级设置',
      '模型能力',
      '规则来源',
      '已收录规则',
      '通用规则',
      '配置完整',
      '连接质量',
      '网关运行与存储',
      '在线客户端',
      '复制诊断摘要',
      '诊断摘要（已脱敏）',
      '仓库状态（只读）',
      '最近提交',
      '暂存',
      '未暂存',
      '未跟踪',
    ];
    for (final label in labels) {
      expect(AppText.translate(label, const Locale('zh')), label);
      expect(AppText.translate(label, const Locale('en')), isNot(label));
    }
  });
}
