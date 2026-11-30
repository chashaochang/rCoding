import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/input_request.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/services/input_request_interaction_controller.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';
import 'package:remote_vibecoding_mobile/services/session_event_message_mapper.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_turn_grouper.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_turn.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/input_request_bottom_sheet.dart';
import 'support/settings_review.dart';

Map<String, dynamic> requestJson({String status = 'pending'}) => {
  'id': 'r',
  'sessionId': 's',
  'itemId': 'native',
  'turnId': 'turn',
  'createdAt': '2026-10-16T10:00:00Z',
  'transport': 'async-message',
  'isBlocking': false,
  'status': status,
  'questions': [
    {
      'id': 'q1',
      'question': '使用场景更偏向哪一种？',
      'isOther': true,
      'options': [
        {'label': '以电脑工作台为主，兼顾窄屏（推荐）'},
        {'label': '电脑和手机浏览器同等优化'},
      ],
    },
    {'id': 'q2', 'question': '需要保留哪些细节？', 'isOther': true, 'options': []},
  ],
};

void main() {
  setUpAll(loadSettingsReviewFonts);
  test('异步/旧 RPC 模型分别保留阻塞属性', () {
    expect(InputRequestModel.fromJson(requestJson()).isBlocking, isFalse);
    expect(InputRequestModel.fromJson({'id': 'legacy'}).isBlocking, isTrue);
    expect(
      InputRequestModel.fromJson(requestJson(status: 'expired')).canContinue,
      isTrue,
    );
  });

  test('原生开始、状态更新、缺字段完成只保留同一个问答卡，普通问句不推断', () {
    const mapper = SessionEventMessageMapper();
    GatewayEvent event(String type, Map<String, dynamic> payload) =>
        GatewayEvent(
          type: type,
          timestamp: '2026-10-16T10:00:00Z',
          sessionId: 's',
          payload: payload,
        );
    final messages = mapper.applyEvents(
      currentMessages: [],
      events: [
        event('session-output', {
          'eventType': 'item/started',
          'jsonPayload': {
            'item': {'id': 'native', 'type': 'agentMessage', 'text': ''},
          },
        }),
        event('input-requested', {'request': requestJson()}),
        event('input-resolved', {'request': requestJson(status: 'submitted')}),
        event('session-output', {
          'eventType': 'item/completed',
          'jsonPayload': {
            'item': {
              'id': 'native',
              'type': 'agentMessage',
              'text': '使用场景？',
              'inputRequest': requestJson(),
            },
          },
        }),
        event('session-output', {
          'eventType': 'item/completed',
          'jsonPayload': {
            'item': {'id': 'native', 'type': 'agentMessage', 'text': '使用场景？'},
          },
        }),
        event('session-output', {
          'eventType': 'item/completed',
          'jsonPayload': {
            'item': {'id': 'plain', 'type': 'agentMessage', 'text': '这样可以吗？'},
          },
        }),
      ],
    );
    expect(messages.length, 2);
    expect(messages.first.isInputRequest, isTrue);
    expect(messages.first.inputRequest!.status, 'submitted');
    expect(messages.last.isAssistant, isTrue);
    final turns = const SessionConversationTurnGrouper().group(
      messages: [
        const ChatMessageModel(
          id: 'prompt',
          type: 'user',
          text: '需求',
          timestamp: '2026-10-16T09:00:00Z',
          isComplete: true,
        ),
        ...messages,
      ],
      events: [],
      sessionStatus: 'completed',
      now: DateTime(2026, 10, 16),
    );
    expect(
      (turns.single as SessionConversationTurnEntry)
          .actionMessages
          .single
          .isInputRequest,
      isTrue,
    );
  });

  test('草稿逐题校验、显式跳过、修改答案换提交标识', () {
    final draft = InputAnswerDraft();
    final request = InputRequestModel.fromJson(requestJson());
    expect(() => draft.collect(request), throwsFormatException);
    draft.field('q1')
      ..mode = InputAnswerMode.text
      ..text = '自选';
    expect(() => draft.collect(request), throwsFormatException);
    draft.field('q2').mode = InputAnswerMode.skip;
    final first = draft.collect(request);
    expect(first.answers, {
      'q1': ['自选'],
    });
    expect(first.skippedQuestionIds, ['q2']);
    expect(draft.collect(request).submissionId, first.submissionId);
    draft.changed();
    expect(draft.collect(request).submissionId, isNot(first.submissionId));
  });

  test('每题明确暂不回答可以提交，但空白和部分跳过仍需补全', () {
    final request = InputRequestModel.fromJson(requestJson());
    final draft = InputAnswerDraft();
    expect(() => draft.collect(request), throwsFormatException);
    draft.field('q1').mode = InputAnswerMode.skip;
    expect(() => draft.collect(request), throwsFormatException);
    draft.field('q2').mode = InputAnswerMode.skip;
    final data = draft.collect(request);
    expect(data.answers, isEmpty);
    expect(data.skippedQuestionIds, ['q1', 'q2']);
    expect(data.cancel, isFalse);
    expect(draft.collect(request).submissionId, data.submissionId);
  });

  test('Claude 多选保留含逗号选项和其他输入，取消清空草稿', () {
    final request = InputRequestModel.fromJson({
      ...requestJson(),
      'transport': 'claude-tool',
      'questions': [
        {
          'id': 'q1',
          'question': '选择平台？',
          'multiSelect': true,
          'isOther': true,
          'options': [
            {'label': 'A,B'},
            {'label': '手机'},
          ],
        },
      ],
    });
    final controller = InputRequestInteractionController();
    addTearDown(controller.dispose);
    final draft = controller.draftFor(request);
    draft.field('q1')
      ..options.addAll(['手机', 'A,B'])
      ..includeText = true
      ..text = '其他设备';
    expect(request.questions.single.multiSelect, isTrue);
    expect(draft.collect(request).answers, {
      'q1': ['A,B', '手机', '其他设备'],
    });
    draft.field('q1').text = '';
    expect(() => draft.collect(request), throwsFormatException);
    controller.updateRequests([
      InputRequestModel.fromJson({
        ...requestJson(status: 'cancelled'),
        'transport': 'claude-tool',
        'revision': 2,
      }),
    ]);
    expect(draft.fields, isEmpty);
    expect(controller.draftFor(request).fields, isEmpty);
  });

  testWidgets('Claude 多选控件可同时选中，取消独立提交且关闭不等于取消', (tester) async {
    final request = InputRequestModel.fromJson({
      ...requestJson(),
      'transport': 'claude-tool',
      'questions': [
        {
          'id': 'q1',
          'question': '选择平台？',
          'multiSelect': true,
          'isOther': true,
          'options': [
            {'label': '手机'},
            {'label': '平板'},
          ],
        },
      ],
    });
    final controller = InputRequestInteractionController();
    addTearDown(controller.dispose);
    final calls = <InputAnswerSubmission>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: InputRequestBottomSheet(
            request: request,
            controller: controller,
            onSubmit: (r, data) async {
              calls.add(data);
              return InputRequestModel.fromJson({
                ...requestJson(status: 'cancelled'),
                'transport': 'claude-tool',
                'revision': 2,
              });
            },
          ),
        ),
      ),
    );
    await tester.tap(find.text('手机'));
    await tester.tap(find.text('平板'));
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.check_box), findsNWidgets(2));
    expect(controller.draftFor(request).collect(request).answers, {
      'q1': ['手机', '平板'],
    });
    expect(calls, isEmpty);
    await tester.tap(find.text('取消提问'));
    await tester.pumpAndSettle();
    expect(calls.single.cancel, isTrue);
    expect(calls.single.answers, isEmpty);
    expect(find.text('取消提问'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  test('已回答卡片不被迟到分页或无结构字段正文覆盖', () {
    const session = RemoteSessionModel(
      id: 's',
      provider: 'codex',
      title: '测试',
      prompt: '测试',
      workspacePath: '/tmp',
      status: 'completed',
      command: 'codex',
      args: [],
      createdAt: '2026-10-16T09:00:00Z',
      lastUpdatedAt: '2026-10-16T10:00:00Z',
    );
    final store = SessionConversationStore();
    store.applyLiveBatch(
      session: session,
      events: [
        GatewayEvent(
          type: 'input-resolved',
          sessionId: 's',
          timestamp: '2026-10-16T10:00:00Z',
          payload: {
            'request': {...requestJson(status: 'submitted'), 'revision': 2},
          },
        ),
      ],
    );
    store.commitRemoteBatch(
      generation: store.beginRemoteRequest(),
      session: session,
      timeline: AgentTimelinePage.empty,
      events: [
        GatewayEvent(
          type: 'session-output',
          sessionId: 's',
          timestamp: '2026-10-16T09:59:00Z',
          payload: {
            'eventType': 'item/completed',
            'jsonPayload': {
              'item': {
                'type': 'agentMessage',
                'id': 'native',
                'text': '普通回放副本',
              },
            },
          },
        ),
      ],
      hasMoreOlderEvents: false,
    );
    expect(
      store.state.messages
          .singleWhere((m) => m.id == 'native')
          .inputRequest!
          .status,
      'submitted',
    );
  });

  for (final width in [320.0, 390.0]) {
    testWidgets('多题提交失败可重试，关闭重开保留草稿，${width.toInt()}dp 大字号与键盘', (tester) async {
      tester.view.physicalSize = Size(width, 720);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final controller = InputRequestInteractionController();
      final reviewKey = GlobalKey();
      addTearDown(controller.dispose);
      final request = InputRequestModel.fromJson(requestJson());
      final calls = <InputAnswerSubmission>[];
      var fail = true;
      await tester.pumpWidget(
        MaterialApp(
          theme: width == 320
              ? AppThemeFactory.professionalLight()
              : AppThemeFactory.developerDark(),
          builder: (context, child) => RepaintBoundary(
            key: reviewKey,
            child: MediaQuery(
              data: MediaQuery.of(
                context,
              ).copyWith(textScaler: const TextScaler.linear(2)),
              child: child!,
            ),
          ),
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showAppModalBottomSheet<void>(
                  context: context,
                  isScrollControlled: true,
                  builder: (_) => InputRequestBottomSheet(
                    request: request,
                    controller: controller,
                    onSubmit: (r, data) async {
                      calls.add(data);
                      if (fail) throw Exception('网络暂时不可用');
                      return InputRequestModel.fromJson({
                        ...requestJson(status: 'submitted'),
                        'answers': data.answers,
                        'skippedQuestionIds': data.skippedQuestionIds,
                      });
                    },
                  ),
                ),
                child: const Text('打开问题'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('打开问题'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('以电脑工作台为主，兼顾窄屏（推荐）'));
      await tester.pumpAndSettle();
      expect(calls, isEmpty);
      await captureSettingsReview(
        tester,
        reviewKey,
        'question-${width.toInt()}-large-text',
      );
      await tester.tap(find.text('提交回答'));
      await tester.pumpAndSettle();
      expect(find.text('请回答每个问题，或明确选择暂不回答'), findsOneWidget);
      expect(calls, isEmpty);
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('input-answer-q2')),
        220,
        scrollable: find
            .descendant(
              of: find.byKey(const ValueKey('input-questions-r')),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.enterText(
        find.byKey(const ValueKey('input-answer-q2')),
        '保留现有配色',
      );
      tester.view.viewInsets = const FakeViewPadding(bottom: 260);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await captureSettingsReview(
        tester,
        reviewKey,
        'question-${width.toInt()}-keyboard',
      );
      await tester.tap(find.text('提交回答'));
      await tester.pumpAndSettle();
      expect(calls, hasLength(1));
      expect(find.text('网络暂时不可用'), findsOneWidget);
      final id = calls.single.submissionId;
      tester.view.resetViewInsets();
      await tester.tap(find.byTooltip('关闭'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('打开问题'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.byKey(const ValueKey('input-answer-q2')),
        220,
        scrollable: find
            .descendant(
              of: find.byKey(const ValueKey('input-questions-r')),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      expect(find.text('保留现有配色'), findsOneWidget);
      fail = false;
      await tester.tap(find.text('提交回答'));
      await tester.pumpAndSettle();
      expect(calls, hasLength(2));
      expect(calls.last.submissionId, id);
      expect(calls.last.answers, {
        'q1': ['以电脑工作台为主，兼顾窄屏（推荐）'],
        'q2': ['保留现有配色'],
      });
      expect(find.byType(InputRequestBottomSheet), findsNothing);
      expect(find.text('打开问题'), findsOneWidget);
      expect(find.text('提交回答'), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('多端状态锁定和过期继续回答，不丢自由填写与跳过', (tester) async {
    final controller = InputRequestInteractionController();
    addTearDown(controller.dispose);
    final request = InputRequestModel.fromJson(requestJson());
    final draft = controller.draftFor(request);
    draft.field('q1')
      ..mode = InputAnswerMode.text
      ..text = '优先桌面';
    draft.field('q2').mode = InputAnswerMode.skip;
    InputAnswerSubmission? sent;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: InputRequestBottomSheet(
            request: request,
            controller: controller,
            onSubmit: (r, data) async {
              sent = data;
              return r;
            },
          ),
        ),
      ),
    );
    controller.updateRequests([
      InputRequestModel.fromJson(requestJson(status: 'sending')),
    ]);
    await tester.pump();
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    controller.updateSessionStatus('running');
    controller.updateRequests([
      InputRequestModel.fromJson(requestJson(status: 'expired')),
    ]);
    await tester.pump();
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    controller.updateSessionStatus('completed');
    await tester.pump();
    await tester.tap(find.text('继续回答'));
    await tester.pumpAndSettle();
    expect(sent!.answers, {
      'q1': ['优先桌面'],
    });
    expect(sent!.skippedQuestionIds, ['q2']);
  });
}
