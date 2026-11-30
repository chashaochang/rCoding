import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/assistant_content_block.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/generated_chat_image.dart';
import 'package:remote_vibecoding_mobile/models/memory_citation.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_image_preview.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_bubble.dart';
import 'package:remote_vibecoding_mobile/widgets/inline_visualization_card.dart';

void main() {
  const userMessage = ChatMessageModel(
    id: 'user-1',
    type: 'user',
    text: '优化一下浅色主题用户消息可读性',
    timestamp: '2026-05-28T00:00:00.000',
    isComplete: true,
  );
  const authConfig = AuthConfig(
    baseUrl: 'https://code.example.com',
    username: 'admin',
    token: 'token-1',
  );

  Future<void> pumpBubble(WidgetTester tester, ThemeData theme) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: theme,
        home: const Scaffold(body: ChatMessageBubble(message: userMessage)),
      ),
    );
  }

  testWidgets('浅色主题用户气泡使用正文文字', (tester) async {
    await pumpBubble(tester, AppThemeFactory.professionalLight());

    final text = tester.widget<SelectableText>(
      find.byWidgetPredicate(
        (widget) => widget is SelectableText && widget.data == userMessage.text,
      ),
    );

    expect(text.style?.color, AppThemeTokens.professionalLight.textPrimary);
  });

  testWidgets('深色主题用户气泡保留浅色正文文字', (tester) async {
    await pumpBubble(tester, AppThemeFactory.developerDark());

    final text = tester.widget<SelectableText>(
      find.byWidgetPredicate(
        (widget) => widget is SelectableText && widget.data == userMessage.text,
      ),
    );

    expect(text.style?.color, AppThemeTokens.developerDark.textPrimary);
  });

  testWidgets('复制按钮使用紧凑命中区', (tester) async {
    await pumpBubble(tester, AppThemeFactory.professionalLight());

    final copyButtonSize = tester.getSize(
      find.byKey(const ValueKey('chat-message-copy-button-hit-area')),
    );

    expect(copyButtonSize, const Size.square(22));
  });

  testWidgets('助手消息复制按钮位于底部行最右侧', (tester) async {
    const assistantMessage = ChatMessageModel(
      id: 'assistant-1',
      type: 'assistant',
      text: '好的。',
      timestamp: '2026-05-28T00:00:00.000',
      isComplete: true,
    );
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        home: const Scaffold(
          body: SizedBox(
            width: 390,
            child: ChatMessageBubble(message: assistantMessage),
          ),
        ),
      ),
    );

    // 参照 SizedBox 宽度（390），而非 Scaffold 宽度（测试默认 800）。
    // 助手消息有 8px 右边距，copyRect.right ≈ 390 - 8 = 382，验证其在可用宽度右侧。
    const bubbleContainerWidth = 390.0;
    final copyRect = tester.getRect(
      find.byKey(const ValueKey('chat-message-copy-button-hit-area')),
    );
    expect(copyRect.right, greaterThan(bubbleContainerWidth - 20));
  });

  testWidgets('气泡状态行展示交互时间', (tester) async {
    await pumpBubble(tester, AppThemeFactory.professionalLight());

    expect(find.text('已完成 · 05-28 00:00'), findsOneWidget);
  });

  testWidgets('浅色主题用户消息使用弱表面块', (tester) async {
    await pumpBubble(tester, AppThemeFactory.professionalLight());

    final frame = tester.widget<Container>(
      find.byKey(const ValueKey('user-message-frame')),
    );
    final decoration = frame.decoration! as BoxDecoration;

    expect(decoration.color, isNotNull);
    expect(decoration.border, isNull);
    expect(decoration.borderRadius, isNotNull);
  });

  testWidgets('深色主题用户消息使用弱表面块', (tester) async {
    await pumpBubble(tester, AppThemeFactory.developerDark());

    final frame = tester.widget<Container>(
      find.byKey(const ValueKey('user-message-frame')),
    );
    final decoration = frame.decoration! as BoxDecoration;

    expect(decoration.color, isNotNull);
    expect(decoration.border, isNull);
    expect(decoration.borderRadius, isNotNull);
  });

  testWidgets('图片附件显示为缩略图而不是普通文件 chip', (tester) async {
    const message = ChatMessageModel(
      id: 'user-image',
      type: 'user',
      text: '看这张图',
      timestamp: '2026-06-08T00:00:00.000Z',
      isComplete: true,
      attachments: [
        SessionAttachmentModel(
          id: 'att-1',
          originalName: 'result.png',
          mimeType: 'image/png',
          size: 2048,
          kind: 'image',
          relativePath: '.rcodex/attachments/session-1/result.png',
          absolutePath:
              '/data/project/.rcodex/attachments/session-1/result.png',
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        home: const Scaffold(
          body: ChatMessageBubble(
            message: message,
            gatewayConfig: authConfig,
            sessionId: 'session-1',
          ),
        ),
      ),
    );

    expect(find.byType(ChatImagePreview), findsOneWidget);
    expect(find.textContaining('result.png ·'), findsNothing);
  });

  testWidgets('实时生成图片显示为助手消息内图片', (tester) async {
    const message = ChatMessageModel(
      id: 'assistant-image',
      type: 'assistant',
      text: '图片生成完成。',
      timestamp: '2026-06-08T00:00:00.000Z',
      isComplete: true,
      generatedImages: [
        GeneratedChatImageModel(
          imageId: 'image-1',
          sha256:
              '431ced6916a2a21a156e38701afe55bbd7f88969fbbfc56d7fe099d47f265460',
          mimeType: 'image/png',
          byteSize: 68,
          relativePath:
              '.rcodex/generated-images/session-1/431ced6916a2a21a156e38701afe55bbd7f88969fbbfc56d7fe099d47f265460.png',
          historyAvailable: true,
          base64:
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        home: const Scaffold(
          body: ChatMessageBubble(
            message: message,
            gatewayConfig: authConfig,
            namespaceId: 'space-1',
            sessionId: 'session-1',
          ),
        ),
      ),
    );
    await tester.pump();

    expect(find.byType(ChatImagePreview), findsOneWidget);
    expect(find.text('图片生成完成。'), findsOneWidget);
  });

  testWidgets('助手消息按顺序混排 Markdown 和可视化卡片', (tester) async {
    const message = ChatMessageModel(
      id: 'assistant-inline-vis',
      type: 'assistant',
      text: '旧正文回退',
      timestamp: '2026-07-20T00:00:00.000Z',
      isComplete: true,
      contentBlocks: [
        AssistantMarkdownBlockModel('前文'),
        AssistantInlineVisualizationBlockModel(
          file: 'reports/theme.html',
          displayName: 'theme.html',
        ),
        AssistantMarkdownBlockModel('后文'),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        home: const Scaffold(
          body: ChatMessageBubble(
            message: message,
            gatewayConfig: authConfig,
            sessionId: 'session-1',
          ),
        ),
      ),
    );

    expect(find.byType(InlineVisualizationCard), findsOneWidget);
    expect(find.text('前文'), findsOneWidget);
    expect(find.text('后文'), findsOneWidget);
    expect(find.text('旧正文回退'), findsNothing);
  });

  testWidgets('助手消息可展开查看历史记忆引用', (tester) async {
    const message = ChatMessageModel(
      id: 'assistant-memory',
      type: 'assistant',
      text: '已按历史约定处理。',
      timestamp: '2026-07-25T00:00:00.000Z',
      isComplete: true,
      memoryCitation: MemoryCitationModel(
        sourceThreadCount: 2,
        entries: [
          MemoryCitationEntryModel(note: '项目提交信息使用中文', sourceLabel: '历史记忆 1'),
        ],
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        home: const Scaffold(body: ChatMessageBubble(message: message)),
      ),
    );

    expect(find.text('引用了历史记忆 · 2 个来源会话'), findsOneWidget);
    expect(find.text('项目提交信息使用中文'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('memory-citation-expansion')));
    await tester.pumpAndSettle();
    expect(find.text('项目提交信息使用中文'), findsOneWidget);
  });
}
