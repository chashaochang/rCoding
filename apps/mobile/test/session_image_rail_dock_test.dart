import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_image_rail_dock.dart';

const _handle = ValueKey('session-image-dock-handle');
const _content = ValueKey('expanded-images');

void main() {
  testWidgets('闲置4秒缩边，点击恢复同一个滚轮和选中位置', (tester) async {
    final fixture = _Fixture(tester);
    await fixture.mount();
    fixture.wheel.jumpToItem(3);
    await tester.pump();
    final element = tester.element(find.byKey(_content));
    await tester.pump(const Duration(milliseconds: 3900));
    expect(find.byKey(_handle), findsNothing);
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pumpAndSettle();
    expect(find.byKey(_handle), findsOneWidget);
    expect(find.byKey(_content), findsNothing);
    expect(tester.getSize(find.byKey(_handle)), const Size(48, 64));
    expect(
      tester.getSize(find.byKey(const ValueKey('session-image-dock-tab'))),
      const Size(28, 56),
    );
    await tester.tap(find.byKey(_handle));
    await tester.pumpAndSettle();
    expect(find.byKey(_handle), findsNothing);
    expect(tester.element(find.byKey(_content)), same(element));
    expect(fixture.wheel.selectedItem, 3);
    await fixture.dock();
    expect(find.byKey(_handle), findsOneWidget);
  });

  testWidgets('缩边释放原滚轮区域，正文点击与滚动不被透明层拦截', (tester) async {
    var tapped = 0;
    final fixture = _Fixture(tester, onBodyTap: () => tapped++);
    await fixture.mount();
    final rect = tester.getRect(find.byKey(_content));
    await fixture.dock();
    final bodyPoint = Offset(rect.right - 74, rect.center.dy);
    await tester.tapAt(bodyPoint);
    expect(tapped, 1);
    await tester.dragFrom(bodyPoint, const Offset(0, -120));
    await tester.pumpAndSettle();
    expect(fixture.body.offset, greaterThan(0));
    expect(fixture.wheel.selectedItem, 0);
    expect(find.byKey(_handle), findsOneWidget);
    await tester.tap(find.byKey(_handle));
    await tester.pumpAndSettle();
    expect(tapped, 1);
    expect(find.byKey(_content), findsOneWidget);
  });

  testWidgets('按住和双指接触不会缩边，全部释放后才重新计时', (tester) async {
    final fixture = _Fixture(tester);
    await fixture.mount();
    await tester.pump(const Duration(seconds: 3));
    final center = tester.getCenter(find.byType(ListWheelScrollView));
    final first = await tester.startGesture(center, pointer: 1);
    final second = await tester.startGesture(
      center + const Offset(10, 10),
      pointer: 2,
    );
    await tester.pump(const Duration(seconds: 10));
    expect(find.byKey(_handle), findsNothing);
    await first.up();
    await tester.pump(const Duration(seconds: 5));
    expect(find.byKey(_handle), findsNothing);
    await second.cancel();
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 3));
    expect(find.byKey(_handle), findsNothing);
    await fixture.dock();
    expect(find.byKey(_handle), findsOneWidget);
  });

  testWidgets('滚轮吸附结束后计时，长时间滚动不抢手势或影响正文', (tester) async {
    final fixture = _Fixture(tester);
    await fixture.mount();
    final animation = fixture.wheel.animateToItem(
      4,
      duration: const Duration(seconds: 7),
      curve: Curves.linear,
    );
    await tester.pump();
    await tester.pump(const Duration(seconds: 5));
    expect(find.byKey(_handle), findsNothing);
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();
    await animation;
    await tester.pump();
    expect(fixture.wheel.selectedItem, 4);
    expect(fixture.body.offset, 0);
    await tester.pump(const Duration(seconds: 3));
    expect(find.byKey(_handle), findsNothing);
    await fixture.dock();
    expect(find.byKey(_handle), findsOneWidget);
  });

  testWidgets('120次无关重建和数量更新不延长计时，也不自动展开', (tester) async {
    final fixture = _Fixture(tester);
    await fixture.mount();
    for (var i = 0; i < 120; i++) {
      await fixture.mount(count: i.isEven ? 8 : 9);
      await tester.pump(const Duration(milliseconds: 40));
    }
    expect(find.byKey(_handle), findsOneWidget);
    await fixture.mount(count: 12);
    expect(find.byKey(_handle), findsOneWidget);
    expect(find.text('12'), findsOneWidget);
    await fixture.mount(count: 1000);
    expect(find.text('99+'), findsOneWidget);
  });

  testWidgets('预览期间暂停，返回后给完整4秒；已经缩边的避让恢复不展开', (tester) async {
    final fixture = _Fixture(tester);
    await fixture.mount();
    await tester.pump(const Duration(seconds: 3));
    await fixture.mount(previewing: true);
    await tester.pump(const Duration(minutes: 2));
    expect(find.byKey(_handle), findsNothing);
    await fixture.mount();
    await tester.pump(const Duration(seconds: 3));
    expect(find.byKey(_handle), findsNothing);
    await fixture.dock();
    await fixture.mount(hidden: true);
    await tester.pump(const Duration(seconds: 10));
    expect(find.byKey(_handle), findsNothing);
    await fixture.mount();
    expect(find.byKey(_handle), findsOneWidget);
  });

  testWidgets('后台停止计时，恢复重新计时，销毁不留下Timer或监听器', (tester) async {
    final fixture = _Fixture(tester);
    await fixture.mount();
    await tester.pump(const Duration(seconds: 3));
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump(const Duration(minutes: 2));
    expect(find.byKey(_handle), findsNothing);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump(const Duration(seconds: 3));
    expect(find.byKey(_handle), findsNothing);
    await fixture.dock();
    await tester.tap(find.byKey(_handle));
    await tester.pumpAndSettle();
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 10));
    expect(tester.takeException(), isNull);
  });

  testWidgets('实际读屏与键盘焦点暂停缩边，系统无障碍开关不影响收起状态', (tester) async {
    final strategy = FocusManager.instance.highlightStrategy;
    FocusManager.instance.highlightStrategy =
        FocusHighlightStrategy.alwaysTraditional;
    addTearDown(() => FocusManager.instance.highlightStrategy = strategy);
    final focus = FocusNode();
    addTearDown(focus.dispose);
    final fixture = _Fixture(tester);
    await fixture.mount(accessible: true, accessibilityFocused: true);
    await tester.pump(const Duration(minutes: 2));
    expect(find.byKey(_handle), findsNothing);
    await fixture.mount(accessible: true, reducedMotion: true);
    await tester.pump(const Duration(seconds: 4));
    expect(find.byKey(_handle), findsOneWidget);
    expect(find.byKey(_content), findsNothing);
    await fixture.mount(accessible: true);
    await tester.pumpAndSettle();
    expect(find.byKey(_content), findsNothing);
    expect(find.byKey(_handle), findsOneWidget);
    await tester.tap(find.byKey(_handle));
    await tester.pumpAndSettle();
    await fixture.mount(
      child: TextButton(
        focusNode: focus,
        onPressed: () {},
        child: const Text('查看图片'),
      ),
    );
    focus.requestFocus();
    await tester.pump();
    await tester.pump(const Duration(seconds: 10));
    expect(find.byKey(_handle), findsNothing);
    focus.unfocus();
    await tester.pump();
    await fixture.dock();
    expect(find.byKey(_handle), findsOneWidget);
  });

  testWidgets('会话或连接重置后展开，新会话不继承旧计时和收起状态', (tester) async {
    final fixture = _Fixture(tester);
    await fixture.mount();
    await fixture.dock();
    await fixture.mount(identity: 'other');
    expect(find.byKey(_handle), findsNothing);
    await tester.pump(const Duration(seconds: 3));
    expect(find.byKey(_handle), findsNothing);
    await fixture.dock();
    expect(find.byKey(_handle), findsOneWidget);
  });

  testWidgets('缩边后的图片不接收键盘焦点，展开后恢复可访问', (tester) async {
    final focus = FocusNode();
    addTearDown(focus.dispose);
    final fixture = _Fixture(tester);
    await fixture.mount(
      child: TextButton(
        focusNode: focus,
        onPressed: () {},
        child: const Text('查看图片'),
      ),
    );
    await fixture.dock();
    focus.requestFocus();
    await tester.pump();
    expect(focus.hasFocus, isFalse);
    await tester.tap(find.byKey(_handle));
    await tester.pumpAndSettle();
    focus.requestFocus();
    await tester.pump();
    expect(focus.hasFocus, isTrue);
  });

  testWidgets('触摸后残留输入焦点不能永久阻止闲置缩边', (tester) async {
    final strategy = FocusManager.instance.highlightStrategy;
    FocusManager.instance.highlightStrategy =
        FocusHighlightStrategy.alwaysTouch;
    addTearDown(() => FocusManager.instance.highlightStrategy = strategy);
    final focus = FocusNode();
    addTearDown(focus.dispose);
    final fixture = _Fixture(tester);
    await fixture.mount(
      child: TextButton(
        focusNode: focus,
        onPressed: focus.requestFocus,
        child: const Text('查看图片'),
      ),
    );
    await tester.tap(find.text('查看图片'));
    await tester.pump();
    expect(focus.hasFocus, isTrue);
    await fixture.dock();
    expect(find.byKey(_handle), findsOneWidget);
  });
}

