import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('SessionDetailScreen 的追问入口在任何前置 await 前使用单飞闸门', () {
    final source = File(
      'lib/screens/session_detail_screen.dart',
    ).readAsStringSync();

    expect(
      source,
      contains(
        'final SingleFlightGate _followUpSubmissionGate = SingleFlightGate();',
      ),
    );
    expect(
      source,
      contains('await _followUpSubmissionGate.run(_submitFollowUpOnce);'),
    );
    expect(source, contains('Future<void> _submitFollowUpOnce() async {'));
    expect(
      source,
      contains('await _reconcileSessionAfterSubmissionFailure();'),
    );
    expect(
      source,
      contains('Future<void> _reconcileSessionAfterSubmissionFailure() async'),
    );
    expect(source, contains('final activeRefresh = _activeSessionSyncFuture;'));
    expect(source, contains('await activeRefresh;'));
  });

  test('发送新需求直接进入 Store，不先重置会话数据窗口', () {
    final source = File(
      'lib/screens/session_detail_screen.dart',
    ).readAsStringSync();
    final methodStart = source.indexOf(
      'Future<void> _submitFollowUpOnce() async {',
    );
    final methodEnd = source.indexOf(
      'Future<void> _reconcileSessionAfterSubmissionFailure()',
      methodStart,
    );
    expect(methodStart, greaterThanOrEqualTo(0));
    expect(methodEnd, greaterThan(methodStart));

    final methodSource = source.substring(methodStart, methodEnd);
    expect(methodSource, isNot(contains('_returnToLatest')));
    expect(
      methodSource,
      contains('_conversationStore.appendOptimisticMessage'),
    );
    expect(methodSource, isNot(contains('_messages = [')));
  });

  test('绑定 Provider 异常会阻止详情页发起新执行但保留旧会话兼容路径', () {
    final source = File(
      'lib/screens/session_detail_screen.dart',
    ).readAsStringSync();

    expect(source, contains('AgentProviderRepository.instance'));
    expect(source, contains('_providerBindingAllowsExecution'));
    expect(source, contains('if (!_providerBindingAllowsExecution)'));
    expect(source, contains('fallbackProvider: provider'));
  });

  test('续问、插话、中断和运行配置统一按 Provider 能力判断', () {
    final source = File(
      'lib/screens/session_detail_screen.dart',
    ).readAsStringSync();

    expect(source, contains('_providerCapabilities.actions.canContinue'));
    expect(source, contains('_providerCapabilities.actions.canSteer'));
    expect(source, contains('_providerCapabilities.actions.canInterrupt'));
    expect(
      source,
      contains('_providerCapabilities.actions.canUpdateRuntimeConfig'),
    );
    expect(source, contains('_providerCapabilities.actions.canRebuild'));
    expect(source, contains('_filterRuntimeConfigForProvider(config)'));
    expect(
      source,
      contains('_providerCapabilities.runtimeConfig.permissionModes'),
    );
  });
}
