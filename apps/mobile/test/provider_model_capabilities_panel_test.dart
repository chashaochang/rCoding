import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/runtime_model_catalog.dart';
import 'package:remote_vibecoding_mobile/widgets/provider_model_capabilities_panel.dart';

void main() {
  testWidgets('按 Provider ID 读取规则来源和明确默认值，不取同类型其他目录', (tester) async {
    final catalog = RuntimeModelCatalogModel.fromJson({
      'providers': [
        {
          'provider': 'codex',
          'providerConfigId': 'other',
          'models': [
            {
              'id': 'same',
              'reasoning': {
                'status': 'unsupported',
                'source': 'runtime-protocol',
              },
            },
          ],
        },
        {
          'provider': 'codex',
          'providerConfigId': 'mine',
          'models': [
            {
              'id': 'same',
              'supportedServiceTiers': ['fast'],
              'reasoning': {
                'status': 'supported',
                'source': 'model-fallback',
                'efforts': [
                  {'id': 'low', 'label': '低'},
                  {'id': 'medium', 'label': '中'},
                ],
              },
            },
          ],
        },
      ],
    });
    var calls = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ProviderModelCapabilitiesPanel(
            providerConfigId: 'mine',
            models: const ['same'],
            loadCatalog: () async {
              calls++;
              return catalog;
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('通用规则'), findsOneWidget);
    expect(find.text('未声明默认档位'), findsOneWidget);
    expect(find.text('支持，需主动开启'), findsOneWidget);
    expect(find.text('低 / 中'), findsOneWidget);
    expect(calls, 1);
  });
}
