import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/chat_message.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_conversation_render_row.dart';
import 'package:remote_vibecoding_mobile/models/session_plan_snapshot.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_position_controller.dart';
import 'package:remote_vibecoding_mobile/widgets/running_mascot_indicator.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_detail_scaffold.dart';

const sessionErrorMessage = '连接暂时中断，请检查网络后重试。';

List<SessionConversationRenderRow> errorBannerRows({int count = 3}) => [
  for (var index = 0; index < count; index++)
    SessionConversationMessageRow(
      id: 'message-$index',
      message: ChatMessageModel(
        id: 'message-$index',
        type: 'user',
        text: '聊天消息 $index：继续检查当前任务。',
        timestamp: '2026-10-14T07:00:00.000Z',
        isComplete: true,
      ),
    ),
];

/// 使用真实聊天页，确保测试包含 Scaffold、透明导航和原有输入区的布局关系。
SessionDetailScaffold errorBannerScaffold({
  required TextEditingController inputController,
  required SessionConversationPositionController positionController,
  required List<SessionConversationRenderRow> rows,
  String? errorMessage = sessionErrorMessage,
  bool showAppBar = true,
  VoidCallback? onRetry,
  SessionPlanSnapshotModel? planSnapshot,
}) => SessionDetailScaffold(
  showAppBar: showAppBar,
  onOpenSessionList: () {},
  title: '当前会话',
  onScrollToTop: () {},
  canInterruptTurn: false,
  showInterruptProgress: false,
  onInterruptTurn: () {},
  onOpenActions: () {},
  onOpenAddActions: () {},
  onOpenPendingActions: () {},
  pendingApprovalCount: 0,
  pendingInputCount: 0,
  inputController: inputController,
  canSubmitFollowUp: false,
  submittingPrompt: false,
  statusText: '待处理',
  runtimeConfigControl: null,
  permissionControl: null,
  mascotState: SessionMascotState.waiting,
  inputActionLabel: '发送',
  onSubmitFollowUp: () {},
  pendingAttachments: const [],
  pendingWorkspaceFileRefs: const [],
  pickingAttachment: false,
  onRemoveAttachment: (_) {},
  onRemoveWorkspaceFileRef: (_) {},
  loading: false,
  session: const RemoteSessionModel(
    id: 'error-layout-session',
    provider: 'codex',
    title: '当前会话',
    workspacePath: '/workspace',
    status: 'completed',
    command: 'codex',
    args: [],
    prompt: '检查当前任务',
    createdAt: '2026-10-14T07:00:00.000Z',
    lastUpdatedAt: '2026-10-14T07:00:00.000Z',
  ),
  errorMessage: errorMessage,
  conversationRows: rows,
  onToggleStageProcess: (_) {},
  isTurnFileListExpanded: (_) => false,
  onToggleTurnFileList: (_) {},
  onOpenTurnFile: (_) {},
  onReviewAllFiles: () {},
  onRetry: onRetry ?? () {},
  onBack: () {},
  canLoadOlderEvents: false,
  onTopRefresh: () async {},
  positionController: positionController,
  messageListTopPadding: 12,
  loadingOlderEvents: false,
  hasMoreOlderEvents: false,
  hasLoadedOlderEvents: false,
  onLoadOlderEvents: () async {},
  gatewayConfig: const AuthConfig(
    baseUrl: 'http://127.0.0.1:1',
    username: 'test',
    token: 'test',
  ),
  namespaceId: 'test',
  sessionId: 'error-layout-session',
  planSnapshot: planSnapshot,
  subagentSnapshot: null,
  planPanelCollapsed: true,
  onTogglePlanCollapsed: () {},
);
