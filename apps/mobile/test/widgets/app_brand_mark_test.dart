import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_brand_artwork.dart';
import 'package:remote_vibecoding_mobile/widgets/app_brand_mark.dart';

void main() {
  testWidgets(
    'brand mark exposes one image semantic and paints in light theme',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.professionalLight(),
          home: const Scaffold(body: AppBrandMark(size: 72)),
        ),
      );

      expect(find.bySemanticsLabel('rCoding'), findsOneWidget);
      expect(find.byType(CustomPaint), findsWidgets);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'brand mark paints in dark theme without changing its footprint',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.developerDark(),
          home: const Scaffold(body: AppBrandMark(size: 56)),
        ),
      );

      final box = tester.getSize(find.byType(AppBrandMark));
      expect(box, const Size.square(56));
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('shared brand artwork is a local decorative svg', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        home: const Scaffold(body: AppBrandOrbitArtwork()),
      ),
    );

    expect(find.byType(SvgPicture), findsOneWidget);
    expect(
      find.byKey(const ValueKey('rcoding-brand-orbit-artwork')),
      findsOneWidget,
    );
    expect(find.bySemanticsLabel('rCoding'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}
