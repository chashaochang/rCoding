import 'package:flutter/material.dart';
import '../../models/session_open_request.dart';
import '../../services/session_open_request_service.dart';
import '../../services/schedule_repository.dart';

void openScheduledSession(
  BuildContext context,
  ScheduleRepository repository,
  String sessionId,
) {
  // 返回 AppShell 后再发事件，避免执行会话仍被设置/详情页覆盖。
  Navigator.of(context).popUntil((route) => route.isFirst);
  SessionOpenRequestService.instance.openSession(
    SessionOpenRequest(
      namespaceId: repository.namespaceId,
      sessionId: sessionId,
    ),
  );
}
