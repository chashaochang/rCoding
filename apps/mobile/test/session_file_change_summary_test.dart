import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_file_change_summary.dart';

const _multiFileDiff = '''diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+next
diff --git a/lib/old.dart b/lib/new.dart
similarity index 90%
rename from lib/old.dart
rename to lib/new.dart
--- a/lib/old.dart
+++ b/lib/new.dart
@@ -1 +1 @@
-old
+next''';

void main() {
  test('App 从统一 diff 提取去重后的文件路径', () {
    expect(unifiedDiffFilePaths(_multiFileDiff), ['src/a.ts', 'lib/new.dart']);
    expect(
      summarizeChangedFilePaths(['src/a.ts', 'lib/new.dart']),
      'a.ts、new.dart',
    );
  });

  test('App 文件名摘要最多展示三个并保留总数', () {
    expect(
      summarizeChangedFilePaths([
        'src/a.ts',
        'src/b.ts',
        'src/c.ts',
        'src/d.ts',
      ]),
      'a.ts、b.ts、c.ts 等 4 个文件',
    );
    expect(summarizeChangedFilePaths(const [], fallback: '文件变更'), '文件变更');
  });

  test('App diff 路径支持新增删除回退并忽略重复与 dev null', () {
    const diff = '''--- /dev/null
+++ b/src/new file.ts
@@ -0,0 +1 @@
+new
--- a/src/deleted.ts
+++ /dev/null
@@ -1 +0,0 @@
-old
diff --git a/src/deleted.ts b/src/deleted.ts
deleted file mode 100644''';

    expect(unifiedDiffFilePaths(diff), ['src/new file.ts', 'src/deleted.ts']);
  });
}
