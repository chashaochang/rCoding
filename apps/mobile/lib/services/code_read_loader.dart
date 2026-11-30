import 'dart:async';
import 'dart:isolate';

import 'code_read_document.dart';

/// 文档解析在后台完成；语法规则耗时异常时终止 worker，再用纯文本读取。
Future<CodeReadDocument> loadCodeReadDocument(CodeReadRequest request) async {
  if (request.isDiff ||
      !request.highlight ||
      request.content.length > codeHighlightMaxCharacters) {
    // 大文件只建线性索引，不因语法高亮时限重复解析同一份大文本。
    return Isolate.run(() => parseCodeReadDocument(request));
  }
  final port = ReceivePort();
  Isolate? worker;
  try {
    worker = await Isolate.spawn(_parseInWorker, (
      request: request,
      port: port.sendPort,
    ), onError: port.sendPort);
    final result = await port.first.timeout(const Duration(seconds: 3));
    if (result is CodeReadDocument) return result;
  } catch (_) {
    // 高亮不可用时仍须能阅读和复制完整原文。
  } finally {
    worker?.kill(priority: Isolate.immediate);
    port.close();
  }
  return Isolate.run(
    () => parseCodeReadDocument(
      CodeReadRequest(
        content: request.content,
        path: request.path,
        isDiff: request.isDiff,
        highlight: false,
      ),
    ),
  );
}

void _parseInWorker(({CodeReadRequest request, SendPort port}) input) {
  input.port.send(parseCodeReadDocument(input.request));
}
