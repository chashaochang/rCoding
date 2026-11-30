import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/workspace_path_text.dart';

void main() {
  const style = TextStyle(fontSize: 14);
  const windowsPath = r'C:\Users\developer\projects\remote_vibecoding_app';

  test('宽度足够时保留完整工作区路径', () {
    final display = fitWorkspacePathForWidth(
      path: windowsPath,
      maxWidth: 1000,
      style: style,
      textDirection: TextDirection.ltr,
    );

    expect(display, windowsPath);
  });

  test('宽度不足时从开头省略并保留路径末端顺序', () {
    final display = fitWorkspacePathForWidth(
      path: windowsPath,
      maxWidth: 560,
      style: style,
      textDirection: TextDirection.ltr,
    );

    expect(display, startsWith('…'));
    expect(display, endsWith(r'remote_vibecoding_app'));
    expect(display, contains(r'\'));
    expect(
      display.indexOf('projects'),
      lessThan(display.indexOf('remote_vibecoding_app')),
    );
  });

  testWidgets('组件保留完整路径语义并缓存当前布局结果', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 320,
            child: WorkspacePathText(path: windowsPath, style: style),
          ),
        ),
      ),
    );

    final text = tester.widget<Text>(
      find.byKey(const ValueKey('workspace-path-display')),
    );
    expect(text.data, startsWith('…'));
    expect(text.data, endsWith('remote_vibecoding_app'));
    expect(find.byTooltip(windowsPath), findsOneWidget);
    expect(find.bySemanticsLabel(windowsPath), findsOneWidget);
  });

  test('一千条长路径适配保持有界并保留原始后缀', () {
    const widths = [160.0, 240.0, 320.0, 480.0];
    final samples = <int>[];
    final total = Stopwatch()..start();
    var truncated = 0;

    for (var index = 0; index < 1000; index += 1) {
      final path =
          r'C:\Users\example\workspace\customer-delivery\project-' +
          index.toString();
      final sample = Stopwatch()..start();
      final display = fitWorkspacePathForWidth(
        path: path,
        maxWidth: widths[index % widths.length],
        style: style,
        textDirection: TextDirection.ltr,
      );
      sample.stop();
      samples.add(sample.elapsedMicroseconds);

      if (display.startsWith('…')) {
        truncated += 1;
        expect(path.endsWith(display.substring(1)), isTrue);
      } else {
        expect(display, path);
      }
      expect(display, isNot(contains('/')));
    }
    total.stop();
    samples.sort();

    final p50 = samples[(samples.length * 0.50).floor()];
    final p95 = samples[(samples.length * 0.95).floor()];
    // ignore: avoid_print
    print(
      [
        'workspace-path-benchmark totalMs=',
        total.elapsedMilliseconds,
        ' p50Us=',
        p50,
        ' p95Us=',
        p95,
        ' truncated=',
        truncated,
      ].join(),
    );
    expect(truncated, greaterThan(0));
    expect(total.elapsedMilliseconds, lessThan(3000));
  });
}
