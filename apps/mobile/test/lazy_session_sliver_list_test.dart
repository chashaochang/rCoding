import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/lazy_session_sliver_list.dart';

void main() {
  testWidgets('1000 条会话只构建视口附近的 Sliver 子项', (tester) async {
    var buildCount = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: SizedBox(
          width: 390,
          height: 700,
          child: CustomScrollView(
            slivers: [
              LazySessionSliverList(
                itemCount: 1000,
                itemBuilder: (context, index) {
                  buildCount += 1;
                  return SizedBox(height: 56, child: Text('session-$index'));
                },
              ),
            ],
          ),
        ),
      ),
    );

    final initialBuildCount = buildCount;
    expect(buildCount, lessThan(30));
    expect(find.text('session-999'), findsNothing);
    await tester.drag(find.byType(CustomScrollView), const Offset(0, -560));
    await tester.pump();
    expect(buildCount, lessThan(50));
    debugPrint(
      '[performance] lazy session sliver builds: '
      'initial=$initialBuildCount, afterScroll=$buildCount, total=1000',
    );
  });
}
