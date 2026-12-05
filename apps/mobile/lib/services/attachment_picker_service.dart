import 'dart:io';

import 'package:file_picker/file_picker.dart';

import '../models/session_attachment.dart';

typedef AttachmentPicker =
    Future<FilePickerResult?> Function(bool allowMultiple);

/// 统一封装系统附件选择和结果校验，页面不感知具体平台插件。
class AttachmentPickerService {
  AttachmentPickerService({AttachmentPicker? picker})
    : _picker = picker ?? _pickFiles;

  static final AttachmentPickerService instance = AttachmentPickerService();

  final AttachmentPicker _picker;

  static Future<FilePickerResult?> _pickFiles(bool allowMultiple) {
    return FilePicker.platform.pickFiles(
      allowMultiple: allowMultiple,
      withData: false,
    );
  }

  Future<List<PendingSessionAttachmentModel>> pickAttachments({
    int maxFiles = 5,
  }) async {
    if (maxFiles <= 0) {
      return const [];
    }

    final result = await _picker(maxFiles > 1);
    if (result == null) {
      return const [];
    }

    final attachments = <PendingSessionAttachmentModel>[];
    for (final pickedFile in result.files) {
      if (attachments.length >= maxFiles) {
        break;
      }

      final path = pickedFile.path?.trim();
      if (path == null || path.isEmpty) {
        continue;
      }
      if (!await File(path).exists()) {
        continue;
      }

      attachments.add(
        PendingSessionAttachmentModel(
          name: pickedFile.name,
          path: path,
          size: pickedFile.size,
        ),
      );
    }
    return attachments;
  }
}
