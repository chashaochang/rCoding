import '../models/session_subagent_snapshot.dart';

/// 只排序有界展示副本，不改变父调用锚、快照顺序或停止资格。
List<SessionSubagentModel> orderSessionSubagentsForDisplay(
  List<SessionSubagentModel> agents,
) {
  final entries = agents.take(200).indexed.map((entry) {
    final (index, agent) = entry;
    return (
      agent: agent,
      index: index,
      rank: agent.isCompleted
          ? 2
          : (agent.isFailed || agent.isInterrupted ? 1 : 0),
      updatedAt: DateTime.tryParse(agent.updatedAt.trim()),
    );
  }).toList();
  // 每项只解析一次时间；无效时间固定放组尾，避免混用索引比较形成排序环。
  entries.sort((left, right) {
    final rank = left.rank.compareTo(right.rank);
    if (rank != 0) return rank;
    final leftTime = left.updatedAt;
    final rightTime = right.updatedAt;
    if (leftTime != null && rightTime != null) {
      final time = rightTime.compareTo(leftTime);
      if (time != 0) return time;
    } else if (leftTime != null || rightTime != null) {
      return leftTime != null ? -1 : 1;
    }
    return right.index.compareTo(left.index);
  });
  return entries.map((entry) => entry.agent).toList(growable: false);
}
