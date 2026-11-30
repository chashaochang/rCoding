import 'dart:async';
import 'dart:math' as math;

import '../../models/gateway_event.dart';
import '../../models/session_subagent_snapshot.dart';
import '../../services/gateway_api.dart';
import '../../services/session_agent_relationship_projection.dart';
import '../../services/session_subagent_stop_controller.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_toast.dart';
import '../session_agent_relationship_panel.dart';
import '../session_subagent_detail_sheet.dart';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../theme/app_motion.dart';
import '../../models/auth_config.dart';
import '../../models/chat_message.dart';
import '../../models/remote_session.dart';
import '../../models/session_change.dart';
import '../../models/session_conversation_render_row.dart';
import '../../models/session_plan_snapshot.dart';
import '../../services/session_conversation_position_controller.dart';
import '../../services/session_sync_scheduler.dart';
import '../../services/session_image_catalog.dart';
import '../../services/session_process_summary.dart';
import 'session_image_rail.dart';
import '../session_plan_floating_panel.dart';
import 'older_events_load_header.dart';
import '../../models/session_conversation_entry_key.dart';
import 'session_conversation_scroll_view.dart';
import 'session_thinking_process.dart';
import 'session_branch_origin.dart';
import 'session_detail_scaffold.dart';
import 'session_turn_file_list.dart';
import 'session_message_load_feedback.dart';

class SessionConversationViewport extends StatefulWidget {
  const SessionConversationViewport({
    super.key,
    required this.conversationRows,
    required this.canLoadOlderEvents,
    required this.loadingOlderEvents,
    this.messageSyncFeedback,
    required this.hasMoreOlderEvents,
    required this.hasLoadedOlderEvents,
    required this.onLoadOlderEvents,
    required this.onTopRefresh,
    required this.positionController,
    this.conversationListKey,
    this.conversationEntryKeys,
    required this.messageListTopPadding,
    required this.onToggleStageProcess,
    required this.isTurnFileListExpanded,
    required this.onToggleTurnFileList,
    required this.onOpenTurnFile,
    required this.onReviewAllFiles,
    this.onUndoTurnFiles,
    this.turnFileUndoEnabled = true,
    this.undoneFileTurns = const {},
    required this.gatewayConfig,
    required this.namespaceId,
    required this.sessionId,
    required this.planSnapshot,
    required this.planPanelCollapsed,
    required this.onTogglePlanCollapsed,
    this.topNavigationInset = 0,
    this.searchTargetTimestamp,
    this.searchTargetKey,
    this.onOpenSession,
    this.canBranchMessage,
    this.onBranchMessage,
    this.branchSession,
    this.onOpenBranchSource,
    this.elapsedClock,
    this.images = const [],
    this.onRetryImageHistory,
    this.suppressImages = false,
    this.subagentSnapshot,
    this.displaySubagentSnapshot,
    this.subagentLiveEvents,
    this.subagentStopController,
    this.gatewayApi = const GatewayApi(),
  });

  final SessionSubagentSnapshotModel? subagentSnapshot;
  final SessionSubagentSnapshotModel? displaySubagentSnapshot;
  final Stream<GatewayEvent>? subagentLiveEvents;
  final SessionSubagentStopController? subagentStopController;
  final GatewayApi gatewayApi;
  final List<SessionConversationRenderRow> conversationRows;
  final List<SessionImageItem> images;
  final VoidCallback? onRetryImageHistory;
  final bool suppressImages;
  final bool canLoadOlderEvents;
  final bool loadingOlderEvents;
  final ValueListenable<SessionSyncFeedback>? messageSyncFeedback;
  final bool hasMoreOlderEvents;
  final bool hasLoadedOlderEvents;
  final Future<void> Function() onLoadOlderEvents;
  final Future<void> Function() onTopRefresh;
  final SessionConversationPositionController positionController;
  final GlobalKey? conversationListKey;
  final List<Key>? conversationEntryKeys;
  final double messageListTopPadding;
  final ValueChanged<SessionConversationProcessHeaderRow> onToggleStageProcess;
  final bool Function(String turnId) isTurnFileListExpanded;
  final ValueChanged<String> onToggleTurnFileList;
  final ValueChanged<SessionChangedFileModel> onOpenTurnFile;
  final VoidCallback onReviewAllFiles;
  final ValueChanged<String>? onUndoTurnFiles;
  final bool turnFileUndoEnabled;
  final Set<String> undoneFileTurns;
  final AuthConfig gatewayConfig;
  final String namespaceId;
  final String sessionId;
  final SessionPlanSnapshotModel? planSnapshot;
  final bool planPanelCollapsed;
  final VoidCallback onTogglePlanCollapsed;
  final double topNavigationInset;
  final String? searchTargetTimestamp;
  final GlobalKey? searchTargetKey;
  final ValueChanged<String>? onOpenSession;
  final bool Function(ChatMessageModel message, bool completedAnswer)?
  canBranchMessage;
  final ValueChanged<ChatMessageModel>? onBranchMessage;
  final RemoteSessionModel? branchSession;
  final VoidCallback? onOpenBranchSource;
  final ValueListenable<DateTime>? elapsedClock;

