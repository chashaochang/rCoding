import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_task.dart';
import 'package:remote_vibecoding_mobile/models/scheduled_run.dart';

void main() {
  test('编辑副本保留完整高级字段且不能改动原始任务', () {
    final task = ScheduledTask.fromJson({
      'id': 'task',
      'version': 7,
      'status': 'paused',
      'name': '原名称',
      'trigger': {
        'type': 'interval',
        'startsAt': '2026-10-20T00:00:00Z',
        'intervalSeconds': 600,
      },
      'maxRuntimeSeconds': 1800,
      'maxConsecutiveFailures': 5,
      'deliveryMode': 'source_session',
      'expiresAt': '2027-01-01T00:00:00Z',
      'futureOption': {'keep': true},
    });
    final input = task.editableInput();
    input['name'] = '新名称';
    (input['trigger'] as Map)['intervalSeconds'] = 900;
    expect(task.name, '原名称');
    expect(task.trigger['intervalSeconds'], 600);
    expect(input['maxRuntimeSeconds'], 1800);
    expect(input['deliveryMode'], 'source_session');
    expect(input['futureOption'], {'keep': true});
    expect(input.containsKey('version'), false);
    expect(task.version, 7);
  });
  test('未变化响应保留同一运行的结果，切换运行不能串内容', () {
    final first = ScheduledRunDetails.fromJson({
      'run': {'id': 'one'},
      'result': {'source': 'output', 'content': '完整结果', 'revision': 'r1'},
      'entries': [
        {'id': 'tool'},
      ],
    });
    Map<String, dynamic> unchanged(String id) => {
      'run': {'id': id},
      'result': {'unchanged': true, 'revision': 'r1'},
      'historyUnchanged': true,
      'entries': [],
    };
    final same = ScheduledRunDetails.fromJson(
      unchanged('one'),
      previous: first,
    );
    expect(same.content, '完整结果');
    expect(same.entries.single['id'], 'tool');
    final other = ScheduledRunDetails.fromJson(
      unchanged('two'),
      previous: same,
    );
    expect(other.content, isEmpty);
    expect(other.entries, isEmpty);
  });
  test('分页以服务端总数计算', () {
    expect(const SchedulePage([1, 2], total: 4, offset: 0).hasMore, true);
    expect(const SchedulePage([3, 4], total: 4, offset: 2).hasMore, false);
  });
}
