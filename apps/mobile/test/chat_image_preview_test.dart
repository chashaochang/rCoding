import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:remote_vibecoding_mobile/models/chat_image.dart';
import 'package:remote_vibecoding_mobile/services/chat_image_save_service.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_image_preview.dart';

void main() {
  late ChatImageSourceModel imageSource;

  setUp(() {
    imageSource = ChatImageSourceModel(
      originalSource: 'generated-image.png',
      displayLabel: '生成图片',
      uri: null,
      mimeType: 'image/png',
      bytes: base64Decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      ),
    );
  });

  Future<void> openPreview(
    WidgetTester tester,
    ChatImageSaver saveService,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ChatImagePreview(source: imageSource, saveService: saveService),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('chat-image-preview')));
    await tester.pumpAndSettle();
  }

  testWidgets('紧凑图解码失败可重试，凭据更新重新加载', (tester) async {
    var requests = 0;
    final validBytes = imageSource.bytes!;
    await http.runWithClient(
      () async {
        Future<void> mount(String token) async {
          await tester.pumpWidget(
            MaterialApp(
              home: Scaffold(
                body: SizedBox.square(
                  dimension: 56,
                  child: ChatImagePreview(
                    compact: true,
                    source: ChatImageSourceModel(
                      originalSource: 'retry.png',
                      displayLabel: '图片',
                      uri: Uri.parse('https://images.example/retry.png'),
                      headers: {'Authorization': token},
                    ),
                  ),
                ),
              ),
            ),
          );
          await tester.pump();
        }

        Future<void> finishImage() async {
          // 流式响应和图片解码在真实异步队列完成；错误图标出现后还需等回调更新点击行为。
          for (var round = 0; round < 30; round++) {
            await tester.pump();
            final context = tester.element(find.byType(ChatImagePreview));
            await tester.runAsync(() async {
              await Future<void>.delayed(const Duration(milliseconds: 10));
              await Future.wait([
                for (final image in tester.widgetList<Image>(
                  find.byType(Image),
                ))
                  precacheImage(image.image, context, onError: (_, _) {}),
              ]).timeout(const Duration(seconds: 5));
            });
            await tester.pump();
            await tester.pump();
            if (round >= 2 &&
                find.byType(CircularProgressIndicator).evaluate().isEmpty) {
              return;
            }
          }
          expect(find.byType(CircularProgressIndicator), findsNothing);
        }

        await mount('first');
        await finishImage();
        expect(find.byIcon(Icons.broken_image_outlined), findsOneWidget);
        await tester.tap(find.byKey(const ValueKey('chat-image-preview')));
        await finishImage();
        expect(requests, 2);
        expect(find.byIcon(Icons.broken_image_outlined), findsNothing);
        expect(find.byType(ChatImageViewerScreen), findsNothing);
        await mount('second');
        await finishImage();
        expect(requests, 3);
        await tester.tap(find.byKey(const ValueKey('chat-image-preview')));
        await tester.pumpAndSettle();
        expect(find.byType(ChatImageViewerScreen), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
      () => MockClient((request) async {
        requests++;
        return http.Response.bytes(requests == 1 ? [0, 1, 2] : validBytes, 200);
      }),
    );
  });

  testWidgets('全屏预览可以保存图片并显示成功提示', (tester) async {
    var saveCalls = 0;
    final service = _FakeImageSaver(
      onSave: (source) async {
        saveCalls += 1;
      },
    );
    await openPreview(tester, service);

    expect(
      find.byKey(const ValueKey('chat-image-save-button')),
      findsOneWidget,
    );
    await tester.tap(find.byKey(const ValueKey('chat-image-save-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(saveCalls, 1);
    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);
    expect(find.text('已保存到相册'), findsOneWidget);
    expect(find.byType(SnackBar), findsNothing);
    AppToast.dismiss();
    await tester.pump();
  });

  testWidgets('保存过程中禁用按钮避免重复写入', (tester) async {
    var saveCalls = 0;
    final completer = Completer<void>();
    final service = _FakeImageSaver(
      onSave: (source) {
        saveCalls += 1;
        return completer.future;
      },
    );
    await openPreview(tester, service);

    await tester.tap(find.byKey(const ValueKey('chat-image-save-button')));
    await tester.pump();

    expect(saveCalls, 1);
    expect(find.byKey(const ValueKey('chat-image-save-button')), findsNothing);
    expect(
      find.byKey(const ValueKey('chat-image-save-progress')),
      findsOneWidget,
    );
    completer.complete();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    AppToast.dismiss();
    await tester.pump();
  });

  testWidgets('相册权限被拒绝时显示明确提示', (tester) async {
    final service = _FakeImageSaver(
      onSave: (source) async {
        throw const ChatImageSaveException(
          ChatImageSaveFailure.permissionDenied,
        );
      },
    );
    await openPreview(tester, service);

    await tester.tap(find.byKey(const ValueKey('chat-image-save-button')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.byKey(const ValueKey('app-toast')), findsOneWidget);
    expect(find.text('未获得相册写入权限，请授权后重试'), findsOneWidget);
    expect(find.byType(SnackBar), findsNothing);
    AppToast.dismiss();
    await tester.pump();
  });
}

class _FakeImageSaver implements ChatImageSaver {
  const _FakeImageSaver({required this.onSave});

  final Future<void> Function(ChatImageSaveSource source) onSave;

  @override
  Future<void> save(ChatImageSaveSource source) => onSave(source);
}
