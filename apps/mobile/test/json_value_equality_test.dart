import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/utils/json_value_equality.dart';

void main() {
  test('jsonValueEquals 深比较 Map/List 且与键顺序无关', () {
    expect(
      jsonValueEquals(
        {'a': 1, 'b': ['x', {'c': true}]},
        {'b': ['x', {'c': true}], 'a': 1},
      ),
      isTrue,
    );
    expect(jsonValueEquals({'a': 1}, {'a': 2}), isFalse);
    expect(jsonValueEquals({'a': 1}, {'a': 1, 'b': null}), isFalse);
    expect(jsonValueEquals([1, 2], [2, 1]), isFalse);
    expect(jsonValueEquals(null, <Object?>[]), isFalse);
    expect(jsonValueEquals(null, null), isTrue);
  });
}
