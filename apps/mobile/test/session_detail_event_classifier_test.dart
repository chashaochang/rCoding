import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_detail_event_classifier.dart';

void main() {
  test('会话详情事件映射到唯一主类别', () {
    expect(
      classifySessionDetailEvent('session-status'),
      SessionDetailEventKind.sessionStatus,
    );
    expect(
      classifySessionDetailEvent('session-output'),
      SessionDetailEventKind.content,
    );
    expect(
      classifySessionDetailEvent('session-plan-updated'),
      SessionDetailEventKind.content,
    );
    expect(
      classifySessionDetailEvent('session-generated-image'),
      SessionDetailEventKind.content,
    );
    expect(
      classifySessionDetailEvent('session-memory-citation'),
      SessionDetailEventKind.content,
    );
    expect(
      classifySessionDetailEvent('schedule-draft'),
      SessionDetailEventKind.content,
    );
    expect(
      classifySessionDetailEvent('schedule-draft-updated'),
      SessionDetailEventKind.content,
    );
    expect(
      classifySessionDetailEvent('schedule-run-result'),
      SessionDetailEventKind.content,
    );
    expect(
      classifySessionDetailEvent('approval-requested'),
      SessionDetailEventKind.approval,
    );
    expect(
      classifySessionDetailEvent('input-resolved'),
      SessionDetailEventKind.inputRequest,
    );
    expect(
      classifySessionDetailEvent('session-finished'),
      SessionDetailEventKind.finished,
    );
    expect(
      classifySessionDetailEvent('unknown-event'),
      SessionDetailEventKind.other,
    );
  });
}
