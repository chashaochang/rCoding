import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/markdown_external_link.dart';

void main() {
  test('App 外部链接生成稳定站点展示', () {
    final view = MarkdownExternalLinkModel.tryParse(
      'https://www.openai.com/research?id=1',
    );
    final sameHost = MarkdownExternalLinkModel.tryParse(
      'https://www.openai.com/docs',
    );

    expect(view, isNotNull);
    expect(view!.host, 'openai.com');
    expect(view.faviconUri, Uri.parse('https://www.openai.com/favicon.ico'));
    expect(view.tone, sameHost!.tone);
    expect(view.tone, inInclusiveRange(0, markdownLinkToneCount - 1));
  });

  test('App 只为安全的公开 HTTPS 域名加载 favicon', () {
    expect(
      MarkdownExternalLinkModel.tryParse('http://example.com/docs')?.faviconUri,
      isNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse('https://127.0.0.1/docs')?.faviconUri,
      isNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse('https://[::1]/docs')?.faviconUri,
      isNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse('https://localhost/docs')?.faviconUri,
      isNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse(
        'https://gateway.local/docs',
      )?.faviconUri,
      isNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse('https://intranet/docs')?.faviconUri,
      isNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse(
        'https://user:pass@example.com/docs',
      )?.faviconUri,
      isNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse(
        'https://example.com:8443/docs',
      )?.faviconUri,
      isNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse('mailto:test@example.com'),
      isNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse('workspace://src/main.dart'),
      isNull,
    );
  });

  test('App favicon 预算只统计唯一域名并限制为 12 个', () {
    final budget = MarkdownLinkIconBudget();

    expect(maxMarkdownFaviconHosts, 12);
    for (var index = 0; index < maxMarkdownFaviconHosts; index += 1) {
      final view = MarkdownExternalLinkModel.tryParse(
        'https://docs-$index.example.com/page',
        iconBudget: budget,
      );
      expect(view?.faviconUri, isNotNull);
    }

    expect(
      MarkdownExternalLinkModel.tryParse(
        'https://docs-0.example.com/another',
        iconBudget: budget,
      )?.faviconUri,
      isNotNull,
    );
    expect(
      MarkdownExternalLinkModel.tryParse(
        'https://overflow.example.com/page',
        iconBudget: budget,
      )?.faviconUri,
      isNull,
    );
  });

  test('App 外部链接拒绝无效地址并归一化 www 与尾点', () {
    expect(MarkdownExternalLinkModel.tryParse('not a url'), isNull);
    expect(MarkdownExternalLinkModel.tryParse('javascript:alert(1)'), isNull);
    expect(
      MarkdownExternalLinkModel.tryParse('https://www.Example.COM./docs')?.host,
      'example.com',
    );
  });
}
