import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/chat_image_save_service.dart';

void main() {
  late Directory temporaryRoot;

  test('Android、iOS 和 OHOS 支持保存图片到系统图库', () {
    expect(isChatImageSavePlatformSupported('android'), isTrue);
    expect(isChatImageSavePlatformSupported('ios'), isTrue);
    expect(isChatImageSavePlatformSupported('ohos'), isTrue);
    expect(isChatImageSavePlatformSupported('macos'), isFalse);
    expect(isChatImageSavePlatformSupported('linux'), isFalse);
    expect(isChatImageSavePlatformSupported('windows'), isFalse);
  });

  setUp(() async {
    temporaryRoot = await Directory.systemTemp.createTemp(
      'rcoding-image-save-test-',
    );
  });

  tearDown(() async {
    if (await temporaryRoot.exists()) {
      await temporaryRoot.delete(recursive: true);
    }
  });

  test('内存图片通过临时文件交给原生相册并在完成后清理', () async {
    Map<String, Object?>? receivedArguments;
    List<int>? receivedBytes;
    final service = ChatImageSaveService(
      supportedPlatform: true,
      temporaryDirectoryProvider: () async => temporaryRoot,
      nativeInvoker: (method, arguments) async {
        expect(method, 'saveImage');
        receivedArguments = arguments;
        final file = File(arguments['path']! as String);
        receivedBytes = await file.readAsBytes();
        return true;
      },
    );

    await service.save(
      ChatImageSaveSource.bytes(
        bytes: Uint8List.fromList([1, 2, 3, 4]),
        mimeType: 'image/png',
        suggestedFileName: '生成图片',
      ),
    );

    expect(receivedBytes, [1, 2, 3, 4]);
    expect(receivedArguments?['mimeType'], 'image/png');
    expect(receivedArguments?['fileName'], endsWith('.png'));
    expect(await File(receivedArguments?['path']! as String).exists(), isFalse);
  });

  test('未注入目录时先从原生获取受信任缓存目录', () async {
    final trusted = Directory('${temporaryRoot.path}/native-trusted');
    final methods = <String>[];
    String? stagedPath;
    final service = ChatImageSaveService(
      supportedPlatform: true,
      nativeInvoker: (method, arguments) async {
        methods.add(method);
        if (method == 'getSaveCacheDirectory') {
          await trusted.create(recursive: true);
          return trusted.path;
        }
        stagedPath = arguments['path']! as String;
        expect(stagedPath, startsWith('${trusted.path}/'));
        expect(await File(stagedPath!).readAsBytes(), [8, 9, 10]);
        return true;
      },
    );

    await service.save(
      ChatImageSaveSource.bytes(
        bytes: Uint8List.fromList([8, 9, 10]),
        mimeType: 'image/png',
        suggestedFileName: 'image.png',
      ),
    );

    expect(methods, ['getSaveCacheDirectory', 'saveImage']);
    expect(await File(stagedPath!).exists(), isFalse);
  });

  test('已有缓存文件会流式暂存到受信任目录且原文件不会被删除', () async {
    final cached = File('${temporaryRoot.path}/cached.webp');
    await cached.writeAsBytes([5, 6, 7], flush: true);
    final trusted = Directory('${temporaryRoot.path}/trusted');
    String? receivedPath;
    final service = ChatImageSaveService(
      supportedPlatform: true,
      temporaryDirectoryProvider: () async => trusted,
      nativeInvoker: (method, arguments) async {
        receivedPath = arguments['path']! as String;
        expect(receivedPath, isNot(cached.path));
        expect(receivedPath, startsWith('${trusted.path}/'));
        expect(await File(receivedPath!).readAsBytes(), [5, 6, 7]);
        return true;
      },
    );

    await service.save(
      ChatImageSaveSource.file(
        file: cached,
        mimeType: 'image/webp',
        suggestedFileName: 'rCoding-image.webp',
      ),
    );

    expect(await File(receivedPath!).exists(), isFalse);
    expect(await cached.exists(), isTrue);
  });

  test('原生未返回缓存目录时映射为保存失败', () async {
    final service = ChatImageSaveService(
      supportedPlatform: true,
      nativeInvoker: (method, arguments) async => '',
    );

    expect(
      () => service.save(
        ChatImageSaveSource.bytes(
          bytes: Uint8List.fromList([1]),
          mimeType: 'image/png',
          suggestedFileName: 'image.png',
        ),
      ),
      throwsA(
        isA<ChatImageSaveException>().having(
          (error) => error.failure,
          'failure',
          ChatImageSaveFailure.saveFailed,
        ),
      ),
    );
  });

  test('原生权限拒绝映射为稳定失败类型', () async {
    final service = ChatImageSaveService(
      supportedPlatform: true,
      temporaryDirectoryProvider: () async => temporaryRoot,
      nativeInvoker: (method, arguments) async {
        throw PlatformException(code: 'permission_denied');
      },
    );

    expect(
      () => service.save(
        ChatImageSaveSource.bytes(
          bytes: Uint8List.fromList([1]),
          mimeType: 'image/png',
          suggestedFileName: 'image.png',
        ),
      ),
      throwsA(
        isA<ChatImageSaveException>().having(
          (error) => error.failure,
          'failure',
          ChatImageSaveFailure.permissionDenied,
        ),
      ),
    );
  });

  test('非移动平台和超大图片会在调用原生层前失败', () async {
    var invoked = false;
    final unsupported = ChatImageSaveService(
      supportedPlatform: false,
      nativeInvoker: (method, arguments) async {
        invoked = true;
        return true;
      },
    );

    expect(
      () => unsupported.save(
        ChatImageSaveSource.bytes(
          bytes: Uint8List.fromList([1]),
          mimeType: 'image/png',
          suggestedFileName: 'image.png',
        ),
      ),
      throwsA(
        isA<ChatImageSaveException>().having(
          (error) => error.failure,
          'failure',
          ChatImageSaveFailure.unsupportedPlatform,
        ),
      ),
    );

    final limited = ChatImageSaveService(
      supportedPlatform: true,
      maxBytes: 2,
      temporaryDirectoryProvider: () async => temporaryRoot,
      nativeInvoker: (method, arguments) async {
        invoked = true;
        return true;
      },
    );
    expect(
      () => limited.save(
        ChatImageSaveSource.bytes(
          bytes: Uint8List.fromList([1, 2, 3]),
          mimeType: 'image/png',
          suggestedFileName: 'image.png',
        ),
      ),
      throwsA(
        isA<ChatImageSaveException>().having(
          (error) => error.failure,
          'failure',
          ChatImageSaveFailure.imageTooLarge,
        ),
      ),
    );
    expect(invoked, isFalse);
  });
}
