import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/chat_message.dart';
import '../../models/gateway_event.dart';
import '../../models/remote_session.dart';
import '../../models/session_change.dart';
import '../../models/session_conversation_render_row.dart';
import '../../models/session_attachment.dart';
import '../../models/session_plan_snapshot.dart';
import '../../models/session_subagent_snapshot.dart';
import '../../models/workspace_file_reference.dart';
import '../../services/session_conversation_position_controller.dart';
import '../../services/session_sync_scheduler.dart';
import '../../services/session_image_catalog.dart';
import '../../theme/app_floating_style.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_system_ui.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_ambient_background.dart';
import '../app_motion_switcher.dart';
import '../app_floating_surface.dart';
import '../pending_action_bar.dart';
import '../running_mascot_indicator.dart';
import '../session_input_bar.dart';
import '../session_subagent_floating_panel.dart';
import 'session_conversation_viewport.dart';
import 'session_connection_error_view.dart';
import 'session_loading_view.dart';

const _sessionToolbarHeight = AppFloatingStyle.toolbarHeight;

class SessionDetailScaffold extends StatelessWidget {
  const SessionDetailScaffold({
    super.key,
    required this.showAppBar,
    required this.onOpenSessionList,
    required this.title,
    this.workspaceBranch,
    this.titleAccessory,
    required this.onScrollToTop,
    required this.canInterruptTurn,
    required this.showInterruptProgress,
    required this.onInterruptTurn,
    required this.onOpenActions,
    required this.onOpenAddActions,
    this.onSearchMessages,
    this.searchToolbar,
    required this.onOpenPendingActions,
    required this.pendingApprovalCount,
    required this.pendingInputCount,
    required this.inputController,
    required this.canSubmitFollowUp,
    required this.submittingPrompt,
    required this.statusText,
    this.elapsedText,
    this.elapsedClock,
    this.elapsedTextAt,
    required this.runtimeConfigControl,
    required this.permissionControl,
    this.fastModeActive = false,
    this.ultraModeActive = false,
    required this.mascotState,
    required this.inputActionLabel,
    required this.onSubmitFollowUp,
    required this.pendingAttachments,
    required this.pendingWorkspaceFileRefs,
    required this.pickingAttachment,
    required this.onRemoveAttachment,
    required this.onRemoveWorkspaceFileRef,
    required this.loading,
    required this.session,
    required this.errorMessage,
    required this.conversationRows,
    this.images = const [],
    this.onRetryImageHistory,
    required this.onToggleStageProcess,
    required this.isTurnFileListExpanded,
    required this.onToggleTurnFileList,
    required this.onOpenTurnFile,
    required this.onReviewAllFiles,
    this.onUndoTurnFiles,
    this.turnFileUndoEnabled = true,
    this.undoneFileTurns = const {},
    required this.onRetry,
    required this.onBack,
    required this.canLoadOlderEvents,
    required this.onTopRefresh,
    required this.positionController,
    this.conversationListKey,
    this.conversationEntryKeys,
    required this.messageListTopPadding,
    required this.loadingOlderEvents,
    this.messageSyncFeedback,
    required this.hasMoreOlderEvents,
    required this.hasLoadedOlderEvents,
    required this.onLoadOlderEvents,
    required this.gatewayConfig,
    required this.namespaceId,
    required this.sessionId,
    required this.planSnapshot,
    required this.subagentSnapshot,
    this.displaySubagentSnapshot,
    this.subagentLiveEvents,
    required this.planPanelCollapsed,
    required this.onTogglePlanCollapsed,
    this.onOpenSession,
    this.canBranchMessage,
    this.onBranchMessage,
    this.onOpenBranchSource,
    this.searchTargetTimestamp,
    this.searchTargetKey,
  });

