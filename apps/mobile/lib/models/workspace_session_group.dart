import '../l10n/app_text.dart';
import 'remote_session.dart';

const assistantSessionGroupKey = 'session-group:assistant';
const _developmentSessionGroupPrefix = 'session-group:development:';
const conversationSessionSectionKey = 'session-section:conversation';
const developmentSessionSectionKey = 'session-section:development';

class WorkspaceSessionGroup {
  const WorkspaceSessionGroup({
    required this.groupKey,
    required this.workspacePath,
    required this.title,
    required this.sessions,
    required this.latestActivityAt,
    required this.priority,
    required this.isAssistantGroup,
  });

  final String groupKey;
  final String workspacePath;
  final String title;
  final List<RemoteSessionModel> sessions;
  final DateTime latestActivityAt;
  final int priority;
  final bool isAssistantGroup;

  int get count => sessions.length;
  bool get hasActiveSession => priority > 0;
}

class SessionListSection {
  const SessionListSection({
    required this.groupKey,
    required this.title,
    required this.sessions,
    required this.workspaceGroups,
    required this.priority,
    required this.isConversationSection,
  });

  final String groupKey;
  final String title;
  final List<RemoteSessionModel> sessions;
  final List<WorkspaceSessionGroup> workspaceGroups;
  final int priority;
  final bool isConversationSection;

  int get count =>
      sessions.length +
      workspaceGroups.fold<int>(0, (total, group) => total + group.count);
  bool get hasActiveSession => priority > 0;
}

bool shouldCollapseWorkspaceSessionGroup({
  required bool hasActiveSession,
  required bool manuallyExpanded,
  required bool manuallyCollapsed,
}) {
  if (manuallyCollapsed) {
    return true;
  }
  if (manuallyExpanded) {
    return false;
  }
  return !hasActiveSession;
}

bool shouldCollapseSessionListSection({
  required bool manuallyExpanded,
  required bool manuallyCollapsed,
}) {
  if (manuallyCollapsed) {
    return true;
  }
  return false;
}

List<WorkspaceSessionGroup> buildWorkspaceSessionGroups(
  List<RemoteSessionModel> sessions,
) {
  final buckets = <String, List<RemoteSessionModel>>{};
  for (final session in sessions) {
    if (session.isHidden) {
      continue;
    }
    final key = session.isAssistant
        ? assistantSessionGroupKey
        : '$_developmentSessionGroupPrefix${_normalizeWorkspacePath(session.workspacePath)}';
    buckets.putIfAbsent(key, () => <RemoteSessionModel>[]).add(session);
  }

  final groups = buckets.entries.map((entry) {
    final isAssistantGroup = entry.key == assistantSessionGroupKey;
    final workspacePath = isAssistantGroup
        ? ''
        : entry.key.substring(_developmentSessionGroupPrefix.length);
    final groupSessions = [...entry.value]..sort(_comparePinnedSessionActivity);
    final latestActivity = entry.value.isEmpty
        ? DateTime.fromMillisecondsSinceEpoch(0)
        : entry.value
              .map((session) => _parseTime(session.effectiveActivityAt))
              .reduce(
                (current, next) => next.isAfter(current) ? next : current,
              );
    final priority = groupSessions
        .map(_workspaceGroupPriority)
        .fold<int>(0, (current, next) => next > current ? next : current);

    return WorkspaceSessionGroup(
      groupKey: entry.key,
      workspacePath: workspacePath,
      title: isAssistantGroup
          ? AppText.current('日常助手')
          : _workspaceTitle(workspacePath),
      sessions: List.unmodifiable(groupSessions),
      latestActivityAt: latestActivity,
      priority: priority,
      isAssistantGroup: isAssistantGroup,
    );
  }).toList();

  groups.sort((left, right) {
    final priorityCompare = right.priority.compareTo(left.priority);
    if (priorityCompare != 0) {
      return priorityCompare;
    }
    return right.latestActivityAt.compareTo(left.latestActivityAt);
  });

  return List.unmodifiable(groups);
}

List<SessionListSection> buildSessionListSections(
  List<WorkspaceSessionGroup> groups,
) {
  WorkspaceSessionGroup? assistantGroup;
  final developmentGroups = <WorkspaceSessionGroup>[];
  for (final group in groups) {
    if (group.isAssistantGroup) {
      assistantGroup = group;
    } else {
      developmentGroups.add(group);
    }
  }

  final sections = <SessionListSection>[];
  if (assistantGroup != null) {
    sections.add(
      SessionListSection(
        groupKey: conversationSessionSectionKey,
        title: AppText.current('对话'),
        sessions: assistantGroup.sessions,
        workspaceGroups: const [],
        priority: assistantGroup.priority,
        isConversationSection: true,
      ),
    );
  }
  if (developmentGroups.isNotEmpty) {
    sections.add(
      SessionListSection(
        groupKey: developmentSessionSectionKey,
        title: AppText.current('研发'),
        sessions: const [],
        workspaceGroups: List.unmodifiable(developmentGroups),
        priority: developmentGroups
            .map((group) => group.priority)
            .fold<int>(0, (current, next) => next > current ? next : current),
        isConversationSection: false,
      ),
    );
  }

  return List.unmodifiable(sections);
}

int _comparePinnedSessionActivity(
  RemoteSessionModel left,
  RemoteSessionModel right,
) {
  final pinnedCompare = (right.isPinned ? 1 : 0).compareTo(
    left.isPinned ? 1 : 0,
  );
  if (pinnedCompare != 0) {
    return pinnedCompare;
  }

  if (left.isPinned && right.isPinned) {
    final pinnedAtCompare = _parseTime(
      right.pinnedAt ?? '',
    ).compareTo(_parseTime(left.pinnedAt ?? ''));
    if (pinnedAtCompare != 0) {
      return pinnedAtCompare;
    }
  }

  return _parseTime(
    right.effectiveActivityAt,
  ).compareTo(_parseTime(left.effectiveActivityAt));
}

int _workspaceGroupPriority(RemoteSessionModel session) {
  if (session.status == 'waiting-approval') {
    return 3;
  }
  if (session.status == 'running' || session.status == 'starting') {
    return 2;
  }
  if (session.isResumable) {
    return 1;
  }
  return 0;
}

String _normalizeWorkspacePath(String value) {
  final trimmed = value.trim();
  if (trimmed.isEmpty) {
    return '';
  }
  return trimmed;
}

String _workspaceTitle(String workspacePath) {
  if (workspacePath.isEmpty) {
    return AppText.current('未设置目录');
  }

  final normalized = workspacePath.replaceAll('\\', '/');
  final parts = normalized
      .split('/')
      .where((item) => item.trim().isNotEmpty)
      .toList();
  if (parts.isEmpty) {
    return workspacePath;
  }
  return parts.last;
}

DateTime _parseTime(String value) {
  return DateTime.tryParse(value) ?? DateTime.fromMillisecondsSinceEpoch(0);
}
