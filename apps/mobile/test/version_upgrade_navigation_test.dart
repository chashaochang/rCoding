import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/screens/document_viewer_screen.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';

import 'support/version_upgrade_fixture.dart';

void main() {
  tearDown(AppToast.dismiss);

  testWidgets('同一帧排队的两个说明回调也只发送一次请求', (tester) async {
    final api = VersionTestApi()
      ..documentGate = Completer<RemoteDocumentModel>();
    await mountVersionPage(tester, api);
    await tester.scrollUntilVisible(
      find.text('Gateway 升级说明'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    final notes = tester.widget<SettingsActionRow>(
      find.widgetWithText(SettingsActionRow, '更新说明'),
    );
    final guide = tester.widget<SettingsActionRow>(
      find.widgetWithText(SettingsActionRow, 'Gateway 升级说明'),
    );
    notes.onTap!();
    guide.onTap!();
    notes.onTap!();
    api.documentGate!.complete(versionDocument);
    await tester.pumpAndSettle();
    expect(api.documentUrls, [releaseNotesUrl]);
    expect(
      find.byType(DocumentViewerScreen, skipOffstage: false),
      findsOneWidget,
    );
    guide.onTap!();
    await tester.pump();
    expect(api.documentUrls, hasLength(1));
  });

  for (final labels in [
    ['更新说明', '更新说明', '更新说明'],
    ['Gateway 升级说明', 'Gateway 升级说明', 'Gateway 升级说明'],
    ['更新说明', 'Gateway 升级说明', '更新说明'],
  ]) {
    testWidgets('慢网络下说明入口 ${labels.join('/')} 只打开一页', (tester) async {
      final api = VersionTestApi()
        ..documentGate = Completer<RemoteDocumentModel>();
      final observer = _RouteObserver();
      await mountVersionPage(tester, api, observer: observer);
      for (final label in labels) {
        await tapVersionAction(tester, label);
      }
      api.documentGate!.complete(versionDocument);
      await tester.pumpAndSettle();
      expect(
        find.byType(DocumentViewerScreen, skipOffstage: false),
        findsOneWidget,
      );
      expect(api.documentUrls, hasLength(1));
      expect(observer.depth, 2);

      await tester.pageBack();
      await tester.pumpAndSettle();
      await tapVersionAction(tester, 'Gateway 升级说明');
      await tester.pumpAndSettle();
      expect(api.documentUrls, hasLength(2));
      expect(api.documentUrls.last, upgradeGuideUrl);
      expect(observer.depth, 2);
      expect(
        find.byType(DocumentViewerScreen, skipOffstage: false),
        findsOneWidget,
      );
    });
  }

  testWidgets('说明请求失败后两个入口都可以重新打开', (tester) async {
    final api = VersionTestApi()
      ..documentGate = Completer<RemoteDocumentModel>();
    await mountVersionPage(tester, api);
    await tapVersionAction(tester, '更新说明');
    api.documentGate!.completeError(Exception('暂时无法加载说明'));
    await tester.pumpAndSettle();
    expect(find.byType(DocumentViewerScreen), findsNothing);
    AppToast.dismiss();
    await tester.pumpAndSettle();
    api.documentGate = null;
    await tapVersionAction(tester, 'Gateway 升级说明');
    await tester.pumpAndSettle();
    expect(api.documentUrls, [releaseNotesUrl, upgradeGuideUrl]);
    expect(find.byType(DocumentViewerScreen), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('离开版本页后返回的说明不会再打开页面', (tester) async {
    final api = VersionTestApi()
      ..documentGate = Completer<RemoteDocumentModel>();
    await mountVersionPage(tester, api);
    await tapVersionAction(tester, '更新说明');
    await tester.pumpWidget(const MaterialApp(home: Text('其他页面')));
    api.documentGate!.complete(versionDocument);
    await tester.pumpAndSettle();
    expect(find.byType(DocumentViewerScreen), findsNothing);
    expect(find.text('其他页面'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

class _RouteObserver extends NavigatorObserver {
  int depth = 0;

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) => depth++;

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) => depth--;
}
