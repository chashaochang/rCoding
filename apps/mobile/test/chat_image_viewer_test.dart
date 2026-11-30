import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/services/chat_image_save_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_image_viewer.dart';

final _png = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
);
ChatImageSourceModel _source(int index) => ChatImageSourceModel(
  originalSource: 'image-$index.png',
  displayLabel: 'image-$index',
  uri: null,
  bytes: _png,
  mimeType: 'image/png',
);
const _pages = ValueKey('chat-image-pages');
const _save = ValueKey('chat-image-save-button');

Future<void> _settle(WidgetTester tester) async {
  await tester.pumpAndSettle();
  final context = tester.element(find.byType(ChatImageViewerScreen));
  await tester.runAsync(
    () => Future.wait([
      for (final image in tester.widgetList<Image>(find.byType(Image)))
        precacheImage(image.image, context, onError: (_, _) {}),
    ]),
  );
  await tester.pumpAndSettle();
}

class _Saver implements ChatImageSaver {
  final saved = <String>[];
  @override
  Future<void> save(ChatImageSaveSource source) async =>
      saved.add(source.suggestedFileName);
}

void main() {
  testWidgets('大图从点击项开始左右切换，显示进度并保存当前图', (tester) async {
    final saver = _Saver();
    final loads = <int>[];
    await tester.pumpWidget(
      MaterialApp(
        home: ChatImageViewerScreen(
          source: _source(1),
          initialIndex: 1,
          saveService: saver,
          items: [
            for (var i = 0; i < 20; i++)
              ChatImageViewerItem(
                key: '$i',
                resolveSource: (_) async {
                  loads.add(i);
                  return _source(i);
                },
              ),
          ],
        ),
      ),
    );
    await _settle(tester);
    expect(find.text('2 / 20'), findsOneWidget);
    expect(loads.length, lessThanOrEqualTo(3));
    await tester.drag(find.byKey(_pages), const Offset(-600, 0));
    await _settle(tester);
    expect(find.text('3 / 20'), findsOneWidget);
    await tester.tap(find.byKey(_save));
    await tester.pump();
    expect(saver.saved, ['image-2']);
    AppToast.dismiss();
    await tester.drag(find.byKey(_pages), const Offset(600, 0));
    await _settle(tester);
    expect(find.text('2 / 20'), findsOneWidget);
    expect(loads.toSet().length, lessThanOrEqualTo(4));
    expect(tester.takeException(), isNull);
  });

  testWidgets('双指放大后拖动图片不翻页，缩回后继续横滑', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: ChatImageViewerScreen(
          source: _source(0),
          items: [
            for (var i = 0; i < 3; i++)
              ChatImageViewerItem(
                key: '$i',
                resolveSource: (_) async => _source(i),
              ),
          ],
        ),
      ),
    );
    await _settle(tester);
    final center = tester.getCenter(find.byType(InteractiveViewer));
    final left = await tester.startGesture(
      center - const Offset(40, 0),
      pointer: 1,
    );
    final right = await tester.startGesture(
      center + const Offset(40, 0),
      pointer: 2,
    );
    await tester.pump();
    for (var i = 1; i <= 5; i++) {
      await left.moveTo(center - Offset(40 + 15.0 * i, 0));
      await right.moveTo(center + Offset(40 + 15.0 * i, 0));
      await tester.pump();
    }
    await left.up();
    await right.up();
    await tester.pumpAndSettle();
    final transform = tester
        .widget<InteractiveViewer>(find.byType(InteractiveViewer))
        .transformationController!;
    expect(transform.value.getMaxScaleOnAxis(), greaterThan(1.5));
    await tester.drag(find.byKey(_pages), const Offset(-500, 0));
    await tester.pumpAndSettle();
    expect(find.text('1 / 3'), findsOneWidget);
    transform.value = Matrix4.identity();
    await tester.pumpAndSettle();
    await tester.drag(find.byKey(_pages), const Offset(-600, 0));
    await _settle(tester);
    expect(find.text('2 / 3'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('失败页可重试也能切走，迟到加载不覆盖当前保存对象', (tester) async {
    var attempts = 0;
    final lateImage = Completer<ChatImageSourceModel>();
    final saver = _Saver();
    await tester.pumpWidget(
      MaterialApp(
        home: ChatImageViewerScreen(
          source: _source(0),
          saveService: saver,
          items: [
            ChatImageViewerItem(
              key: 'failed',
              resolveSource: (refresh) async {
                attempts++;
                if (!refresh) throw StateError('unavailable');
                return _source(0);
              },
            ),
            ChatImageViewerItem(
              key: 'delayed',
              resolveSource: (_) => lateImage.future,
            ),
            ChatImageViewerItem(
              key: 'last',
              resolveSource: (_) async => _source(2),
            ),
          ],
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('chat-image-viewer-retry')),
      findsOneWidget,
    );
    expect(tester.widget<IconButton>(find.byKey(_save)).onPressed, isNull);
    await tester.tap(find.byKey(const ValueKey('chat-image-viewer-retry')));
    await _settle(tester);
    expect(attempts, 2);
    expect(find.byKey(const ValueKey('chat-image-viewer-retry')), findsNothing);
    await tester.drag(find.byKey(_pages), const Offset(-600, 0));
    // 当前页仍在加载，不等待旋转指示器停止；逐帧完成翻页吸附。
    for (var frame = 0; frame < 60; frame++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(find.text('2 / 3'), findsOneWidget);
    expect(tester.widget<IconButton>(find.byKey(_save)).onPressed, isNull);
    await tester.drag(find.byKey(_pages), const Offset(-600, 0));
    for (var frame = 0; frame < 60; frame++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(find.text('3 / 3'), findsOneWidget);
    lateImage.complete(_source(1));
    await _settle(tester);
    await tester.tap(find.byKey(_save));
    await tester.pump();
    expect(saver.saved, ['image-2']);
    AppToast.dismiss();
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });
}