  final bool showAppBar;
  final VoidCallback? onOpenSessionList;
  final String title;
  final String? workspaceBranch;
  final Widget? titleAccessory;
  final VoidCallback onScrollToTop;
  final bool canInterruptTurn;
  final bool showInterruptProgress;
  final VoidCallback onInterruptTurn;
  final VoidCallback onOpenActions;
  final VoidCallback onOpenAddActions;
  final VoidCallback? onSearchMessages;
  final Widget? searchToolbar;
  final VoidCallback onOpenPendingActions;
  final int pendingApprovalCount;
  final int pendingInputCount;
  final TextEditingController inputController;
  final bool canSubmitFollowUp;
  final bool submittingPrompt;
  final String statusText;
  final String? elapsedText;
  final ValueListenable<DateTime>? elapsedClock;
  final String? Function(DateTime now)? elapsedTextAt;
  final Widget? runtimeConfigControl;
  final Widget? permissionControl;
  final bool fastModeActive;
  final bool ultraModeActive;
  final SessionMascotState mascotState;
  final String inputActionLabel;
  final VoidCallback onSubmitFollowUp;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final List<WorkspaceFileReferenceModel> pendingWorkspaceFileRefs;
  final bool pickingAttachment;
  final ValueChanged<int> onRemoveAttachment;
  final ValueChanged<int>? onRemoveWorkspaceFileRef;
  final bool loading;
  final RemoteSessionModel session;
  final String? errorMessage;
  final List<SessionConversationRenderRow> conversationRows;
  final List<SessionImageItem> images;
  final VoidCallback? onRetryImageHistory;
  final ValueChanged<SessionConversationProcessHeaderRow> onToggleStageProcess;
  final bool Function(String turnId) isTurnFileListExpanded;
  final ValueChanged<String> onToggleTurnFileList;
  final ValueChanged<SessionChangedFileModel> onOpenTurnFile;
  final VoidCallback onReviewAllFiles;
  final ValueChanged<String>? onUndoTurnFiles;
  final bool turnFileUndoEnabled;
  final Set<String> undoneFileTurns;
  final VoidCallback onRetry;
  final VoidCallback onBack;
  final bool canLoadOlderEvents;
  final Future<void> Function() onTopRefresh;
  final SessionConversationPositionController positionController;
  final GlobalKey? conversationListKey;
  final List<Key>? conversationEntryKeys;
  final double messageListTopPadding;
  final bool loadingOlderEvents;
  final ValueListenable<SessionSyncFeedback>? messageSyncFeedback;
  final bool hasMoreOlderEvents;
  final bool hasLoadedOlderEvents;
  final Future<void> Function() onLoadOlderEvents;
  final AuthConfig gatewayConfig;
  final String namespaceId;
  final String sessionId;
  final SessionPlanSnapshotModel? planSnapshot;
  final SessionSubagentSnapshotModel? subagentSnapshot;
  final SessionSubagentSnapshotModel? displaySubagentSnapshot;
  final Stream<GatewayEvent>? subagentLiveEvents;
  final bool planPanelCollapsed;
  final VoidCallback onTogglePlanCollapsed;
  final ValueChanged<String>? onOpenSession;
  final bool Function(ChatMessageModel message, bool completedAnswer)?
  canBranchMessage;
  final ValueChanged<ChatMessageModel>? onBranchMessage;
  final VoidCallback? onOpenBranchSource;
  final String? searchTargetTimestamp;
  final GlobalKey? searchTargetKey;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    // 固定错误提示必须完整避开导航栏；此时由 Scaffold 留白，列表和任务面板不再重复补偿。
    final bodyBehindAppBar = showAppBar && errorMessage == null;
    final topNavigationInset = bodyBehindAppBar
        ? MediaQuery.paddingOf(context).top + _sessionToolbarHeight
        : 0.0;
    final statusBarStyle = AppSystemUi.overlayStyleFor(tokens);
    final displaySnapshot = displaySubagentSnapshot ?? subagentSnapshot;
    final showSubagentPanel =
        displaySnapshot != null && !displaySnapshot.isEmpty;
    late final Widget bodyContent;
    if (loading) {
      bodyContent = SessionLoadingView(
        key: const ValueKey('session-detail-loading'),
        session: session,
      );
    } else if (errorMessage != null && conversationRows.isEmpty) {
      bodyContent = SessionConnectionErrorView(
        key: const ValueKey('session-detail-error'),
        message: errorMessage!,
        onRetry: onRetry,
        onBack: onBack,
      );
    } else {
      bodyContent = Column(
        key: const ValueKey('session-detail-content'),
        children: [
          if (errorMessage != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
              child: CompactSessionErrorBanner(
                message: errorMessage!,
                onRetry: onRetry,
              ),
            ),
          Expanded(
            child: SessionConversationViewport(
              conversationRows: conversationRows,
              subagentSnapshot: subagentSnapshot,
              displaySubagentSnapshot: displaySnapshot,
              subagentLiveEvents: subagentLiveEvents,
              images: images,
              onRetryImageHistory: onRetryImageHistory,
              // 键盘可见性改由 ImageRail 局部订阅，避免软键盘动画每帧重建整个会话页。
              suppressImages: searchToolbar != null,
              canLoadOlderEvents: canLoadOlderEvents,
              loadingOlderEvents: loadingOlderEvents,
              messageSyncFeedback: messageSyncFeedback,
              hasMoreOlderEvents: hasMoreOlderEvents,
              hasLoadedOlderEvents: hasLoadedOlderEvents,
              onLoadOlderEvents: onLoadOlderEvents,
              onTopRefresh: onTopRefresh,
              positionController: positionController,
              elapsedClock: elapsedClock,
              conversationListKey: conversationListKey,
              conversationEntryKeys: conversationEntryKeys,
              messageListTopPadding: messageListTopPadding,
              onToggleStageProcess: onToggleStageProcess,
              isTurnFileListExpanded: isTurnFileListExpanded,
              onToggleTurnFileList: onToggleTurnFileList,
              onOpenTurnFile: onOpenTurnFile,
              onReviewAllFiles: onReviewAllFiles,
              onUndoTurnFiles: onUndoTurnFiles,
              turnFileUndoEnabled: turnFileUndoEnabled,
              undoneFileTurns: undoneFileTurns,
              gatewayConfig: gatewayConfig,
              namespaceId: namespaceId,
              sessionId: sessionId,
              planSnapshot: planSnapshot,
              planPanelCollapsed: planPanelCollapsed,
              onTogglePlanCollapsed: onTogglePlanCollapsed,
              topNavigationInset: topNavigationInset,
              onOpenSession: onOpenSession,
              canBranchMessage: canBranchMessage,
              onBranchMessage: onBranchMessage,
              branchSession: session.isBranch ? session : null,
              onOpenBranchSource: onOpenBranchSource,
              searchTargetTimestamp: searchTargetTimestamp,
              searchTargetKey: searchTargetKey,
            ),
          ),
        ],
      );
    }

