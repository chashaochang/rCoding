import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/services/session_event_tone.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_thinking_process.dart';
import 'package:remote_vibecoding_mobile/widgets/session_event_style.dart';
import 'package:remote_vibecoding_mobile/widgets/system_event_card.dart';

const _events = [
  ChatMessageModel(
    id: 'git',
    type: 'command',
    tag: 'Git',
    text: 'git status --short',
    command: 'git status --short',
    toolType: 'shell',
    timestamp: '',
    isComplete: true,
  ),
  ChatMessageModel(
    id: 'network',
    type: 'command',
    tag: 'Fetch',
    text: '读取接口文档',
    toolType: 'fetch',
    timestamp: '',
    isComplete: true,
  ),
  ChatMessageModel(
    id: 'file',
    type: 'command',
    tag: 'Read',
    text: '读取 lib/main.dart',
    toolType: 'read',
    timestamp: '',
    isComplete: true,
  ),
  ChatMessageModel(
    id: 'search',
    type: 'command',
    tag: 'Search',
    text: '查找模型选择入口',
    toolType: 'search',
    timestamp: '',
    isComplete: true,
  ),
  ChatMessageModel(
    id: 'reasoning',
    type: 'assistant',
    eventType: 'timeline/reasoning',
    text: '思考完成',
    timestamp: '',
    isComplete: true,
    details: [ChatMessageDetail(title: '思考过程', body: '检查选择反馈和保存时序。')],
  ),
  ChatMessageModel(
    id: 'agent',
    type: 'command',
    tag: 'Agent',
    text: '检查生命周期边界',
    toolType: 'subagent',
    timestamp: '',
    isComplete: true,
  ),
  ChatMessageModel(
    id: 'command',
    type: 'command',
    tag: 'Bash',
    text: 'flutter analyze',
    toolType: 'shell',
    command: 'flutter analyze',
    timestamp: '',
    isComplete: true,
  ),
  ChatMessageModel(
    id: 'warning',
    type: 'command',
    tag: 'Bash',
    text: 'rg needle lib/',
    command: 'rg needle lib/',
    toolType: 'shell',
    exitCode: 1,
    timestamp: '',
    isComplete: true,
    details: [ChatMessageDetail(title: '输出', body: '没有匹配结果')],
  ),
  ChatMessageModel(
    id: 'error',
    type: 'command',
    tag: 'Bash',
    text: 'flutter test',
    command: 'flutter test',
    toolType: 'shell',
    exitCode: 2,
    timestamp: '',
    isComplete: true,
    details: [ChatMessageDetail(title: '输出', body: '测试运行失败，退出码 2')],
  ),
];