  @override
  State<SessionConversationViewport> createState() =>
      _SessionConversationViewportState();
}

class _SessionConversationViewportState
    extends State<SessionConversationViewport>
    with WidgetsBindingObserver {
  late final SessionSubagentStopController _subagentStop;
  final _collapsedAgentPanels = <String>{};
  final _expandedCompletedAgents = <String>{};
  List<SessionAgentRelationshipEntry> _agentEntries = const [];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _subagentStop =
        widget.subagentStopController ??
        SessionSubagentStopController(
          load: (id) => widget.gatewayApi.fetchSubagentStopTargets(
            widget.gatewayConfig,
            id,
          ),
          send: (id, ids) =>
              widget.gatewayApi.stopSubagents(widget.gatewayConfig, id, ids),
        );
    widget.positionController.revealAgentRelationships = _revealAgents;
    widget.positionController.revealAgent = _revealAgent;
    _syncAgents();
  }

  @override
  void didUpdateWidget(SessionConversationViewport oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.positionController != widget.positionController) {
      oldWidget.positionController.revealAgentRelationships = null;
      oldWidget.positionController.revealAgent = null;
      widget.positionController.revealAgentRelationships = _revealAgents;
      widget.positionController.revealAgent = _revealAgent;
    }
    if (oldWidget.sessionId != widget.sessionId) {
      _collapsedAgentPanels.clear();
      _expandedCompletedAgents.clear();
    }
    _syncAgents();
  }

  void _syncAgents() {
    _subagentStop.sync(
      widget.sessionId,
      widget.subagentSnapshot?.agents ?? const [],
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _updateAgentVisibility();
  }

  void _updateAgentVisibility() {
    final state = WidgetsBinding.instance.lifecycleState;
    _subagentStop.setVisible(
      TickerMode.valuesOf(context).enabled &&
          (state == null || state == AppLifecycleState.resumed),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _updateAgentVisibility();
  }

  void _revealAgents() {
    final panels = _agentEntries
        .where((entry) => entry.sourceIndex == null)
        .toList();
    if (panels.isEmpty) return;
    final entry =
        panels
            .where(
              (entry) =>
                  entry.agents.any((a) => !a.isTerminal && !a.isInterrupted),
            )
            .lastOrNull ??
        panels.last;
    _revealAgentPanel(entry);
  }

  GlobalKey? _targetAgentKey;
  String? _targetAgentId;

  void _revealAgent(String id) {
    final entry = _agentEntries
        .where(
          (entry) =>
              entry.sourceIndex == null &&
              entry.agents.any((agent) => agent.id == id),
        )
        .firstOrNull;
    if (entry != null) {
      _revealAgentPanel(entry, id);
      return;
    }
    // 未加载发起行的任务仍可查详情，但不能伪造卡片挂在最新流水末尾。
    final agent = (widget.displaySubagentSnapshot ?? widget.subagentSnapshot)
        ?.agents
        .where((agent) => agent.id == id)
        .firstOrNull;
    if (agent != null) _openAgentDetail(agent);
  }

  void _revealAgentPanel(SessionAgentRelationshipEntry entry, [String? id]) {
    final target = id != null && entry.agents.length > 1 ? GlobalKey() : null;
    setState(() {
      _targetAgentKey = target;
      _targetAgentId = id;
      _collapsedAgentPanels.remove(entry.id);
      _expandedCompletedAgents.add(entry.id);
    });
    final session = widget.sessionId;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || widget.sessionId != session || _targetAgentKey != target) {
        return;
      }
      final key = _entryKeyRegistry[entry.id];
      if (key == null) return;
      widget.positionController.revealEntry(key, childKey: target);
    });
  }

  Future<void> _stopAgents(List<String> ids) async {
    final session = widget.sessionId;
    final message = await _subagentStop.stop(ids, (count) async {
      return await showDialog<bool>(
            context: context,
            builder: (context) => AlertDialog(
              title: Text(
                context.tr(count == 1 ? '停止此 Agent？' : '停止全部子 Agent？'),
              ),
              content: Text(context.tr('只停止所选子 Agent，主会话将继续运行。')),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context, false),
                  child: Text(context.tr('取消')),
                ),
                TextButton(
                  style: TextButton.styleFrom(
                    foregroundColor: Theme.of(context).colorScheme.error,
                  ),
                  onPressed: () => Navigator.pop(context, true),
                  child: Text(context.tr('停止')),
                ),
              ],
            ),
          ) ??
          false;
    });
    if (mounted && widget.sessionId == session && message != null) {
      AppToast.show(context, context.tr(message));
    }
  }

  Widget _buildAgentPanel(SessionAgentRelationshipEntry entry) =>
      ListenableBuilder(
        listenable: _subagentStop,
        builder: (context, _) => SessionAgentRelationshipPanel(
          agents: entry.agents,
          targetAgentId: _targetAgentId,
          targetKey: _targetAgentKey,
          isLegacyTurnGroup: entry.isLegacyTurnGroup,
          expanded: !_collapsedAgentPanels.contains(entry.id),
          showCompleted: _expandedCompletedAgents.contains(entry.id),
          onToggle: () => setState(() {
            if (!_collapsedAgentPanels.remove(entry.id)) {
              _collapsedAgentPanels.add(entry.id);
            }
          }),
          onToggleCompleted: () => setState(() {
            if (!_expandedCompletedAgents.remove(entry.id)) {
              _expandedCompletedAgents.add(entry.id);
            }
          }),
          stopStatus: _subagentStop.status,
          onStop: (ids) => unawaited(_stopAgents(ids)),
          onOpen: _openAgentDetail,
        ),
      );

  void _openAgentDetail(SessionSubagentModel agent) {
    showAppModalBottomSheet<void>(
      context: context,
      useRootNavigator: true,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => SessionSubagentDetailSheet(
        config: widget.gatewayConfig,
        sessionId: widget.sessionId,
        namespaceId: widget.namespaceId,
        agent: agent,
        liveEvents: widget.subagentLiveEvents,
        gatewayApi: widget.gatewayApi,
        stopStatus: _subagentStop.status,
        onStop: (ids) => unawaited(_stopAgents(ids)),
        stopListenable: _subagentStop,
      ),
    );
  }

  bool _viewportSizeCallbackScheduled = false;
  final _imageRailCollapseRequests = ValueNotifier(0);
  bool _readingScrollActive = false;
  final _planPanelKey = GlobalKey();
  double? _planPanelHeight;
  bool _planMeasurementScheduled = false;

  void _measurePlanPanel() {
    if (_planMeasurementScheduled || !_showPlanPanel || widget.images.isEmpty) {
      return;
    }
    _planMeasurementScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _planMeasurementScheduled = false;
      if (!mounted) return;
      final box = _planPanelKey.currentContext?.findRenderObject();
      if (box is RenderBox &&
          box.hasSize &&
          box.size.height != _planPanelHeight) {
        // 大字号、长任务会撑高面板；只调整浮图空间，流水原有间距保持不变。
        setState(() => _planPanelHeight = box.size.height);
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    widget.positionController.revealAgentRelationships = null;
    widget.positionController.revealAgent = null;
    if (widget.subagentStopController == null) _subagentStop.dispose();
    _imageRailCollapseRequests.dispose();
    super.dispose();
  }

  final _entryKeyRegistry = <String, GlobalKey>{};

  bool get _showPlanPanel {
    final plan = widget.planSnapshot;
    return plan != null && !plan.isEmpty && !plan.isCompleted;
  }

  bool _handleScrollNotification(ScrollNotification notification) {
    if (notification.depth == 0) {
      // 只有用户阅读正文才缩边；程序跟随输出滚动不能闪隐藏或重置闲置计时。
      if ((notification is ScrollStartNotification &&
              notification.dragDetails != null) ||
          (notification is ScrollUpdateNotification &&
              notification.dragDetails != null)) {
        if (!_readingScrollActive) {
          _readingScrollActive = true;
          // 递增请求不会被同一帧的滚动结束覆盖，快速滑动也能可靠缩边。
          _imageRailCollapseRequests.value++;
        }
      }
      if (notification is ScrollEndNotification) {
        _readingScrollActive = false;
      }
    }
    return widget.positionController.handleScrollNotification(
      notification,
      loadingOlder: widget.loadingOlderEvents,
    );
  }

  bool _handleViewportSizeChanged(SizeChangedLayoutNotification notification) {
    if (_viewportSizeCallbackScheduled) {
      return false;
    }
    _viewportSizeCallbackScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _viewportSizeCallbackScheduled = false;
      if (!mounted) {
        return;
      }
      widget.positionController.handleViewportSizeChanged(
        loadingOlder: widget.loadingOlderEvents,
      );
    });
    return false;
  }

  Widget _buildImageRail(BoxConstraints constraints, double messageTop) {
    final top = math.max(
      messageTop,
      _showPlanPanel
          ? widget.topNavigationInset + (_planPanelHeight ?? 0) + 18
          : 0.0,
    );
    final height = math.min(
      300.0,
      math.max(0.0, constraints.maxHeight - top - 76),
    );
    final center = (constraints.maxHeight / 2).clamp(
      top + height / 2,
      math.max(top + height / 2, constraints.maxHeight - 76 - height / 2),
    );
    return Positioned(
      right: 0,
      top: center - height / 2,
      // 仅在局部 Builder 订阅键盘显隐状态，键盘动画期间不再触发整张消息列表重建。
      child: Builder(
        builder: (context) => SessionImageRail(
          key: ValueKey('${widget.namespaceId}:${widget.sessionId}'),
          images: widget.images,
          gatewayConfig: widget.gatewayConfig,
          namespaceId: widget.namespaceId,
          sessionId: widget.sessionId,
          collapseRequests: _imageRailCollapseRequests,
          onRetryHistory: widget.onRetryImageHistory,
          suppressed:
              widget.suppressImages ||
              (_showPlanPanel && _planPanelHeight == null) ||
              (_showPlanPanel && !widget.planPanelCollapsed) ||
              SessionKeyboardVisibilityScope.maybeOf(context) ||
              MediaQuery.viewInsetsOf(context).bottom > 0,
          maxHeight: height,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    _measurePlanPanel();
    final branch = widget.branchSession;
    final branchTurnId = branch?.forkedFromTurnId;
    final branchRowIndex = branchTurnId == null
        ? -1
        : widget.conversationRows.lastIndexWhere(
            (row) =>
                row.id.startsWith('turn:$branchTurnId:') ||
                (row is SessionConversationMessageRow &&
                    row.message.turnId == branchTurnId),
          );
    // 导航栏悬浮在正文上方，历史入口也需保留安全区和工具栏留白，避免点击被截获。
    final effectiveMessageListTopPadding =
        widget.messageListTopPadding + widget.topNavigationInset;
    _agentEntries = projectAgentRelationships(
      widget.conversationRows,
      (widget.displaySubagentSnapshot ?? widget.subagentSnapshot)?.agents ??
          const [],
    ).entries;
    final rowIds = [for (final entry in _agentEntries) entry.id];
    final rowIdSet = rowIds.toSet();
    _collapsedAgentPanels.removeWhere((id) => !rowIdSet.contains(id));
    _expandedCompletedAgents.removeWhere((id) => !rowIdSet.contains(id));
    _entryKeyRegistry.removeWhere((id, _) => !rowIdSet.contains(id));
    final entryKeys = <GlobalKey>[
      for (var index = 0; index < rowIds.length; index++)
        if (_agentEntries[index].sourceIndex case final sourceIndex?)
          if (widget.conversationEntryKeys?[sourceIndex]
              case final GlobalKey key)
            key
          else
            _entryKeyRegistry.putIfAbsent(
              rowIds[index],
              () =>
                  HistoryConversationEntryKey(widget.sessionId, rowIds[index]),
            )
        else
          _entryKeyRegistry.putIfAbsent(
            rowIds[index],
            () => HistoryConversationEntryKey(widget.sessionId, rowIds[index]),
          ),
    ];
    final Widget conversationContent;
    if (_agentEntries.isEmpty && !widget.canLoadOlderEvents) {
      conversationContent = const SizedBox.expand(
        key: ValueKey('session-conversation-empty'),
      );
    } else {
      conversationContent = NotificationListener<ScrollNotification>(
        key: const ValueKey('session-conversation-list'),
        onNotification: _handleScrollNotification,
        child: RefreshIndicator.noSpinner(
          onRefresh: widget.onTopRefresh,
          child: NotificationListener<ScrollMetricsNotification>(
            onNotification: (notification) {
              widget.positionController.handleMetricsNotification(notification);
              return false;
            },
            child: SessionConversationScrollView(
              scrollViewKey: widget.conversationListKey,
              positionController: widget.positionController,
              entryKeys: entryKeys,
              topPadding: effectiveMessageListTopPadding,
              header: OlderEventsLoadHeader(
                loading: widget.loadingOlderEvents,
                hasMore: widget.hasMoreOlderEvents,
                hasLoaded: widget.hasLoadedOlderEvents,
                onLoadOlderEvents: widget.onLoadOlderEvents,
              ),
              itemBuilder: (context, index) {
                final entry = _agentEntries[index];
                final sourceIndex = entry.sourceIndex;
                if (sourceIndex == null) {
                  return KeyedSubtree(
                    key: entryKeys[index],
                    child: _buildAgentPanel(entry),
                  );
                }
                final row = widget.conversationRows[sourceIndex];
                final rowView = switch (row) {
                  SessionConversationMessageRow(
                    :final message,
                    :final completedAnswer,
                    :final turnSpeed,
                  ) =>
                    SessionConversationMessageView(
                      key: ValueKey('conversation-message-${message.id}'),
                      message: message,
                      turnSpeed: turnSpeed,
                      gatewayConfig: widget.gatewayConfig,
                      namespaceId: widget.namespaceId,
                      sessionId: widget.sessionId,
                      onOpenSession: widget.onOpenSession,
                      onBranch:
                          widget.canBranchMessage?.call(
                                message,
                                completedAnswer,
                              ) ==
                              true
                          ? () => widget.onBranchMessage?.call(message)
                          : null,
                    ),
                  SessionConversationProcessHeaderRow() =>
                    SessionThinkingProcessHeader(
                      key: ValueKey('thinking-header-${row.stage.id}'),
                      expanded: row.expanded,
                      elapsed: row.stage.elapsed,
                      status: row.status,
                      summary: SessionProcessSummary.fromMessages(
                        row.stage.processMessages,
                      ),
                      onToggle: () => widget.onToggleStageProcess(row),
                      elapsedAt: row.stage.runningSince == null
                          ? null
                          : row.stage.elapsedAt,
                      clock: widget.elapsedClock,
                    ),
                  SessionConversationProcessMessageRow() =>
                    SessionThinkingProcessMessageView(
                      key: ValueKey('thinking-row-${row.id}'),
                      message: row.message,
                      isFirst: row.isFirst,
                      isLast: row.isLast,
                      gatewayConfig: widget.gatewayConfig,
                      namespaceId: widget.namespaceId,
                      sessionId: widget.sessionId,
                      onOpenSession: widget.onOpenSession,
                    ),
                  SessionConversationTurnFilesRow() => SessionTurnFileList(
                    key: ValueKey('turn-files-${row.turnId}'),
                    turnId: row.turnId,
                    totalCount: row.totalCount,
                    summary: row.summary,
                    expanded: widget.isTurnFileListExpanded(row.turnId),
                    onToggle: () => widget.onToggleTurnFileList(row.turnId),
                    onOpenFile: widget.onOpenTurnFile,
                    onReviewAll: widget.onReviewAllFiles,
                    onUndo: widget.onUndoTurnFiles == null
                        ? null
                        : () => widget.onUndoTurnFiles!(row.turnId),
                    undoEnabled: widget.turnFileUndoEnabled,
                    undone: widget.undoneFileTurns.contains(row.turnId),
                  ),
                };
                final completedRowView =
                    branch != null && sourceIndex == branchRowIndex
                    ? Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          rowView,
                          SessionBranchOrigin(
                            session: branch,
                            onOpenSource: widget.onOpenBranchSource,
                          ),
                        ],
                      )
                    : rowView;
                final Widget decoratedRowView;
                if (!_rowContainsTimestamp(row, widget.searchTargetTimestamp)) {
                  decoratedRowView = completedRowView;
                } else {
                  final colorScheme = Theme.of(context).colorScheme;
                  decoratedRowView = AnimatedContainer(
                    key: widget.searchTargetKey,
                    duration: AppMotion.resolve(context, AppMotion.standard),
                    curve: AppMotion.stateCurve,
                    decoration: BoxDecoration(
                      color: colorScheme.primaryContainer.withValues(
                        alpha: 0.22,
                      ),
                      border: Border.all(
                        color: colorScheme.primary.withValues(alpha: 0.35),
                      ),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: completedRowView,
                  );
                }
                return KeyedSubtree(
                  key: entryKeys[index],
                  child: decoratedRowView,
                );
              },
            ),
          ),
        ),
      );
    }

    return NotificationListener<SizeChangedLayoutNotification>(
      onNotification: _handleViewportSizeChanged,
      child: SizeChangedLayoutNotifier(
        child: Stack(
          children: [
            Positioned.fill(
              // 隔离消息列表绘制层，键盘和浮件变化时减少整页重绘开销。
              child: RepaintBoundary(child: conversationContent),
            ),
            if (_showPlanPanel)
              Positioned(
                // 正文可以延伸到透明导航栏下方，但任务清单必须留在导航栏之后。
                top: widget.topNavigationInset + 10,
                left: 0,
                right: 0,
                child: Align(
                  alignment: Alignment.topCenter,
                  child: NotificationListener<SizeChangedLayoutNotification>(
                    onNotification: (_) {
                      _measurePlanPanel();
                      // 面板换行只影响浮图避让，不触发流水的视口同步。
                      return true;
                    },
                    child: SizeChangedLayoutNotifier(
                      child: SessionPlanFloatingPanel(
                        key: _planPanelKey,
                        snapshot: widget.planSnapshot!,
                        collapsed: widget.planPanelCollapsed,
                        onToggleCollapsed: widget.onTogglePlanCollapsed,
                      ),
                    ),
                  ),
                ),
              ),
            Positioned(
              top: effectiveMessageListTopPadding + 2,
              left: 20,
              right: 20,
              child: Align(
                alignment: Alignment.topCenter,
                child: SessionMessageLoadFeedback(
                  loadingOlder: widget.loadingOlderEvents,
                  syncFeedback: widget.messageSyncFeedback,
                ),
              ),
            ),
            if (widget.images.isNotEmpty || widget.onRetryImageHistory != null)
              Positioned.fill(
                // 仅图片滚轮依赖容器高度，将 LayoutBuilder 下沉，避免键盘变化重建正文。
                child: LayoutBuilder(
                  builder: (context, constraints) => Stack(
                    children: [
                      _buildImageRail(
                        constraints,
                        effectiveMessageListTopPadding,
                      ),
                    ],
                  ),
                ),
              ),
            // 仅右下角“回到最新”按钮订阅滚动控制器，避免每次滚动/尺寸回调重建整张视口。
            Positioned(
              right: 20,
              bottom: 16,
              child: ListenableBuilder(
                listenable: widget.positionController,
                builder: (context, child) {
                  final show = widget.positionController.showScrollToLatest;
                  return AnimatedSlide(
                    offset: show ? Offset.zero : const Offset(0, 1.4),
                    duration: AppMotion.resolve(context, AppMotion.standard),
                    curve: AppMotion.enterCurve,
                    child: AnimatedOpacity(
                      opacity: show ? 1 : 0,
                      duration: AppMotion.resolve(context, AppMotion.standard),
                      child: child,
                    ),
                  );
                },
                child: FilledButton.icon(
                  onPressed: widget.positionController.scrollToLatest,
                  icon: const Icon(Icons.south_rounded, size: 18),
                  label: Text(context.trCompact('回到最新')),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

bool _rowContainsTimestamp(
  SessionConversationRenderRow row,
  String? targetTimestamp,
) {
  if (targetTimestamp == null || targetTimestamp.isEmpty) {
    return false;
  }
  return switch (row) {
    SessionConversationMessageRow(:final message) ||
    SessionConversationProcessMessageRow(
      :final message,
    ) => message.timestamp == targetTimestamp,
    SessionConversationProcessHeaderRow() ||
    SessionConversationTurnFilesRow() => false,
  };
}
