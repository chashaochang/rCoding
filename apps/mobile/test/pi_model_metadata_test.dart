import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/pi_model_metadata.dart';

void main() {
  test('资料填空保留手工值、false/0 和非空无效输入，撤销保留后续修改', () {
    final current = <String, dynamic>{
      'id': 'm',
      'name': 'Manual',
      'reasoning': false,
      'contextWindow': 'invalid',
      'cost': {'input': 0},
      'compat': {'supportsStrictMode': false},
    };
    final filled = fillPiModelMetadata(current, {
      'name': 'Catalog',
      'reasoning': true,
      'contextWindow': 128000,
      'maxTokens': 4096,
      'input': ['text', 'image'],
      'cost': {'input': 10, 'output': 0},
      'api': 'openai-responses',
    });
    expect(filled.draft, {
      ...current,
      'maxTokens': 4096,
      'input': ['text', 'image'],
      'cost': {'input': 0, 'output': 0},
    });
    filled.draft['maxTokens'] = 8192;
    expect(undoPiModelMetadata(filled.draft, filled.changes), {
      ...current,
      'maxTokens': 8192,
    });
    expect(current['cost'], {'input': 0});
  });

  test('额度冲突时拒绝新填的上下文或输出，不更改已有额度', () {
    final output = fillPiModelMetadata(
      {'contextWindow': 1024},
      {'maxTokens': 8192, 'name': 'Model'},
    );
    expect(output.limitConflict, isTrue);
    expect(output.draft, {'contextWindow': 1024, 'name': 'Model'});
    final context = fillPiModelMetadata(
      {'maxTokens': 8192},
      {'contextWindow': 1024},
    );
    expect(context.limitConflict, isTrue);
    expect(context.draft, {'maxTokens': 8192});
  });
}