void main() {
  setUpAll(() async {
    // 截图必须加载真实字体，flutter_test 默认 Ahem 只绘制方块。
    if (Platform.environment['RCODING_PREVIEW_DIR'] == null) return;
    final font = FontLoader('AlibabaPuHuiTi');
    for (final weight in [
      '55-Regular',
      '65-Medium',
      '75-SemiBold',
      '85-Bold',
    ]) {
      font.addFont(
        rootBundle.load(
          'assets/fonts/alibaba-puhuiti-2/AlibabaPuHuiTi-2-$weight.ttf',
        ),
      );
    }
    await font.load();
    final icons = FontLoader('MaterialIcons')
      ..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'));
    await icons.load();
  });
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('错误和警告保留工具名、退出码及可展开详情', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              SystemEventCard(message: _events[7]),
              SystemEventCard(message: _events[8]),
            ],
          ),
        ),
      ),
    );
    expect(find.text('Bash'), findsNWidgets(2));
    expect(find.text('Warning · 退出码 1'), findsOneWidget);
    expect(find.text('Error · 退出码 2'), findsOneWidget);
    expect(find.byIcon(Icons.warning_amber_rounded), findsOneWidget);
    expect(find.byIcon(Icons.error_outline_rounded), findsOneWidget);
    expect(find.text('测试运行失败，退出码 2'), findsNothing);
    await tester.tap(find.text('flutter test'));
    await tester.pumpAndSettle();
    expect(find.text('测试运行失败，退出码 2'), findsOneWidget);
  });

  testWidgets('320宽2倍字号长工具名与时间戳不溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(320, 640),
            textScaler: TextScaler.linear(2),
          ),
          child: const Scaffold(
            body: Padding(
              padding: EdgeInsets.all(24),
              child: SystemEventCard(
                message: ChatMessageModel(
                  id: 'long',
                  type: 'command',
                  tag: 'very-long-custom-tool-name',
                  text: '完整工具摘要',
                  timestamp: '2026-05-01T12:30:00',
                  isComplete: true,
                ),
              ),
            ),
          ),
        ),
      ),
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('过程明细时间在短摘要与长摘要下始终贴右，展开后不偏移', (tester) async {
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.view.devicePixelRatio = 1;
    for (final width in [320.0, 390.0, 840.0]) {
      for (final scale in [1.0, 2.0]) {
        for (final long in [false, true]) {
          tester.view.physicalSize = Size(width, 900);
          await tester.pumpWidget(
            MaterialApp(
              home: MediaQuery(
                data: MediaQueryData(
                  size: Size(width, 900),
                  textScaler: TextScaler.linear(scale),
                ),
                child: Scaffold(
                  body: Padding(
                    padding: const EdgeInsets.all(24),
                    child: SystemEventCard(
                      key: ValueKey('$width-$scale-$long'),
                      message: ChatMessageModel(
                        id: 'alignment',
                        type: 'command',
                        tag: long ? 'very-long-custom-tool-name' : 'Read',
                        text: long ? '检查执行过程中的长摘要是否挤压右侧时间显示' : '读取文件',
                        timestamp: '2026-05-01T12:30:00',
                        isComplete: true,
                        details: const [
                          ChatMessageDetail(title: '输出', body: '明细正文'),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          );
          final time = find.textContaining('12:30');
          expect(time, findsOneWidget);
          void expectRightAligned() {
            expect(tester.takeException(), isNull);
            expect(tester.widget<Text>(time).textAlign, TextAlign.right);
            final summary = find.text(long ? '检查执行过程中的长摘要是否挤压右侧时间显示' : '读取文件');
            final timeRect = tester.getRect(time);
            final paragraph = tester.renderObject<RenderParagraph>(time);
            final rowWidth =
                tester.getSize(find.byType(SystemEventCard)).width - 2;
            final naturalWidth = paragraph.getMaxIntrinsicWidth(
              double.infinity,
            );
            final expectedWidth = naturalWidth.clamp(0.0, rowWidth * .35 - 8);
            // 不仅检查右边界，还检查时间没有空占摘要可用空间。
            expect(timeRect.width, closeTo(expectedWidth, 0.1));
            expect(
              timeRect.left - tester.getRect(summary).right,
              closeTo(8, .1),
            );
            expect(
              tester.getRect(time).right,
              closeTo(tester.getRect(find.byType(SystemEventCard)).right, 0.1),
              reason: 'width=$width scale=$scale long=$long',
            );
          }

          expectRightAligned();
          await tester.tap(find.byType(InkWell).first);
          await tester.pumpAndSettle();
          expect(find.text('明细正文'), findsOneWidget);
          expectRightAligned();
        }
      }
    }
  });

  testWidgets('Timeline思考走过程行而不丢详情', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SessionConversationMessageView(
            message: _events[4],
            namespaceId: 'test',
            sessionId: 'test',
          ),
        ),
      ),
    );
    expect(find.byType(SystemEventCard), findsOneWidget);
    expect(find.byIcon(Icons.psychology_outlined), findsOneWidget);
    await tester.tap(find.text('思考'));
    await tester.pumpAndSettle();
    expect(find.text('检查选择反馈和保存时序。'), findsOneWidget);
  });

  for (final dark in [false, true]) {
    for (final large in [false, true]) {
      testWidgets('过程类型浅深色及320宽大字号可读 dark=$dark large=$large', (tester) async {
        tester.view.physicalSize = const Size(320, 1100);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final boundary = GlobalKey();
        final theme = dark
            ? AppThemeFactory.developerDark()
            : AppThemeFactory.professionalLight();
        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            home: MediaQuery(
              data: MediaQueryData(
                size: const Size(320, 1100),
                textScaler: TextScaler.linear(large ? 2 : 1),
              ),
              child: RepaintBoundary(
                key: boundary,
                child: Scaffold(
                  appBar: AppBar(title: const Text('执行过程')),
                  body: Padding(
                    padding: const EdgeInsets.all(12),
                    child: ListView(
                      children: [
                        for (final message in _events)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 10),
                            child: SystemEventCard(message: message),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        final context = tester.element(find.byType(SystemEventCard).first);
        final tokens = context.appThemeTokens;
        // 类型底色叠加后仍以主题文字阅读，不要求仅凭柔和颜色识别类型。
        for (final tone in SessionEventTone.values) {
          final background = Color.alphaBlend(
            sessionEventColor(context, tone).withValues(alpha: 0.08),
            tokens.pageBackground,
          );
          final a = tokens.textSecondary.computeLuminance();
          final b = background.computeLuminance();
          final contrast =
              (a > b ? a + .05 : b + .05) / (a > b ? b + .05 : a + .05);
          expect(contrast, greaterThanOrEqualTo(4.5), reason: '$dark $tone');
        }
        final output = Platform.environment['RCODING_PREVIEW_DIR'];
        if (output != null) {
          final render =
              boundary.currentContext!.findRenderObject()!
                  as RenderRepaintBoundary;
          await tester.runAsync(() async {
            final image = await render.toImage(pixelRatio: 2);
            final data = await image.toByteData(format: ui.ImageByteFormat.png);
            File(
              '$output/app-event-${dark ? 'dark' : 'light'}-${large ? 'large' : 'normal'}.png',
            ).writeAsBytesSync(data!.buffer.asUint8List());
            image.dispose();
          });
        }
      });
    }
  }
}
