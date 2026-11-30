import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_version_section.dart';

import 'support/gateway_update_test_api.dart';
import 'support/settings_review.dart';
import 'support/version_upgrade_fixture.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.system));
  for (final width in [320.0, 390.0]) {
    for (final dark in [false, true]) {
      for (final english in [false, true]) {
        testWidgets(
          '版本页 ${width.toInt()}dp ${dark ? 'dark' : 'light'} ${english ? 'en' : 'zh'} 双倍字号',
          (tester) async {
            tester.view.physicalSize = Size(width, 844);
            tester.view.devicePixelRatio = 1;
            addTearDown(tester.view.resetPhysicalSize);
            addTearDown(tester.view.resetDevicePixelRatio);
            AppText.setLocalePreset(
              english ? AppLocalePreset.en : AppLocalePreset.zh,
            );
            final api = VersionTestApi()
              ..value = updateStatus('idle', supported: false);
            final captureKey = GlobalKey();
            await mountVersionPage(
              tester,
              api,
              scale: 2,
              dark: dark,
              captureKey: captureKey,
            );
            await tester.pumpAndSettle();
            final gateway = find.byType(GatewayVersionSection);
            await tester.ensureVisible(gateway);
            await tester.pumpAndSettle();
            final name =
                'versions-${width.toInt()}-${dark ? 'dark' : 'light'}-${english ? 'en' : 'zh'}';
            await captureSettingsReview(tester, captureKey, '$name-gateway');
            final update = find.text(english ? 'Update Gateway' : '更新 Gateway');
            await tester.ensureVisible(update);
            await tester.pumpAndSettle();
            expect(update.hitTestable(), findsOneWidget);
            final guide = find.text(AppText.current('查看网关部署和回滚说明'));
            await tester.scrollUntilVisible(
              guide,
              250,
              scrollable: find.byType(Scrollable).first,
            );
            await tester.pumpAndSettle();
            expect(guide.hitTestable(), findsOneWidget);
            await captureSettingsReview(tester, captureKey, '$name-actions');
            await tester.scrollUntilVisible(
              find.text(versionNamespace.name),
              -250,
              scrollable: find.byType(Scrollable).first,
            );
            await tester.pumpAndSettle();
            expect(api.calls.where((call) => call == 'get'), hasLength(1));
            expect(tester.takeException(), isNull);
          },
        );
      }
    }
  }
}
