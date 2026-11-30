import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/services/session_sync_scheduler.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_message_load_feedback.dart';

void main() {
  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('快速补齐提示至少显示520ms，然后淡出且不占正文布局', (tester) async {
    final feedback = ValueNotifier(SessionSyncFeedback.loading);
    addTearDown(feedback.dispose);
    await tester.pumpWidget(_demo(feedback));
    final rect = tester.getRect(find.text('已有正文'));
    expect(find.text('正在加载消息…'), findsOneWidget);

    feedback.value = SessionSyncFeedback.idle;
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('正在加载消息…'), findsOneWidget);
    expect(tester.getRect(find.text('已有正文')), rect);
    await tester.pump(const Duration(milliseconds: 230));
    expect(find.text('正在加载消息…'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 160));
    await tester.pump();
    expect(find.text('正在加载消息…'), findsNothing);
    expect(tester.getRect(find.text('已有正文')), rect);
  });

  testWidgets('连续补齐保留圆环节点，反馈更新不重建正文', (tester) async {
    final feedback = ValueNotifier(SessionSyncFeedback.idle);
    addTearDown(feedback.dispose);
    var bodyBuilds = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Stack(
            children: [
              Builder(
                builder: (_) {
                  bodyBuilds++;
                  return const Text('已有正文');
                },
              ),
              SessionMessageLoadFeedback(
                loadingOlder: false,
                syncFeedback: feedback,
              ),
            ],
          ),
        ),
      ),
    );
    feedback.value = SessionSyncFeedback.loading;
    await tester.pump();
    final element = tester.element(
      find.byKey(const ValueKey('older-events-loading-spinner')),
    );
    await tester.pump(const Duration(seconds: 2));
    feedback.value = SessionSyncFeedback.loading;
    await tester.pump();
    expect(
      tester.element(
        find.byKey(const ValueKey('older-events-loading-spinner')),
      ),
      same(element),
    );
    expect(bodyBuilds, 1);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('手动历史优先且只展示一个加载状态，结束后恢复补齐提示', (tester) async {
    final feedback = ValueNotifier(SessionSyncFeedback.loading);
    addTearDown(feedback.dispose);
    await tester.pumpWidget(_demo(feedback, loadingOlder: true));
    expect(find.text('正在加载更早消息…'), findsOneWidget);
    expect(find.text('正在加载消息…'), findsNothing);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    await tester.pumpWidget(_demo(feedback));
    expect(find.text('正在加载更早消息…'), findsNothing);
    expect(find.text('正在加载消息…'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  for (final locale in [AppLocalePreset.zh, AppLocalePreset.en]) {
    testWidgets('同步失败不展示重试浮层且后续加载可正常显示 $locale', (tester) async {
      AppText.setLocalePreset(locale);
      final feedback = ValueNotifier(SessionSyncFeedback.failed);
      addTearDown(feedback.dispose);
      await tester.pumpWidget(_demo(feedback));
      expect(find.text("Couldn't load. Tap to retry"), findsNothing);
      expect(find.text('加载失败，轻触重试'), findsNothing);
      expect(find.text('已有正文'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('session-message-sync-retry')),
        findsNothing,
      );
      feedback.value = SessionSyncFeedback.loading;
      await tester.pump();
      expect(
        find.text(
          locale == AppLocalePreset.en ? 'Loading messages…' : '正在加载消息…',
        ),
        findsOneWidget,
      );
      expect(find.text("Couldn't load. Tap to retry"), findsNothing);
      final label = tester.widget<Text>(
        find.byKey(const ValueKey('older-events-loading-label')),
      );
      expect(label.style?.fontSize, 12);
      expect(label.style?.fontWeight, FontWeight.w400);
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }

  testWidgets('加载失败后提示按最短显示时间正常退出，不遗留圆环', (tester) async {
    final feedback = ValueNotifier(SessionSyncFeedback.loading);
    addTearDown(feedback.dispose);
    await tester.pumpWidget(_demo(feedback));
    final rect = tester.getRect(find.text('已有正文'));
    feedback.value = SessionSyncFeedback.failed;
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('正在加载消息…'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 230));
    await tester.pump(const Duration(milliseconds: 160));
    await tester.pump();
    expect(find.text('加载失败，轻触重试'), findsNothing);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(tester.getRect(find.text('已有正文')), rect);
  });

  testWidgets('窄屏放大字体不溢出，减少动画时最短提示后直接结束', (tester) async {
    tester.view.physicalSize = const Size(240, 480);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    AppText.setLocalePreset(AppLocalePreset.en);
    final feedback = ValueNotifier(SessionSyncFeedback.loading);
    addTearDown(feedback.dispose);
    await tester.pumpWidget(
      _demo(feedback, disableAnimations: true, textScale: 2),
    );
    feedback.value = SessionSyncFeedback.idle;
    await tester.pump(const Duration(milliseconds: 530));
    await tester.pump();
    expect(find.text('Loading messages…'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('页面销毁清理展示Timer与订阅，迟到反馈没有setState异常', (tester) async {
    final feedback = ValueNotifier(SessionSyncFeedback.loading);
    addTearDown(feedback.dispose);
    await tester.pumpWidget(_demo(feedback));
    feedback.value = SessionSyncFeedback.idle;
    await tester.pump();
    await tester.pumpWidget(const SizedBox.shrink());
    feedback.value = SessionSyncFeedback.failed;
    await tester.pump(const Duration(seconds: 2));
    expect(tester.takeException(), isNull);
  });
}

Widget _demo(
  ValueNotifier<SessionSyncFeedback> feedback, {
  bool loadingOlder = false,
  bool disableAnimations = false,
  double textScale = 1,
}) => MaterialApp(
  home: Scaffold(
    body: MediaQuery(
      data: MediaQueryData(
        disableAnimations: disableAnimations,
        textScaler: TextScaler.linear(textScale),
      ),
      child: Stack(
        children: [
          const Positioned(top: 100, left: 20, child: Text('已有正文')),
          Positioned(
            top: 10,
            left: 20,
            right: 20,
            child: SessionMessageLoadFeedback(
              loadingOlder: loadingOlder,
              syncFeedback: feedback,
            ),
          ),
        ],
      ),
    ),
  ),
);
