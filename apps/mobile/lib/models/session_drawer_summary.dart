import 'remote_session.dart';

class SessionDrawerSummary {
  const SessionDrawerSummary({
    required this.visibleCount,
    required this.waitingApprovalCount,
    required this.runningCount,
    required this.resumableCount,
    required this.historyOnlyCount,
  });

  final int visibleCount;
  final int waitingApprovalCount;
  final int runningCount;
  final int resumableCount;
  final int historyOnlyCount;
}

SessionDrawerSummary buildSessionDrawerSummary(
  List<RemoteSessionModel> sessions,
) {
  var visibleCount = 0;
  var waitingApprovalCount = 0;
  var runningCount = 0;
  var resumableCount = 0;
  var historyOnlyCount = 0;

  // 状态数量必须与筛选条件互斥，避免一个会话同时抬高多个摘要数字。
  for (final session in sessions) {
    if (session.isHidden) {
      continue;
    }

    visibleCount += 1;
    if (session.status == 'waiting-approval') {
      waitingApprovalCount += 1;
    } else if (session.status == 'running' || session.status == 'starting') {
      runningCount += 1;
    } else if (session.isResumable) {
      resumableCount += 1;
    } else {
      historyOnlyCount += 1;
    }
  }

  return SessionDrawerSummary(
    visibleCount: visibleCount,
    waitingApprovalCount: waitingApprovalCount,
    runningCount: runningCount,
    resumableCount: resumableCount,
    historyOnlyCount: historyOnlyCount,
  );
}
