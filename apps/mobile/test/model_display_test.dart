import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/utils/model_display.dart';

void main() {
  test('compactModelLabel shortens current Claude model ids', () {
    expect(compactModelLabel('claude-opus-4-8'), 'Opus 4.8');
    expect(compactModelLabel('claude-opus-4-7'), 'Opus 4.7');
    expect(compactModelLabel('claude-opus-4-6'), 'Opus 4.6');
    expect(compactModelLabel('claude-fable-5'), 'Fable 5');
  });

  test('compactModelLabel keeps short unknown labels readable', () {
    expect(compactModelLabel('custom-model'), 'custom-model');
    expect(
      compactModelLabel('very-long-provider-model-name-for-small-screen'),
      'very-long-...l-screen',
    );
  });
}
