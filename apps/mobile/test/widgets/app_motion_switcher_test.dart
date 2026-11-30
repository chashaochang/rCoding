import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_motion.dart';
import 'package:remote_vibecoding_mobile/widgets/app_motion_switcher.dart';

void main() {
  testWidgets('motion switcher uses the shared spatial duration', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: AppMotionSwitcher(
            reverseDuration: Duration.zero,
            child: Text('first', key: ValueKey('first')),
          ),
        ),
      ),
    );

    final switcher = tester.widget<AnimatedSwitcher>(
      find.byKey(const ValueKey('app-motion-switcher')),
    );
    expect(switcher.duration, AppMotion.spatial);
    expect(switcher.reverseDuration, Duration.zero);
  });

  testWidgets('motion switcher removes decorative animation in reduce mode', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(disableAnimations: true),
          child: child!,
        ),
        home: const Scaffold(
          body: AppMotionSwitcher(
            child: Text('reduced', key: ValueKey('reduced')),
          ),
        ),
      ),
    );

    expect(find.byKey(const ValueKey('app-motion-switcher')), findsNothing);
    expect(find.text('reduced'), findsOneWidget);
  });
}
