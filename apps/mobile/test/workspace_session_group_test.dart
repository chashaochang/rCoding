import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_type.dart';
import 'package:remote_vibecoding_mobile/models/workspace_session_group.dart';

void main() {
  test('groups sessions by workspace and sorts active groups first', () {
    final sessions = [
      _session(
        id: 'history',
        workspacePath: '/data/project-b',
        status: 'completed',
        updatedAt: '2026-06-17T08:00:00.000Z',
      ),
      _session(
        id: 'running',
        workspacePath: '/data/project-a',
        status: 'running',
        updatedAt: '2026-06-17T07:00:00.000Z',
      ),
      _session(
        id: 'waiting',
        workspacePath: '/data/project-c',
        status: 'waiting-approval',
        updatedAt: '2026-06-17T06:00:00.000Z',
      ),
    ];

    final groups = buildWorkspaceSessionGroups(sessions);

    expect(groups.map((group) => group.title), [
      'project-c',
      'project-a',
      'project-b',
    ]);
    expect(groups.first.priority, 3);
  });

  test('sorts sessions inside one workspace by latest activity', () {
    final groups = buildWorkspaceSessionGroups([
      _session(
        id: 'old',
        workspacePath: '/data/project',
        status: 'completed',
        updatedAt: '2026-06-17T08:00:00.000Z',
      ),
      _session(
        id: 'new',
        workspacePath: '/data/project',
        status: 'completed',
        updatedAt: '2026-06-17T09:00:00.000Z',
      ),
    ]);

    expect(groups, hasLength(1));
    expect(groups.single.sessions.map((session) => session.id), ['new', 'old']);
  });

  test('keeps pinned sessions at the top inside one workspace by pin time', () {
    final groups = buildWorkspaceSessionGroups([
      _session(
        id: 'new',
        workspacePath: '/data/project',
        status: 'completed',
        updatedAt: '2026-06-17T09:00:00.000Z',
      ),
      _session(
        id: 'pinned-earlier',
        workspacePath: '/data/project',
        status: 'completed',
        updatedAt: '2026-06-17T08:00:00.000Z',
        pinnedAt: '2026-06-17T10:00:00.000Z',
      ),
      _session(
        id: 'pinned-later',
        workspacePath: '/data/project',
        status: 'completed',
        updatedAt: '2026-06-17T07:00:00.000Z',
        pinnedAt: '2026-06-17T11:00:00.000Z',
      ),
    ]);

    expect(groups, hasLength(1));
    expect(groups.single.sessions.map((session) => session.id), [
      'pinned-later',
      'pinned-earlier',
      'new',
    ]);
    expect(
      groups.single.latestActivityAt,
      DateTime.parse('2026-06-17T09:00:00.000Z'),
    );
  });

  test('keeps empty workspace as unset directory group', () {
    final groups = buildWorkspaceSessionGroups([
      _session(
        id: 'unset',
        workspacePath: '',
        status: 'completed',
        updatedAt: '2026-06-17T08:00:00.000Z',
      ),
    ]);

    expect(groups.single.workspacePath, '');
    expect(groups.single.title, '未设置目录');
  });

  test('日常助手使用独立分组且不与空目录研发会话合并', () {
    final groups = buildWorkspaceSessionGroups([
      _session(
        id: 'assistant',
        workspacePath: '',
        status: 'completed',
        updatedAt: '2026-08-19T08:00:00.000Z',
        sessionType: SessionType.assistant,
      ),
      _session(
        id: 'legacy-development',
        workspacePath: '',
        status: 'completed',
        updatedAt: '2026-08-19T07:00:00.000Z',
      ),
    ]);

    expect(groups, hasLength(2));
    final assistant = groups.singleWhere((group) => group.isAssistantGroup);
    expect(assistant.groupKey, assistantSessionGroupKey);
    expect(assistant.workspacePath, isEmpty);
    expect(assistant.title, '日常助手');
    expect(assistant.sessions.single.id, 'assistant');
  });

  test('对话和研发稳定生成两个无混排一级分区', () {
    final groups = buildWorkspaceSessionGroups([
      _session(
        id: 'assistant',
        workspacePath: '',
        status: 'completed',
        updatedAt: '2026-08-24T08:00:00.000Z',
        sessionType: SessionType.assistant,
      ),
      _session(
        id: 'legacy-development',
        workspacePath: '',
        status: 'completed',
        updatedAt: '2026-08-24T07:00:00.000Z',
      ),
      _session(
        id: 'development',
        workspacePath: '/data/project',
        status: 'running',
        updatedAt: '2026-08-24T09:00:00.000Z',
      ),
    ]);

    final sections = buildSessionListSections(groups);

    expect(sections.map((section) => section.groupKey), [
      conversationSessionSectionKey,
      developmentSessionSectionKey,
    ]);
    expect(sections.map((section) => section.title), ['对话', '研发']);
    expect(sections.first.sessions.single.id, 'assistant');
    expect(sections.first.workspaceGroups, isEmpty);
    expect(sections.last.sessions, isEmpty);
    expect(sections.last.workspaceGroups, hasLength(2));
    expect(sections.last.count, 2);
  });

  test('一级分区默认展开且显式折叠优先', () {
    expect(
      shouldCollapseSessionListSection(
        manuallyExpanded: false,
        manuallyCollapsed: false,
      ),
      isFalse,
    );
    expect(
      shouldCollapseSessionListSection(
        manuallyExpanded: false,
        manuallyCollapsed: true,
      ),
      isTrue,
    );
  });

  test('excludes hidden sessions from drawer grouping', () {
    final groups = buildWorkspaceSessionGroups([
      _session(
        id: 'hidden',
        workspacePath: '/data/project',
        status: 'completed',
        updatedAt: '2026-06-17T08:00:00.000Z',
        hiddenAt: '2026-06-17T09:00:00.000Z',
      ),
    ]);

    expect(groups, isEmpty);
  });

  test('manual collapse overrides active workspace default expansion', () {
    expect(
      shouldCollapseWorkspaceSessionGroup(
        hasActiveSession: true,
        manuallyExpanded: false,
        manuallyCollapsed: false,
      ),
      isFalse,
    );
    expect(
      shouldCollapseWorkspaceSessionGroup(
        hasActiveSession: true,
        manuallyExpanded: false,
        manuallyCollapsed: true,
      ),
      isTrue,
    );
  });
}

RemoteSessionModel _session({
  required String id,
  required String workspacePath,
  required String status,
  required String updatedAt,
  String? hiddenAt,
  String? pinnedAt,
  SessionType sessionType = SessionType.development,
}) {
  return RemoteSessionModel(
    id: id,
    provider: 'codex',
    title: id,
    workspacePath: workspacePath,
    status: status,
    command: 'codex',
    args: const [],
    prompt: id,
    createdAt: updatedAt,
    lastUpdatedAt: updatedAt,
    hiddenAt: hiddenAt,
    pinnedAt: pinnedAt,
    sessionType: sessionType,
  );
}
