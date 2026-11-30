/// 深比较 `toJson()` 产出的 Map/List/标量结构。
///
/// 用于替代 `jsonEncode(a) == jsonEncode(b)`：遇到第一处差异立即返回，
/// 且不分配完整 JSON 字符串。Map 比较与键顺序无关。
bool jsonValueEquals(Object? left, Object? right) {
  if (left is Map && right is Map) {
    if (left.length != right.length) {
      return false;
    }
    for (final entry in left.entries) {
      if (!right.containsKey(entry.key) ||
          !jsonValueEquals(entry.value, right[entry.key])) {
        return false;
      }
    }
    return true;
  }
  if (left is List && right is List) {
    if (left.length != right.length) {
      return false;
    }
    for (var index = 0; index < left.length; index += 1) {
      if (!jsonValueEquals(left[index], right[index])) {
        return false;
      }
    }
    return true;
  }
  return left == right;
}
