import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_subagent_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/session_subagent_stop_controller.dart';

SessionSubagentModel agent(String id, {String status = 'running'}) =>
    SessionSubagentModel(
      id: id,
      name: id,
      status: status,
      updatedAt: '',
      threadId: id,
    );

void main() {
  testWidgets('停止确认冻结集合、双击去重、回执不是终态', (tester) async {
    final sent = <List<String>>[];
    final controller = SessionSubagentStopController(
      load: (_) async => {'a': '', 'b': ''},
      send: (_, ids) async {
        sent.add(ids);
        return {'a': 'requested'};
      },
    );
    controller.sync('s', [agent('a')]);
    await tester.pump();
    final confirm = Completer<bool>();
    final request = controller.stop(['a'], (_) => confirm.future);
    expect(controller.status('a'), 'pending');
    await controller.stop(['a'], (_) async => throw StateError('重复确认'));
    controller.sync('s', [agent('a'), agent('b')]);
    await tester.pump();
    confirm.complete(true);
    expect(await request, '停止请求已发送，正在等待确认。');
    await tester.pump();
    expect(sent, [
      ['a'],
    ]);
    expect(controller.status('a'), 'pending');
    expect(controller.status('b'), 'ready');
    controller.sync('s', [agent('a', status: 'interrupted'), agent('b')]);
    expect(controller.status('a'), isNull);
    controller.dispose();
  });

  testWidgets('取消、切会话、dispose 后确认都不会发送', (tester) async {
    var sends = 0;
    final controller = SessionSubagentStopController(
      load: (_) async => {'a': ''},
      send: (_, _) async {
        sends++;
        return {};
      },
    );
    controller.sync('s', [agent('a')]);
    await tester.pump();
    await controller.stop(['a'], (_) async => false);
    expect(sends, 0);
    final oldConfirm = Completer<bool>();
    final old = controller.stop(['a'], (_) => oldConfirm.future);
    controller.sync('other', [agent('a')]);
    await tester.pump();
    oldConfirm.complete(true);
    await old;
    expect(sends, 0);
    final disposedConfirm = Completer<bool>();
    final disposed = controller.stop(['a'], (_) => disposedConfirm.future);
    controller.dispose();
    disposedConfirm.complete(true);
    await disposed;
    expect(sends, 0);
  });

  testWidgets('部分失败与缺失结果允许失败项重试，后台停止轮询', (tester) async {
    var loads = 0;
    final controller = SessionSubagentStopController(
      load: (_) async {
        loads++;
        return {'a': '', 'b': ''};
      },
      send: (_, _) async => {'a': 'pending'},
    );
    controller.sync('s', [agent('a'), agent('b')]);
    await tester.pump();
    expect(
      await controller.stop(['a', 'b'], (_) async => true),
      '部分 Agent 未能停止，请检查状态后重试。',
    );
    await tester.pump();
    expect(controller.status('a'), 'pending');
    expect(controller.status('b'), 'ready');
    controller.setVisible(false);
    final before = loads;
    await tester.pump(const Duration(seconds: 9));
    expect(loads, before);
    controller.setVisible(true);
    await tester.pump();
    expect(loads, before + 1);
    controller.dispose();
  });

  testWidgets('迟到能力响应不覆盖新会话，失败不提供停止能力', (tester) async {
    final first = Completer<Map<String, String>>();
    final controller = SessionSubagentStopController(
      load: (id) => id == 'old' ? first.future : Future.value({'b': ''}),
      send: (_, _) async => throw StateError('network'),
    );
    controller.sync('old', [agent('a')]);
    controller.sync('new', [agent('b')]);
    await tester.pump();
    first.complete({'a': ''});
    await tester.pump();
    expect(controller.status('a'), isNull);
    expect(controller.status('b'), 'ready');
    expect(
      await controller.stop(['b'], (_) async => true),
      '停止请求未能确认，请刷新状态后重试。',
    );
    controller.dispose();
  });
}
