import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';

void main() {
  testWidgets('用户上滑后普通内容更新不能恢复跟随', (tester) async {
    final controller = SessionConversationPositionController();
    addTearDown(controller.dispose);
    await _pumpConversation(tester, controller: controller);

    controller.followInitialContent();
    await tester.pumpAndSettle();
    expect(controller.followingLatest, isTrue);
    expect(controller.showScrollToLatest, isFalse);

    await tester.drag(find.byType(ListView), const Offset(0, 240));
    await tester.pumpAndSettle();

    expect(controller.followingLatest, isFalse);
    final offsetBeforeUpdate = controller.scrollController.offset;
    controller.handleConversationChanged(loadingOlder: false);
    await tester.pumpAndSettle();

    expect(
      controller.scrollController.offset,
      closeTo(offsetBeforeUpdate, 0.5),
    );
    expect(controller.showScrollToLatest, isTrue);
  });

  testWidgets('点击回到最新后恢复跟随并落在合法范围', (tester) async {
    final controller = SessionConversationPositionController();
    addTearDown(controller.dispose);
    await _pumpConversation(tester, controller: controller);

    controller.followInitialContent();
    await tester.pumpAndSettle();
    await tester.drag(find.byType(ListView), const Offset(0, 260));
    await tester.pumpAndSettle();
    expect(controller.followingLatest, isFalse);

    controller.scrollToLatest();
    await tester.pumpAndSettle();

    final position = controller.scrollController.position;
    expect(controller.followingLatest, isTrue);
    expect(controller.showScrollToLatest, isFalse);
    expect(
      position.pixels,
      inInclusiveRange(position.minScrollExtent, position.maxScrollExtent),
    );
    expect(position.maxScrollExtent - position.pixels, lessThanOrEqualTo(1));
  });

  testWidgets('发送消息命令定位到稳定用户消息并恢复跟随', (tester) async {
    final controller = SessionConversationPositionController();
    addTearDown(controller.dispose);
    final targetKey = GlobalKey();
    await _pumpConversation(
      tester,
      controller: controller,
      targetKey: targetKey,
    );

    controller.followInitialContent();
    await tester.pumpAndSettle();
    await tester.drag(find.byType(ListView), const Offset(0, 300));
    await tester.pumpAndSettle();
    expect(controller.followingLatest, isFalse);

    controller.followSubmittedMessage(() => targetKey);
    await tester.pumpAndSettle();

    expect(controller.followingLatest, isTrue);
    expect(targetKey.currentContext, isNotNull);
    final targetRect = tester.getRect(find.byKey(targetKey));
    final viewportRect = tester.getRect(find.byType(ListView));
    expect(targetRect.bottom, greaterThan(viewportRect.top));
    expect(targetRect.top, lessThan(viewportRect.bottom));
  });

  testWidgets('用户新手势会取消尚未执行的自动定位', (tester) async {
    final controller = SessionConversationPositionController();
    addTearDown(controller.dispose);
    await _pumpConversation(tester, controller: controller);

    controller.followInitialContent();
    await tester.pumpAndSettle();
    await tester.drag(find.byType(ListView), const Offset(0, 260));
    await tester.pumpAndSettle();
    final readingOffset = controller.scrollController.offset;

    controller.handleConversationChanged(
      loadingOlder: false,
      forceFollow: true,
    );
    await tester.startGesture(tester.getCenter(find.byType(ListView)));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 400));

    expect(controller.scrollController.offset, closeTo(readingOffset, 0.5));
  });

  testWidgets('首次定位不依赖延时重试，用户拖动后不会被迟到定位拉回', (tester) async {
    final controller = SessionConversationPositionController();
    addTearDown(controller.dispose);
    await _pumpConversation(tester, controller: controller);
    controller.followInitialContent();
    await tester.pump();
    await tester.pump();
    final position = controller.scrollController.position;
    expect(position.pixels, closeTo(position.maxScrollExtent, 1));
    await tester.drag(find.byType(ListView), const Offset(0, 240));
    await tester.pumpAndSettle();
    final readingOffset = position.pixels;
    await tester.pump(const Duration(seconds: 2));
    expect(position.pixels, closeTo(readingOffset, 0.5));
    expect(controller.followingLatest, isFalse);
  });
}

Future<void> _pumpConversation(
  WidgetTester tester, {
  required SessionConversationPositionController controller,
  GlobalKey? targetKey,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: NotificationListener<ScrollNotification>(
          onNotification: (notification) => controller.handleScrollNotification(
            notification,
            loadingOlder: false,
          ),
          child: ListView.builder(
            controller: controller.scrollController,
            itemExtent: 56,
            itemCount: 80,
            itemBuilder: (context, index) => SizedBox(
              key: index == 72 ? targetKey : ValueKey('row-$index'),
              height: 56,
              child: Text('消息 $index'),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pump();
}
