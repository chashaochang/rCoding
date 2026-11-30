import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_preset_catalog.dart';

void main() {
  test('Agent Preset 目录过滤空 ID 并保留安全展示字段', () {
    final catalog = AgentPresetCatalogModel.fromJson({
      'presets': [
        {
          'id': 'cordis',
          'name': '创造模式',
          'description': '创建自定义 Agent',
          'isDefault': true,
        },
        {'id': 'broken', 'name': '损坏模式', 'broken': '缺少入口文件'},
        {'id': '  ', 'name': '无效模式'},
      ],
    });

    expect(catalog.presets, hasLength(2));
    expect(catalog.presets.first.id, 'cordis');
    expect(catalog.presets.first.name, '创造模式');
    expect(catalog.presets.first.description, '创建自定义 Agent');
    expect(catalog.presets.first.isDefault, isTrue);
    expect(catalog.presets.last.broken, '缺少入口文件');
  });

  test('Agent Preset 目录最多保留 64 项并去重', () {
    final catalog = AgentPresetCatalogModel.fromJson({
      'presets': [
        for (var index = 0; index < 80; index++)
          {'id': 'preset-$index', 'name': '模式 $index'},
        {'id': 'preset-1', 'name': '重复模式'},
      ],
    });

    expect(catalog.presets, hasLength(64));
    expect(catalog.presets.last.id, 'preset-63');
  });
}
