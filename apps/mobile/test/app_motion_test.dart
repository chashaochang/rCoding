import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_motion.dart';

void main() {
  test('motion tokens expose a restrained duration scale', () {
    expect(AppMotion.fast, const Duration(milliseconds: 120));
    expect(AppMotion.standard, const Duration(milliseconds: 200));
    expect(AppMotion.spatial, const Duration(milliseconds: 280));
    expect(AppMotion.emphasis, const Duration(milliseconds: 420));
  });

  testWidgets('motion duration follows the system reduce motion setting', (
    tester,
  ) async {
    Duration? normalDuration;
    Duration? reducedDuration;

    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) {
            normalDuration = AppMotion.resolve(context, AppMotion.spatial);
            return const SizedBox();
          },
        ),
      ),
    );
    expect(normalDuration, AppMotion.spatial);

    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(disableAnimations: true),
          child: child!,
        ),
        home: Builder(
          builder: (context) {
            reducedDuration = AppMotion.resolve(context, AppMotion.spatial);
            return const SizedBox();
          },
        ),
      ),
    );
    expect(reducedDuration, Duration.zero);
  });
}
