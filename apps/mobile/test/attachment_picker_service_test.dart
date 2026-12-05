import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/attachment_picker_service.dart';

void main() {
  late Directory temporaryDirectory;

  setUp(() async {
    temporaryDirectory = await Directory.systemTemp.createTemp(
      'rcodex-attachment-picker-',
    );
  });

  tearDown(() async {
    if (await temporaryDirectory.exists()) {
      await temporaryDirectory.delete(recursive: true);
    }
  });

  test('数量上限为零时不拉起系统选择器', () async {
    var pickerCalled = false;
    final service = AttachmentPickerService(
      picker: (_) async {
        pickerCalled = true;
        return null;
      },
    );

    expect(await service.pickAttachments(maxFiles: 0), isEmpty);
    expect(pickerCalled, isFalse);
  });

  test('用户取消选择时返回空列表', () async {
    final service = AttachmentPickerService(picker: (_) async => null);

    expect(await service.pickAttachments(), isEmpty);
  });

  test('跳过无效路径并在有效文件中执行数量上限', () async {
    final first = File('${temporaryDirectory.path}/first.txt');
    final second = File('${temporaryDirectory.path}/second.txt');
    await first.writeAsString('1');
    await second.writeAsString('22');
    final service = AttachmentPickerService(
      picker: (_) async => FilePickerResult([
        PlatformFile(
          name: 'missing.txt',
          path: '${temporaryDirectory.path}/missing.txt',
          size: 10,
        ),
        PlatformFile(name: 'first.txt', path: first.path, size: 1),
        PlatformFile(name: 'second.txt', path: second.path, size: 2),
      ]),
    );

    final result = await service.pickAttachments(maxFiles: 1);

    expect(result, hasLength(1));
    expect(result.single.name, 'first.txt');
    expect(result.single.path, first.path);
    expect(result.single.size, 1);
  });

  test('保留中文文件名和插件返回的文件信息', () async {
    final file = File('${temporaryDirectory.path}/测试附件.txt');
    await file.writeAsString('rcodex');
    final service = AttachmentPickerService(
      picker: (_) async => FilePickerResult([
        PlatformFile(
          name: '测试附件.txt',
          path: file.path,
          size: await file.length(),
        ),
      ]),
    );

    final result = await service.pickAttachments();

    expect(result, hasLength(1));
    expect(result.single.name, '测试附件.txt');
    expect(result.single.path, file.path);
    expect(result.single.size, 6);
  });

  test('只剩一个名额时使用系统单选', () async {
    bool? allowMultiple;
    final service = AttachmentPickerService(
      picker: (value) async {
        allowMultiple = value;
        return null;
      },
    );

    await service.pickAttachments(maxFiles: 1);

    expect(allowMultiple, isFalse);
  });
}
