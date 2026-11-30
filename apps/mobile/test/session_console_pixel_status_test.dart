import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/session_console_pixel_status.dart';

void main() {
  test('会话原始状态映射与 Console 保持一致', () {
    expect(sessionConsolePixelKind('running'), SessionConsolePixelKind.running);
    expect(
      sessionConsolePixelKind('starting'),
      SessionConsolePixelKind.running,
    );
    expect(
      sessionConsolePixelKind('waiting-approval'),
      SessionConsolePixelKind.waiting,
    );
    expect(
      sessionConsolePixelKind('waiting_input'),
      SessionConsolePixelKind.waiting,
    );
    expect(sessionConsolePixelKind('pending'), SessionConsolePixelKind.waiting);
    expect(
      sessionConsolePixelKind('completed'),
      SessionConsolePixelKind.completed,
    );
    expect(sessionConsolePixelKind('failed'), SessionConsolePixelKind.failed);
    expect(
      sessionConsolePixelKind('cancelled'),
      SessionConsolePixelKind.interrupted,
    );
    expect(
      sessionConsolePixelKind('interrupted'),
      SessionConsolePixelKind.interrupted,
    );
    expect(sessionConsolePixelKind('unknown'), SessionConsolePixelKind.unknown);
  });

  test('运行和等待复用稳定对称图案且不同会话图案不同', () {
    final running = sessionConsolePixelCells(
      SessionConsolePixelKind.running,
      'session-alpha',
    );
    final repeated = sessionConsolePixelCells(
      SessionConsolePixelKind.running,
      'session-alpha',
    );
    final waiting = sessionConsolePixelCells(
      SessionConsolePixelKind.waiting,
      'session-alpha',
    );
    final other = sessionConsolePixelCells(
      SessionConsolePixelKind.running,
      'session-beta',
    );

    expect(running, repeated);
    expect(running, waiting);
    expect(running, isNot(other));
    expect(running, const [
      false,
      true,
      true,
      true,
      false,
      false,
      true,
      true,
      true,
      false,
      false,
      true,
      true,
      true,
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      true,
      true,
      true,
      false,
    ]);
    expect(running.length, 25);
    expect(running.any((filled) => filled), isTrue);
    for (var y = 0; y < 5; y += 1) {
      for (var x = 0; x < 5; x += 1) {
        expect(running[y * 5 + x], running[y * 5 + (4 - x)]);
      }
    }
  });

  test('失败中断和完成态使用 Console 固定图案', () {
    final failed = sessionConsolePixelCells(
      SessionConsolePixelKind.failed,
      'ignored',
    );
    final interrupted = sessionConsolePixelCells(
      SessionConsolePixelKind.interrupted,
      'ignored',
    );
    final completed = sessionConsolePixelCells(
      SessionConsolePixelKind.completed,
      'ignored',
    );

    expect(failed.where((filled) => filled).length, 9);
    expect(failed[0], isTrue);
    expect(failed[4], isTrue);
    expect(failed[12], isTrue);
    expect(failed[20], isTrue);
    expect(failed[24], isTrue);
    expect(interrupted.where((filled) => filled).length, 10);
    for (var y = 0; y < 5; y += 1) {
      expect(interrupted[y * 5 + 1], isTrue);
      expect(interrupted[y * 5 + 3], isTrue);
    }
    expect(completed.any((filled) => filled), isFalse);
  });

  testWidgets('仅运行态旋转且完成态不绘制', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: SessionConsolePixelStatusIndicator(
          status: 'running',
          seed: 'session-alpha',
        ),
      ),
    );

    expect(
      find.byKey(const Key('session-console-pixel-status')),
      findsOneWidget,
    );
    expect(find.byType(RotationTransition), findsOneWidget);
    expect(
      find.byKey(const ValueKey('session-console-pixel-repaint-boundary')),
      findsOneWidget,
    );

    await tester.pumpWidget(
      const MaterialApp(
        home: SessionConsolePixelStatusIndicator(
          status: 'waiting-approval',
          seed: 'session-alpha',
        ),
      ),
    );

    expect(
      find.byKey(const Key('session-console-pixel-status')),
      findsOneWidget,
    );
    expect(find.byType(RotationTransition), findsNothing);

    await tester.pumpWidget(
      const MaterialApp(
        home: SessionConsolePixelStatusIndicator(
          status: 'completed',
          seed: 'session-alpha',
        ),
      ),
    );

    expect(find.byKey(const Key('session-console-pixel-status')), findsNothing);
  });

  testWidgets('运行态按四步离散旋转', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: SessionConsolePixelStatusIndicator(
          status: 'running',
          seed: 'session-alpha',
        ),
      ),
    );

    await tester.pump(const Duration(milliseconds: 350));
    final firstStep = tester
        .widget<RotationTransition>(find.byType(RotationTransition))
        .turns
        .value;
    await tester.pump(const Duration(milliseconds: 100));
    final sameStep = tester
        .widget<RotationTransition>(find.byType(RotationTransition))
        .turns
        .value;
    await tester.pump(const Duration(milliseconds: 200));
    final nextStep = tester
        .widget<RotationTransition>(find.byType(RotationTransition))
        .turns
        .value;

    expect(firstStep, 0.25);
    expect(sameStep, firstStep);
    expect(nextStep, 0.5);
  });

  testWidgets('悬浮完成态保留静态像素头像并停止运行动画', (tester) async {
    Widget host(String status) => MaterialApp(
      home: SessionConsolePixelStatusIndicator(
        status: status,
        seed: 'session-alpha',
        showCompletedAvatar: true,
      ),
    );
    await tester.pumpWidget(host('starting'));
    await tester.pump(const Duration(milliseconds: 350));
    expect(find.byType(RotationTransition), findsOneWidget);

    await tester.pumpWidget(host('completed'));
    expect(
      find.byKey(const Key('session-console-pixel-status')),
      findsOneWidget,
    );
    expect(find.byType(RotationTransition), findsNothing);
    await tester.pump(const Duration(milliseconds: 1200));
    expect(tester.binding.transientCallbackCount, 0);
  });

  testWidgets('关闭动画时运行态保持静止', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(disableAnimations: true),
          child: SessionConsolePixelStatusIndicator(
            status: 'running',
            seed: 'session-alpha',
          ),
        ),
      ),
    );

    final initialTurns = tester
        .widget<RotationTransition>(find.byType(RotationTransition))
        .turns
        .value;
    await tester.pump(const Duration(milliseconds: 800));
    final laterTurns = tester
        .widget<RotationTransition>(find.byType(RotationTransition))
        .turns
        .value;

    expect(laterTurns, initialTurns);
  });
}
