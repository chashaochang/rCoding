import 'dart:async';
import 'dart:typed_data';
import 'package:flutter/painting.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/chat_image_loader.dart';
import 'package:remote_vibecoding_mobile/services/chat_image_save_service.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/session_image_catalog.dart';
import 'package:remote_vibecoding_mobile/services/session_image_prefetcher.dart';

final _images = List.generate(
  20,
  (i) => SessionImageItem(key: '$i', source: '$i.png', label: ''),
);
ResolvedChatImage _image() {
  final bytes = Uint8List.fromList([1, 2]);
  return ResolvedChatImage(
    provider: MemoryImage(bytes),
    saveSource: ChatImageSaveSource.bytes(
      bytes: bytes,
      mimeType: 'image/png',
      suggestedFileName: 'test',
    ),
  );
}

Future<void> _until(bool Function() ready) async {
  final deadline = DateTime.now().add(const Duration(seconds: 3));
  while (!ready() && DateTime.now().isBefore(deadline)) {
    await Future<void>.delayed(const Duration(milliseconds: 5));
  }
  expect(ready(), isTrue);
}

void main() {
  test('预取最多2并发，暂停和退出不启动后续请求，失败不反复重试', () async {
    final requests = <Completer<ResolvedChatImage?>>[];
    final queue = SessionImagePrefetcher(
      cache: GeneratedImageCacheService(),
      load: (_) {
        final request = Completer<ResolvedChatImage?>();
        requests.add(request);
        return request.future;
      },
    );
    queue.update(_images);
    expect(requests.length, 2);
    queue.setActive(false);
    requests[0].completeError(StateError('offline'));
    requests[1].complete(_image());
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(requests.length, 2);
    queue.update(_images);
    queue.setActive(true);
    await _until(() => requests.length == 4);
    queue.dispose();
    requests[2].complete(_image());
    requests[3].complete(_image());
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(requests.length, 4);
  });

  test('达到缓存预算后停止自动预取，重复目录更新不会循环下载', () async {
    var requests = 0;
    final queue = SessionImagePrefetcher(
      cache: GeneratedImageCacheService(maxBytes: 6, maxFiles: 3),
      load: (_) async {
        requests++;
        return _image();
      },
    );
    addTearDown(queue.dispose);
    queue.update(_images);
    await _until(() => queue.budgetReached);
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(requests, inInclusiveRange(3, 4));
    final stopped = requests;
    queue.update(_images);
    queue.setActive(true);
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(requests, stopped);
  });
}
