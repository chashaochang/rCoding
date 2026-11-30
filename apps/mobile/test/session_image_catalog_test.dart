import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/generated_chat_image.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/services/session_image_catalog.dart';

ChatMessageModel message(
  String id,
  String text, {
  List<GeneratedChatImageModel> images = const [],
}) => ChatMessageModel(
  id: id,
  type: 'assistant',
  text: text,
  timestamp: '2026-10-21T00:00:00Z',
  isComplete: true,
  generatedImages: images,
);

void main() {
  for (final complete in [false, true]) {
    test('非法百分号与UTF8链接不打断其它图片解析 complete=$complete', () {
      final catalog = SessionImageCatalog();
      final messages = [
        message(
          'links',
          '[中文日志](日志/运行.log) [日志](logs/service-%Q0.log) '
              '![坏图](bad%.png) ![截断](bad%0.png) ![编码](bad%FF.png) '
              '![正常](images/good%20image.png) ![中文](images/中文.png) '
              '![混合](图片/中文%20图片.png) ![编码中文](images/%E4%B8%AD%E6%96%87.png)',
        ),
      ];
      final images = catalog.project(
        sessionKey: 'malformed-links',
        revision: 1,
        messages: messages,
        complete: complete,
      );
      expect(images.map((e) => e.source), [
        'images/中文.png',
        '图片/中文 图片.png',
        'images/good image.png',
      ]);
      expect(
        catalog.project(
          sessionKey: 'malformed-links',
          revision: 1,
          messages: messages,
          complete: complete,
        ),
        same(images),
      );
    });
  }

  test('同一消息超过6张图片仍完整保留并去重', () {
    final images = SessionImageCatalog().project(
      sessionKey: 'many',
      revision: 1,
      messages: [
        message(
          'many',
          '${List.generate(24, (i) => '![图](images/$i.png)').join(' ')} ![重复](images/0.png)',
        ),
      ],
      complete: true,
    );
    expect(images.length, 24);
    expect(images.map((image) => image.key).toSet().length, 24);
  });
  test('上传图、无路径实时生成图与无扩展名HTTP图片均可进入目录', () {
    final result = SessionImageCatalog().project(
      sessionKey: 'all-sources',
      revision: 1,
      messages: [
        ChatMessageModel(
          id: 'm',
          type: 'assistant',
          text:
              '![图片](https://images.example/raw?id=1) [普通链接](https://images.example/page)',
          timestamp: '',
          isComplete: true,
          generatedImages: const [
            GeneratedChatImageModel(
              imageId: 'inline-id',
              sha256: '',
              mimeType: 'image/png',
              byteSize: 2,
              relativePath: '',
              historyAvailable: false,
              base64: 'AA==',
            ),
          ],
          attachments: const [
            SessionAttachmentModel(
              id: 'a',
              originalName: '上传.png',
              mimeType: 'image/png',
              size: 2,
              kind: 'image',
              relativePath: 'uploads/a.png',
              absolutePath: '/workspace/uploads/a.png',
            ),
          ],
        ),
      ],
    );
    expect(result.map((e) => e.source), [
      'https://images.example/raw?id=1',
      'uploads/a.png',
      'inline-id',
    ]);
    expect(result.last.generatedImage?.base64, 'AA==');
  });
  test('千条超长正文扫描边界与增量复用', () {
    final catalog = SessionImageCatalog();
    final text = '普通文字' * (SessionImageCatalog.maxTextCodeUnits ~/ 4);
    final messages = [for (var i = 0; i < 1000; i++) message('$i', text)];
    final watch = Stopwatch()..start();
    expect(
      catalog.project(sessionKey: 'large', revision: 1, messages: messages),
      isEmpty,
    );
    final cold = watch.elapsedMicroseconds;
    watch.reset();
    catalog.project(sessionKey: 'large', revision: 2, messages: messages);
    // ignore: avoid_print
    print(
      '[image catalog] longMessages=1000 coldUs=$cold cachedUs=${watch.elapsedMicroseconds}',
    );
  });
  test('总正文预算耗尽仍收集结构化图片，畸形链接保持有限解析', () {
    const image = GeneratedChatImageModel(
      imageId: 'g',
      sha256: '',
      mimeType: 'image/png',
      byteSize: 10,
      relativePath: 'generated.png',
      historyAvailable: true,
    );
    final catalog = SessionImageCatalog();
    final text =
        '${'[' * (SessionImageCatalog.maxTextCodeUnits - 12)}](broken.png';
    final watch = Stopwatch()..start();
    final result = catalog.project(
      sessionKey: 'bounded',
      revision: 1,
      messages: [
        message('old', '![超出正文预算](old.png)', images: [image]),
        message('long1', text),
        message('long2', text),
        message('long3', text),
      ],
    );
    expect(result.map((e) => e.source), ['generated.png']);
    // ignore: avoid_print
    print('[image catalog] malformedLinksUs=${watch.elapsedMicroseconds}');
  });
  test('同一消息重复链接不挤掉其它图片，并保留生成图数据', () {
    const image = GeneratedChatImageModel(
      imageId: 'g',
      sha256: 'hash',
      mimeType: 'image/png',
      byteSize: 10,
      relativePath: 'one.png',
      historyAvailable: true,
    );
    final images = SessionImageCatalog().project(
      sessionKey: 'duplicates',
      revision: 1,
      messages: [
        message(
          'm',
          '![二](two.png)\n${'![一](one.png)\n' * 10}',
          images: [image],
        ),
      ],
    );
    expect(images.map((image) => image.source), ['one.png', 'two.png']);
    expect(images.first.generatedImage, same(image));
  });
  test('保留已加载消息全部图片，顺序为新到旧', () {
    final catalog = SessionImageCatalog();
    final images = catalog.project(
      sessionKey: 's',
      revision: 1,
      messages: [
        for (var i = 0; i < 10; i++) message('$i', '![图](images/$i.png)'),
      ],
    );
    expect(images.map((e) => e.source), [
      'images/9.png',
      'images/8.png',
      'images/7.png',
      'images/6.png',
      'images/5.png',
      'images/4.png',
      'images/3.png',
      'images/2.png',
      'images/1.png',
      'images/0.png',
    ]);
  });
  test('生成图、相对链接和工作区绝对链接按身份去重，排除代码示例', () {
    final images = SessionImageCatalog().project(
      sessionKey: 's',
      revision: 1,
      workspacePath: '/workspace',
      messages: [
        message(
          'old',
          '',
          images: [
            const GeneratedChatImageModel(
              imageId: 'g',
              sha256: 'hash',
              mimeType: 'image/png',
              byteSize: 10,
              relativePath: 'images/one.png',
              historyAvailable: true,
            ),
          ],
        ),
        message(
          'new',
          '![图](./images/one.png)\n[图片](</workspace/images/one.png>)\n```md\n![不要](code.png)\n```\n[坏](javascript:bad.png)',
        ),
      ],
    );
    expect(images, hasLength(1));
    expect(images.single.source, '/workspace/images/one.png');
  });
  test('revision未变不重扫，切会话不能复用旧目录', () {
    final catalog = SessionImageCatalog();
    final messages = [message('m', '![图](a.png)')];
    final first = catalog.project(
      sessionKey: 's1',
      revision: 1,
      messages: messages,
    );
    for (var i = 0; i < 120; i++) {
      expect(
        identical(
          first,
          catalog.project(sessionKey: 's1', revision: 1, messages: messages),
        ),
        isTrue,
      );
    }
    expect(
      catalog.project(sessionKey: 's2', revision: 1, messages: []),
      isEmpty,
    );
  });
  test('新revision更新图片并限制扫描窗口与超长正文', () {
    final catalog = SessionImageCatalog();
    expect(
      catalog
          .project(
            sessionKey: 's',
            revision: 1,
            messages: [message('m', '![图](a.png)')],
          )
          .single
          .source,
      'a.png',
    );
    expect(
      catalog
          .project(
            sessionKey: 's',
            revision: 2,
            messages: [message('m', '![图](b.png)')],
          )
          .single
          .source,
      'b.png',
    );
    final watch = Stopwatch()..start();
    final items = catalog.project(
      sessionKey: 's',
      revision: 3,
      messages: [
        message('hidden', '![旧](old.png)'),
        for (var i = 0; i < 1000; i++) message('$i', '命令输出'),
      ],
    );
    watch.stop();
    expect(items, isEmpty);
    expect(
      catalog.project(
        sessionKey: 's',
        revision: 4,
        messages: [
          message(
            'long',
            '${'x' * SessionImageCatalog.maxTextCodeUnits}![图](large.png)',
          ),
        ],
      ),
      isEmpty,
    );
    // 性能只记录，不使用受机器负载影响的时间阈值。
    // ignore: avoid_print
    print('[image catalog] 1000 messages ${watch.elapsedMicroseconds}us');
  });
}
