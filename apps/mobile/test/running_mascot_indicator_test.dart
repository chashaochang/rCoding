import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/running_mascot_indicator.dart';

void main() {
  test('大尺寸运行提示恢复旧版简洁眼睛', () {
    final source = File(
      'lib/widgets/running_mascot_indicator.dart',
    ).readAsStringSync();

    expect(source, isNot(contains("import 'session_mascot_face.dart';")));
    expect(source, isNot(contains('SessionMascotEyes(')));
    expect(source, contains('class _MascotEye extends StatelessWidget'));
  });

  testWidgets('旧版大尺寸提示仍保留状态动画容器', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SessionMascotIndicator(
            state: SessionMascotState.working,
            size: 48,
          ),
        ),
      ),
    );

    final indicator = find.byType(SessionMascotIndicator);
    expect(
      find.descendant(of: indicator, matching: find.byType(AnimatedBuilder)),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: indicator,
        matching: find.byKey(const ValueKey('session-mascot-repaint-boundary')),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(of: indicator, matching: find.byType(CustomPaint)),
      findsNothing,
    );
  });

  testWidgets('系统关闭动画时状态提示停止帧变化', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(disableAnimations: true),
          child: Scaffold(
            body: SessionMascotIndicator(
              state: SessionMascotState.working,
              size: 48,
            ),
          ),
        ),
      ),
    );

    final indicator = find.byType(SessionMascotIndicator);
    List<List<double>> transforms() => tester
        .widgetList<Transform>(
          find.descendant(of: indicator, matching: find.byType(Transform)),
        )
        .map((widget) => widget.transform.storage.toList(growable: false))
        .toList(growable: false);

    final before = transforms();
    await tester.pump(const Duration(milliseconds: 450));

    expect(transforms(), before);
  });
}