    final bottomBarContent = Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (showSubagentPanel)
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 6, 12, 4),
            child: SessionSubagentFloatingPanel(
              snapshot: displaySnapshot,
              onRevealAgent:
                  loading || (errorMessage != null && conversationRows.isEmpty)
                  ? null
                  : (agent) => positionController.revealAgent?.call(agent.id),
              gatewayConfig: gatewayConfig,
              sessionId: sessionId,
              namespaceId: namespaceId,
              liveEvents: subagentLiveEvents,
            ),
          ),
        // 问答已内联在时间线中，此处只为待处理授权保留固定入口条，确保随时可完成授权动作。
        if (pendingApprovalCount > 0)
          PendingActionBar(
            approvalCount: pendingApprovalCount,
            inputRequestCount: 0,
            onTap: onOpenPendingActions,
          ),
        SessionInputBar(
          controller: inputController,
          enabled: canSubmitFollowUp,
          submitting: submittingPrompt,
          canInterrupt: canInterruptTurn,
          interrupting: showInterruptProgress,
          statusText: statusText,
          elapsedText: elapsedText,
          elapsedClock: elapsedClock,
          elapsedTextAt: elapsedTextAt,
          runtimeConfigControl: runtimeConfigControl,
          permissionControl: permissionControl,
          fastModeActive: fastModeActive,
          ultraModeActive: ultraModeActive,
          mascotState: mascotState,
          actionLabel: inputActionLabel,
          onSubmit: onSubmitFollowUp,
          onInterrupt: onInterruptTurn,
          pendingAttachments: pendingAttachments,
          pendingWorkspaceFileRefs: pendingWorkspaceFileRefs,
          pickingAttachment: pickingAttachment,
          onOpenAddMenu: onOpenAddActions,
          onRemoveAttachment: onRemoveAttachment,
          onRemoveWorkspaceFileRef: onRemoveWorkspaceFileRef,
        ),
      ],
    );

    final scaffold = Scaffold(
      backgroundColor: Colors.transparent,
      extendBodyBehindAppBar: bodyBehindAppBar,
      appBar: showAppBar
          ? AppBar(
              key: const ValueKey('session-floating-app-bar'),
              automaticallyImplyLeading: false,
              toolbarHeight: _sessionToolbarHeight,
              centerTitle: false,
              backgroundColor: Colors.transparent,
              surfaceTintColor: Colors.transparent,
              shadowColor: Colors.transparent,
              elevation: 0,
              scrolledUnderElevation: 0,
              systemOverlayStyle: statusBarStyle,
              flexibleSpace: SizedBox.expand(
                // AppBar 会给 flexibleSpace 松散的高度约束，必须显式铺满，
                // 否则无子节点的 DecoratedBox 会收缩成 0 高度而完全不绘制。
                child: DecoratedBox(
                  key: const ValueKey('session-app-bar-fade'),
                  decoration: BoxDecoration(
                    gradient: AppFloatingStyle.edgeFade(tokens).gradient,
                  ),
                ),
              ),
              leadingWidth: 68,
              leading: searchToolbar != null || onOpenSessionList == null
                  ? null
                  : Padding(
                      padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
                      child: AppFloatingSurface(
                        key: const ValueKey('session-floating-menu-surface'),
                        circular: true,
                        child: IconButton(
                          tooltip: context.tr('会话列表'),
                          onPressed: onOpenSessionList,
                          icon: const Icon(Icons.menu_rounded),
                        ),
                      ),
                    ),
              titleSpacing: searchToolbar == null ? 0 : 12,
              title: searchToolbar == null
                  ? Align(
                      // 标题紧邻左侧会话按钮，短标题紧凑收缩，长标题自适应占满中间可用宽度并保留右侧呼吸间距。
                      alignment: Alignment.centerLeft,
                      child: Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: AppFloatingSurface(
                          key: const ValueKey('session-floating-title-surface'),
                          child: Tooltip(
                            message:
                                (workspaceBranch?.trim().isNotEmpty ?? false)
                                ? '$title\n${workspaceBranch!.trim()}'
                                : title,
                            child: Semantics(
                              button: true,
                              label: context.tr('回到顶部'),
                              child: InkWell(
                                key: const ValueKey(
                                  'session-app-bar-scroll-target',
                                ),
                                onTap: onScrollToTop,
                                borderRadius: BorderRadius.circular(999),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 14,
                                  ),
                                  child: Align(
                                    widthFactor: 1,
                                    child: _buildTitleContent(context, tokens),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    )
                  : AppFloatingSurface(
                      key: const ValueKey('session-floating-search-surface'),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(999),
                          child: searchToolbar!,
                        ),
                      ),
                    ),
              actions: searchToolbar != null
                  ? const []
                  : [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(8, 8, 12, 8),
                        child: AppFloatingSurface(
                          key: const ValueKey(
                            'session-floating-actions-surface',
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              ?titleAccessory,
                              if (onSearchMessages != null)
                                _CompactAppBarIconButton(
                                  tooltip: context.tr('搜索当前会话'),
                                  onPressed: onSearchMessages!,
                                  icon: Icons.search_rounded,
                                ),
                              _CompactAppBarIconButton(
                                tooltip: context.tr('更多操作'),
                                onPressed: onOpenActions,
                                icon: Icons.more_vert_rounded,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
            )
          : null,
      // 键盘动画期间仅更新最外层 Padding，底栏子树通过 child 固定传入实现 0 重建。
      bottomNavigationBar: _KeyboardInsetPadding(child: bottomBarContent),
      // 使用纯淡入缓进切换（不做纵向位移，避免正文加载时弹跳错位）。
      body: AppMotionSwitcher(
        duration: Platform.operatingSystem == 'ohos'
            ? Duration.zero
            : AppMotion.standard,
        reverseDuration: Platform.operatingSystem == 'ohos'
            ? Duration.zero
            : AppMotion.fast,
        slide: false,
        expandLayout: true,
        child: bodyContent,
      ),
    );
    return _SessionKeyboardVisibilityProvider(
      child: Stack(
        fit: StackFit.expand,
        children: [
          // 全屏铺底，键盘弹起/收起时不改变背景尺寸、彻底零重绘。
          AppAmbientBackground(mascotState: mascotState),
          scaffold,
        ],
      ),
    );
  }

  Widget _buildTitleContent(BuildContext context, AppThemeTokens tokens) {
    final branch = workspaceBranch?.trim();
    final titleStyle = Theme.of(context).textTheme.titleSmall?.copyWith(
      color: tokens.textPrimary,
      fontWeight: FontWeight.w600,
      height: branch != null && branch.isNotEmpty ? 1.15 : null,
    );
    final titleText = Text(
      title,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: titleStyle,
    );
    if (branch == null || branch.isEmpty) {
      return titleText;
    }
    return Column(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        titleText,
        const SizedBox(height: 1),
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              Icons.account_tree_outlined,
              size: 11,
              color: tokens.textSecondary,
            ),
            const SizedBox(width: 3),
            Flexible(
              child: Text(
                branch,
                key: const ValueKey('session-app-bar-git-branch'),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: tokens.textSecondary,
                  fontSize: 11,
                  height: 1.15,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }
}

/// 仅将键盘底部 inset 转换为外层 Padding，内部子树复用同一个 child 引用不重建。
class _KeyboardInsetPadding extends StatelessWidget {
  const _KeyboardInsetPadding({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.viewInsetsOf(context).bottom;
    return Padding(
      padding: EdgeInsets.only(bottom: bottomInset),
      child: child,
    );
  }
}

/// 在 Scaffold 外部读取原始 viewInsets 并压平为布尔态，避免被 Scaffold.body 清零，
/// 同时仅在键盘显隐真正切换时通知局部订阅者（如图片滚轮），不重建整棵会话树。
class SessionKeyboardVisibilityScope extends InheritedWidget {
  const SessionKeyboardVisibilityScope({
    super.key,
    required this.visible,
    required super.child,
  });

  final bool visible;

  static bool maybeOf(BuildContext context) {
    return context
            .dependOnInheritedWidgetOfExactType<
              SessionKeyboardVisibilityScope
            >()
            ?.visible ??
        false;
  }

  @override
  bool updateShouldNotify(SessionKeyboardVisibilityScope oldWidget) {
    return oldWidget.visible != visible;
  }
}

class _SessionKeyboardVisibilityProvider extends StatelessWidget {
  const _SessionKeyboardVisibilityProvider({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return SessionKeyboardVisibilityScope(
      visible: MediaQuery.viewInsetsOf(context).bottom > 0,
      child: child,
    );
  }
}

class _CompactAppBarIconButton extends StatelessWidget {
  const _CompactAppBarIconButton({
    required this.tooltip,
    required this.onPressed,
    required this.icon,
  });

  final String tooltip;
  final VoidCallback onPressed;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      tooltip: tooltip,
      onPressed: onPressed,
      visualDensity: VisualDensity.standard,
      // 紧凑密度会把约束再缩小 8dp；标准密度才能保留完整 48dp 触控区。
      constraints: const BoxConstraints.tightFor(width: 48, height: 48),
      padding: EdgeInsets.zero,
      icon: Icon(icon),
    );
  }
}