class _Fixture {
  _Fixture(this.tester, {this.onBodyTap}) {
    addTearDown(() async {
      await tester.pumpWidget(const SizedBox.shrink());
      wheel.dispose();
      body.dispose();
    });
  }
  final WidgetTester tester;
  final VoidCallback? onBodyTap;
  final wheel = FixedExtentScrollController();
  final body = ScrollController();

  Future<void> dock() async {
    await tester.pump(const Duration(seconds: 4));
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pumpAndSettle();
  }

  Future<void> mount({
    bool hidden = false,
    bool previewing = false,
    bool accessible = false,
    bool accessibilityFocused = false,
    bool reducedMotion = false,
    int count = 8,
    String identity = 'session',
    Widget? child,
  }) async {
    await tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(
            accessibleNavigation: accessible,
            disableAnimations: reducedMotion,
            textScaler: const TextScaler.linear(2),
          ),
          child: Scaffold(
            body: Stack(
              children: [
                Positioned.fill(
                  child: GestureDetector(
                    onTap: onBodyTap,
                    child: ListView.builder(
                      controller: body,
                      itemCount: 100,
                      itemExtent: 70,
                      itemBuilder: (_, index) => Text('流水 $index'),
                    ),
                  ),
                ),
                Align(
                  alignment: Alignment.centerRight,
                  child: SessionImageRailDock(
                    key: ValueKey(identity),
                    height: 300,
                    count: count,
                    hidden: hidden,
                    previewing: previewing,
                    accessibilityFocused: accessibilityFocused,
                    child: SizedBox(
                      key: _content,
                      width: 112,
                      child:
                          child ??
                          ListWheelScrollView(
                            controller: wheel,
                            itemExtent: 92,
                            physics: const FixedExtentScrollPhysics(),
                            children: [
                              for (var i = 0; i < 8; i++)
                                Center(child: Text('图$i')),
                            ],
                          ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
