import 'dart:async';
import 'dart:convert';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:crypto/crypto.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../l10n/app_text.dart';
import '../models/approval_request.dart';
import '../models/auth_config.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import '../models/generated_chat_image.dart';
import '../models/input_request.dart';
import '../services/input_request_interaction_controller.dart';
import '../widgets/session_detail/input_request_card.dart';
import '../widgets/session_detail/session_turn_undo_dialog.dart';
import '../models/provider_capabilities.dart';
import '../models/remote_session.dart';
import '../models/runtime_model_catalog.dart';
import '../models/schedule_draft.dart';
import '../models/session_attachment.dart';
import '../models/session_change.dart';
import '../models/session_conversation_render_row.dart';
import '../models/session_conversation_turn.dart';
import '../models/session_plan_snapshot.dart';
import '../models/session_subagent_snapshot.dart';
import '../services/session_subagent_display_projection.dart';
import '../models/session_token_usage.dart';
import '../models/workspace_file_reference.dart';
import '../services/agent_provider_repository.dart';
import '../services/agent_provider_binding_issue.dart';
import '../services/foreground_approval_alert_service.dart';
import '../services/gateway_api.dart';
import '../services/gateway_api_exception.dart';
import '../services/gateway_socket.dart';
import '../services/generated_image_cache_service.dart';
import '../services/session_image_gallery_controller.dart';
import '../services/remote_session_snapshot_reconciler.dart';
import '../services/session_conversation_position_controller.dart';
import '../services/session_detail_cache_service.dart';
import '../services/session_detail_event_classifier.dart';
import '../services/session_detail_settings_service.dart';
import '../services/session_detail_state_coordinator.dart';
import '../services/session_detail_state_reducer.dart';
import '../services/session_drawer_branch_controller.dart';
import '../services/session_recent_pages.dart';
import '../services/session_event_message_mapper.dart';
import '../models/session_message_search_hit.dart';
import '../services/session_history_page_state.dart';
import '../services/session_live_event_batcher.dart';
import '../services/session_live_sync_policy.dart';
import '../services/session_message_search_service.dart';
import '../services/session_optimistic_input.dart';
import '../services/session_submission_recovery.dart';
import '../services/session_sync_scheduler.dart';
import '../services/session_terminal_snapshot.dart';
import '../services/session_conversation_projection.dart';
import '../services/session_conversation_older_batch_probe.dart';
import '../services/session_conversation_render_projection.dart';
import '../services/session_conversation_store.dart';
import '../services/session_conversation_event_policy.dart';
import '../services/sound_cue_service.dart';
import '../services/widget_refresh_service.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/model_display.dart';
import '../utils/single_flight_gate.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/approval_bottom_sheet.dart';
import '../widgets/permission_denied_notice.dart';
import 'agent_provider_list_screen.dart';
import '../widgets/app_toast.dart';
import '../widgets/input_request_bottom_sheet.dart';
import '../widgets/running_mascot_indicator.dart';
import '../widgets/session_detail/session_action_sheet.dart';
import '../widgets/session_detail/session_branch_dialog.dart';
import '../widgets/session_detail/session_add_sheet.dart';
import '../models/session_conversation_entry_key.dart';
import '../widgets/session_detail/session_inline_message_search.dart';
import '../widgets/session_detail/session_memory_mode_sheet.dart';
import '../widgets/session_detail/session_detail_scaffold.dart';
import '../widgets/session_detail/session_overview_sheet.dart';
import '../widgets/session_event_inspector_sheet.dart';
import '../widgets/session_permission_selector.dart';
import '../widgets/session_runtime_config_sheet.dart';
import '../widgets/session_runtime_quick_selector.dart';
import '../widgets/workspace_file_reference_sheet.dart';
import 'session_file_diff_screen.dart';
import 'workspace_file_browser_screen.dart';
import '../models/agent_timeline_item.dart';
import '../services/agent_timeline_window.dart';
import '../utils/json_value_equality.dart';

class SessionDetailScreen extends StatefulWidget {
  const SessionDetailScreen({
    super.key,
    required this.namespaceId,
    required this.config,
    required this.initialSession,
    this.showAppBar = true,
    this.onOpenSessionList,
    this.onSessionInteraction,
    this.onSessionChanged,
    this.onOpenSessionId,
    this.titleAccessory,
    this.gatewayApi,
    this.gatewaySocket,
    this.agentProviderRepository,
    this.conversationStore,
  });

  final String namespaceId;
  final AuthConfig config;
  final RemoteSessionModel initialSession;
  final bool showAppBar;
  final VoidCallback? onOpenSessionList;
  final VoidCallback? onSessionInteraction;
  final ValueChanged<RemoteSessionModel>? onSessionChanged;
  final ValueChanged<String>? onOpenSessionId;
  final Widget? titleAccessory;
  final GatewayApi? gatewayApi;
  final GatewaySocket? gatewaySocket;
  final AgentProviderRepository? agentProviderRepository;
  final SessionConversationStore? conversationStore;

  @override
  State<SessionDetailScreen> createState() => _SessionDetailScreenState();
}

class _SessionDetailScreenState extends State<SessionDetailScreen>
    with WidgetsBindingObserver {
  static const int _olderSessionEventPageLimit = 400;
  static const int _maxOlderHistoryBatchPages = 5;
  static const int _maxOlderHistoryBatchRawEvents = 2000;
  static const Duration _minimumOlderHistoryLoadingDuration = Duration(
    milliseconds: 520,
  );
  static const Duration _terminalEventReconcileDelay = Duration(
    milliseconds: 600,
  );

  final ForegroundApprovalAlertService _foregroundApprovalAlertService =
      ForegroundApprovalAlertService.instance;
  late final GatewayApi _gatewayApi;
  final Set<String> _undoneFileTurns = {};
  bool _turnUndoDialogOpen = false;
  late final GatewaySocket _gatewaySocket;
  late final bool _ownsGatewaySocket;
  late final AgentProviderRepository _agentProviderRepository;
  final GeneratedImageCacheService _generatedImageCache =
      GeneratedImageCacheService.instance;
  final SessionDetailCacheService _detailCache =
      SessionDetailCacheService.instance;
  final SessionMessageSearchService _messageSearchService =
      const SessionMessageSearchService();
  final SessionDetailSettingsService _sessionDetailSettingsService =
      SessionDetailSettingsService.instance;
  final SessionEventMessageMapper _messageMapper =
      const SessionEventMessageMapper();
  final SessionConversationProjection _conversationProjection =
      SessionConversationProjection();
  final SessionConversationRenderProjection _conversationRenderProjection =
      const SessionConversationRenderProjection();
  late final SessionImageGalleryController _imageGallery;
  late final SessionConversationStore _conversationStore;
  final SessionConversationPositionController _positionController =
      SessionConversationPositionController();
  final SoundCueService _soundCueService = SoundCueService.instance;
  final WidgetRefreshService _widgetRefreshService =
      WidgetRefreshService.instance;
  late final SessionLiveEventBatcher _liveEventBatcher;
  final GlobalKey _conversationListKey = GlobalKey(
    debugLabel: 'session-conversation-list-view',
  );
  final TextEditingController _followUpController = TextEditingController();
  final SingleFlightGate _followUpSubmissionGate = SingleFlightGate();
  final SessionSyncScheduler _sessionSyncScheduler = SessionSyncScheduler();
  final SessionDetailStateCoordinator _stateCoordinator =
      SessionDetailStateCoordinator();
  final StreamController<GatewayEvent> _subagentEventController =
      StreamController<GatewayEvent>.broadcast();
  StreamSubscription<GatewayEvent>? _eventSubscription;
  StreamSubscription<bool>? _socketStateSubscription;
  Timer? _liveRefreshTimer;
  Timer? _terminalEventReconcileTimer;
  Timer? _turnElapsedTimer;
  Timer? _detailCacheSaveTimer;
  Timer? _searchHighlightTimer;
  late RemoteSessionModel _session;
  List<ApprovalRequestModel> _approvals = const [];
  List<InputRequestModel> _inputRequests = const [];
  final _inputRequestController = InputRequestInteractionController();
  bool _inputSheetOpen = false;
  List<ScheduleDraftModel> _pendingScheduleDrafts = const [];
  SessionTokenUsageModel? _tokenUsage;
  SessionPlanSnapshotModel? _planSnapshot;
  SessionSubagentSnapshotModel? _subagentSnapshot;
  final _subagentDisplayProjection = SessionSubagentDisplayProjection();

  SessionSubagentSnapshotModel? _displaySubagents() =>
      _subagentDisplayProjection.project(
        revision: _conversationState.revision,
        events: _events,
        provider: _session.provider,
        sessionId: _session.id,
        latest: _subagentSnapshot,
      );

  bool _loading = true;
  Future<RuntimeModelCatalogModel>? _modelCatalog;
  DateTime? _modelCatalogStarted;
  bool _submittingDecision = false;
  bool _submittingPrompt = false;
  bool _pickingAttachment = false;
  bool _interruptingTurn = false;
  String? _interruptRequestedTurnId;
  bool _forkingSession = false;
  bool _branchingSession = false;
  late final _branchController = SessionDrawerBranchController(
    api: _gatewayApi,
  );
  bool _catalogHandoff = false;
  bool _updatingRuntimeConfig = false;
  bool _updatingMemoryMode = false;
  bool _refreshingLiveState = false;
  bool _reconcilingSubmissionSession = false;
  String? _completeFinalEventTurnId;
  String? _terminalEventReconcileTurnId;
  Future<void>? _activeSessionSyncFuture;
  int _liveRefreshGeneration = 0;
  int _httpFallbackAttempt = 0;
  late AppLifecycleState _appLifecycleState;
  bool _pendingActionNotificationCleared = false;
  BuildContext? _pendingSheetContext;
  final ValueNotifier<int> _pendingSheetRevision = ValueNotifier<int>(0);
  String? _pendingSheetError;
  bool _showRawEvents = false;
  String? _confirmedHttpEventCursor;
  bool _planPanelCollapsed = true;
  Future<void>? _messageListTopLoadInFlight;
  bool _restoredFromCache = false;
  bool _socketConnected = false;
  bool _messageSearchActive = false;
  final Map<String, HistoryConversationEntryKey> _conversationRowKeyRegistry =
      {};
  Map<String, HistoryConversationEntryKey> _conversationMessageKeys = const {};
  String? _errorMessage;
  String? _pendingPromptMessageId;
  String? _pendingPromptText;
  String? _pendingWorkingMessageId;
  DateTime? _pendingSubmissionEventWatermark;
  List<PendingSessionAttachmentModel> _pendingAttachments = const [];
  List<WorkspaceFileReferenceModel> _pendingWorkspaceFileRefs = const [];
  // 运行计时只推进这个时钟；思考标题和输入栏耗时各自监听，整页不随秒重建。
  final ValueNotifier<DateTime> _turnElapsedClock = ValueNotifier(
    DateTime.now(),
  );
  final Map<String, bool> _stageProcessExpanded = {};
  final Set<String> _expandedTurnFileLists = <String>{};
  final GlobalKey _searchTargetKey = GlobalKey();
  String? _searchTargetTimestamp;
  _SessionProviderBindingState _providerBindingState =
      _SessionProviderBindingState.legacy;
  AgentProviderBindingIssue _providerBindingIssue =
      AgentProviderBindingIssue.unknown;
  String? _checkedProviderConfigId;
  String? _checkedSessionProvider;
  int _providerBindingGeneration = 0;
  ProviderCapabilitiesModel _providerCapabilities =
      ProviderCapabilitiesModel.fallback(sessionProvider: 'codex');
  String? _workspaceBranch;
  bool _refreshingWorkspaceBranch = false;
  int _workspaceBranchGeneration = 0;
  DateTime? _lastWorkspaceBranchFetchedAt;

  SessionConversationStoreState get _conversationState =>
      _conversationStore.state;
  List<GatewayEvent> get _events => _conversationState.projectionEvents;
  List<ChatMessageModel> get _conversationMessages =>
      _conversationState.messages;
  AgentTimelinePage get _conversationTimeline => _conversationState.timeline;
  bool get _loadingOlderEvents => _conversationState.loadingOlder;
  bool get _hasMoreOlderEvents => _conversationState.hasMoreOlderEvents;
  bool get _hasLoadedOlderEvents => _conversationState.hasLoadedOlder;
  String? get _nextEventsBefore => _conversationState.nextEventsBefore;

  @override
  void initState() {
    super.initState();
    // 默认使用生产服务；可选依赖用于覆盖网络、内存恢复和滚动时序的测试。
    _gatewayApi = widget.gatewayApi ?? const GatewayApi();
    _ownsGatewaySocket = widget.gatewaySocket == null;
    _gatewaySocket = widget.gatewaySocket ?? GatewaySocket();
    _conversationStore = widget.conversationStore ?? SessionConversationStore();
    _agentProviderRepository =
        widget.agentProviderRepository ?? AgentProviderRepository.instance;
    _liveEventBatcher = SessionLiveEventBatcher(
      scheduleFlush: (callback) {
        SchedulerBinding.instance.scheduleFrameCallback((_) => callback());
      },
      onFlush: _applyLiveConversationBatch,
    );
    _appLifecycleState =
        WidgetsBinding.instance.lifecycleState ?? AppLifecycleState.resumed;
    WidgetsBinding.instance.addObserver(this);
    _session = widget.initialSession;
    _inputRequestController.updateSessionStatus(_session.status);
    _restoreCachedData();
    _imageGallery = SessionImageGalleryController(
      config: widget.config,
      namespaceId: widget.namespaceId,
      session: _session,
      api: _gatewayApi,
    )..addListener(_onImageGalleryChanged);
    _resetProviderBindingState(_session);
    unawaited(_refreshProviderBindingState());
    if (_restoredFromCache) {
      _positionController.followInitialContent();
    }
    unawaited(_initializeSessionData());
    unawaited(_refreshWorkspaceBranch(force: true));
    unawaited(_bindSocket());
  }

  void _onImageGalleryChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _eventSubscription?.cancel();
    _socketStateSubscription?.cancel();
    _liveRefreshTimer?.cancel();
    _terminalEventReconcileTimer?.cancel();
    _turnElapsedTimer?.cancel();
    _turnElapsedClock.dispose();
    _searchHighlightTimer?.cancel();
    _liveEventBatcher.dispose();
    _saveDetailCache(immediate: true);
    _sessionSyncScheduler.dispose();
    if (_ownsGatewaySocket) {
      unawaited(_gatewaySocket.dispose());
    } else {
      unawaited(_gatewaySocket.disconnectSession(widget.initialSession.id));
    }
    unawaited(WakelockPlus.disable());
    _conversationRowKeyRegistry.clear();
    _inputRequestController.dispose();
    _conversationMessageKeys = const {};
    _imageGallery.dispose();
    _positionController.dispose();
    _followUpController.dispose();
    _pendingSheetRevision.dispose();
    unawaited(_subagentEventController.close());
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _appLifecycleState = state;
    _imageGallery.setActive(state == AppLifecycleState.resumed);
    _syncWakelockState();
    if (state != AppLifecycleState.resumed) {
      _cancelTerminalEventReconcile();
      _syncLiveRefreshState();
      return;
    }

    // 前台恢复优先重建 WebSocket；HTTP 只在宽限期后仍离线时兜底。
    _socketConnected = false;
    if (_turnElapsedTimer != null) {
      _turnElapsedClock.value = DateTime.now();
    }
    _syncLiveRefreshState(forceStart: true);
    unawaited(_gatewaySocket.reconnect());
    // 完成态会话也校准最近两页；不回填全部离线区间，也不等待 WS 新消息。
    unawaited(
      _refreshLiveState(
        force: true,
        eventsOnly: true,
        includeSessionSnapshot: true,
        followLatest: true,
        showFailureFeedback: true,
      ),
    );
    unawaited(_widgetRefreshService.refreshNow());
    unawaited(_refreshProviderBindingState(forceRefresh: true));
    unawaited(_refreshWorkspaceBranch());
  }

  void _restoreCachedData() {
    final cached = _detailCache.get(
      widget.namespaceId,
      widget.initialSession.id,
    );
    if (cached == null) {
      return;
    }

    final cachedSession = cached.session;
    final currentProviderConfigId = widget.initialSession.providerConfigId;
    // 详情缓存可能早于 Provider 绑定字段落盘，优先保留列表接口带回的新绑定信息。
    final cachedWithBinding =
        cachedSession.providerConfigId != null ||
            currentProviderConfigId == null
        ? cachedSession
        : RemoteSessionModel.fromJson({
            ...cachedSession.toJson(),
            'providerConfigId': currentProviderConfigId,
            if (widget.initialSession.providerDisplayName != null)
              'providerDisplayName': widget.initialSession.providerDisplayName,
          });
    _session = reconcileRemoteSessionSnapshot(_session, cachedWithBinding);
    _approvals = cached.approvals;
    _inputRequests = cached.inputRequests;
    _inputRequestController.updateRequests(_inputRequests);
    _inputRequestController.updateSessionStatus(_session.status);
    _conversationStore.restoreSnapshot(cached.conversation);
    _tokenUsage = cached.tokenUsage;
    _planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
      cached.conversation.projectionEvents,
      timelineItems: cached.conversation.timeline.items,
      completeIfTerminalSession: _session.status == 'completed',
    );
    _subagentSnapshot = SessionDetailStateReducer.subagentSnapshotFromEvents(
      cached.conversation.projectionEvents,
    );
    _showRawEvents = cached.showRawEvents;
    _loading = _conversationMessages.isEmpty;
    _restoredFromCache = true;
  }

  Future<void> _initializeSessionData() async {
    if (!mounted) {
      return;
    }
    await _loadInitialData(
      useIncrementalRefresh: _restoredFromCache,
      followLatestAfterLoad: true,
    );
  }

  bool _isInitialPromptMessage(ChatMessageModel message) {
    return message.id == 'prompt-${_session.id}' &&
        message.isUser &&
        message.text.trim() == _session.prompt.trim();
  }

  List<ChatMessageModel> _messagesForDisplay(List<ChatMessageModel> messages) {
    return messages
        .where((message) => !_isInitialPromptMessage(message))
        .toList(growable: false);
  }

  List<ScheduleDraftModel> _applyScheduleDraftEvent(
    List<ScheduleDraftModel> current,
    GatewayEvent event,
  ) {
    if (event.type == 'schedule-draft') {
      final draftJson = (event.payload?['draft'] as Map?)
          ?.cast<String, dynamic>();
      if (draftJson == null) {
        return current;
      }
      final draft = ScheduleDraftModel.fromJson(draftJson);
      if (!draft.canResolve || draft.sourceSessionId != _session.id) {
        return current;
      }
      return [
        draft,
        ...current.where((item) => item.id != draft.id),
      ].take(20).toList(growable: false);
    }
    if (event.type == 'schedule-draft-updated') {
      final draftId = event.payload?['draftId']?.toString().trim() ?? '';
      final status = event.payload?['status']?.toString().trim() ?? '';
      if (draftId.isNotEmpty && status == 'pending') {
        return current
            .map(
              (item) => item.id == draftId
                  ? item.applyUpdate(event.payload ?? const {})
                  : item,
            )
            .toList(growable: false);
      }
      if (draftId.isNotEmpty && status != 'pending') {
        return current
            .where((item) => item.id != draftId)
            .toList(growable: false);
      }
    }
    return current;
  }

  Future<List<ScheduleDraftModel>> _fetchPendingScheduleDrafts() async {
    try {
      return await _gatewayApi.fetchPendingScheduleDrafts(
        widget.config,
        widget.initialSession.id,
      );
    } catch (_) {
      // 草稿查询临时失败时保留现有卡片；实时事件仍能补入当前进程中新建的草稿。
      return _pendingScheduleDrafts;
    }
  }

  void _saveDetailCache({bool immediate = false}) {
    _detailCacheSaveTimer?.cancel();
    if (!immediate) {
      _detailCacheSaveTimer = Timer(
        const Duration(milliseconds: 500),
        () => _writeDetailCache(),
      );
      return;
    }
    _writeDetailCache();
  }

  void _writeDetailCache() {
    if (_conversationMessages.isEmpty && _events.isEmpty) {
      return;
    }

    _detailCache.put(
      widget.namespaceId,
      widget.initialSession.id,
      SessionDetailCacheEntry(
        session: _session,
        approvals: _approvals,
        inputRequests: _inputRequests,
        conversation: _conversationStore.snapshotForCache(),
        tokenUsage: _tokenUsage,
        showRawEvents: _showRawEvents,
      ),
    );
  }

  Future<void> _refreshWorkspaceBranch({bool force = false}) async {
    final workspacePath = _session.workspacePath.trim();
    if (!mounted ||
        _session.isAssistant ||
        workspacePath.isEmpty ||
        _refreshingWorkspaceBranch) {
      return;
    }
    final now = DateTime.now();
    if (!force &&
        _lastWorkspaceBranchFetchedAt != null &&
        now.difference(_lastWorkspaceBranchFetchedAt!) <
            const Duration(seconds: 10)) {
      return;
    }
    _refreshingWorkspaceBranch = true;
    final sessionId = _session.id;
    final generation = ++_workspaceBranchGeneration;
    try {
      final status = await _gatewayApi.fetchWorkspaceGitStatus(
        widget.config,
        workspacePath: workspacePath,
        offset: 0,
        limit: 1,
      );
      if (!mounted ||
          _session.id != sessionId ||
          _session.workspacePath.trim() != workspacePath ||
          generation != _workspaceBranchGeneration) {
        return;
      }
      _lastWorkspaceBranchFetchedAt = DateTime.now();
      final nextBranch = !status.isRepository
          ? null
          : status.detached
          ? AppText.current('游离 HEAD')
          : (status.branch?.trim().isNotEmpty ?? false)
          ? status.branch!.trim()
          : null;
      if (nextBranch != _workspaceBranch) {
        setState(() => _workspaceBranch = nextBranch);
      }
    } catch (_) {
      // 分支展示为辅助信息；网关未开启工作区或旧版本不支持时静默降级，不打断会话主链路。
    } finally {
      _refreshingWorkspaceBranch = false;
    }
  }

  Future<void> _loadInitialData({
    bool useIncrementalRefresh = false,
    bool followLatestAfterLoad = false,
  }) async {
    if (!useIncrementalRefresh) {
      setState(() {
        _loading = true;
        _errorMessage = null;
      });
    } else {
      setState(() {
        _errorMessage = null;
      });
    }

    try {
      final showRawEvents = await _sessionDetailSettingsService
          .loadShowRawEvents();
      if (!mounted) {
        return;
      }
      _showRawEvents = showRawEvents;
      await _scheduleSessionSync(
        SessionSyncRequest(
          session: true,
          approvals: true,
          inputRequests: true,
          scheduleDrafts: true,
          events: true,
          timeline: true,
          initial: !useIncrementalRefresh,
          followLatest: followLatestAfterLoad,
          showFailureFeedback: useIncrementalRefresh,
        ),
        force: true,
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      debugPrint('[session-sync] initial_failed type=${error.runtimeType}');
      setState(() {
        // 被动加载失败保留页面，继续由现有重连/同步入口恢复，不展示异常文案。
        _loading = false;
      });
    }
  }

  Future<void> _scheduleSessionSync(
    SessionSyncRequest request, {
    bool force = false,
  }) {
    if (!mounted || _reconcilingSubmissionSession) {
      return Future<void>.value();
    }
    if (_appLifecycleState != AppLifecycleState.resumed && !force) {
      return Future<void>.value();
    }

    _liveRefreshTimer?.cancel();
    _liveRefreshTimer = null;
    _refreshingLiveState = true;
    final future = _sessionSyncScheduler.schedule(request, _executeSessionSync);
    _activeSessionSyncFuture = future;
    unawaited(
      future.whenComplete(() {
        if (!mounted || !identical(_activeSessionSyncFuture, future)) {
          return;
        }
        _activeSessionSyncFuture = null;
        _refreshingLiveState = false;
        _syncLiveRefreshState();
      }),
    );
    return future;
  }

  Future<void> _executeSessionSync(
    SessionSyncRequest request,
    int generation,
  ) async {
    if (request.olderHistory) {
      await _readOlderEvents();
      if (!request.events &&
          !request.timeline &&
          !request.session &&
          !request.approvals &&
          !request.inputRequests &&
          !request.scheduleDrafts) {
        return;
      }
    }
    _liveRefreshGeneration = generation;
    final token = _stateCoordinator.beginSnapshot();
    final storeGeneration = request.events || request.timeline
        ? _conversationStore.beginRemoteRequest()
        : _conversationState.requestGeneration;
    final sessionFuture = request.session
        ? _captureSync(
            _gatewayApi.fetchSession(widget.config, widget.initialSession.id),
          )
        : null;
    final approvalsFuture = request.approvals
        ? _captureSync(
            _gatewayApi.fetchApprovals(
              widget.config,
              widget.initialSession.id,
              pendingOnly: true,
            ),
          )
        : null;
    final inputRequestsFuture = request.inputRequests
        ? _captureSync(
            _gatewayApi.fetchInputRequests(
              widget.config,
              widget.initialSession.id,
            ),
          )
        : null;
    final scheduleDraftsFuture = request.scheduleDrafts
        ? _captureSync(_fetchPendingScheduleDrafts())
        : null;
    final eventsFuture = request.events
        ? _captureSync(_readRecentEvents(request, generation, storeGeneration))
        : null;
    final timelineFuture = request.timeline
        ? _captureSync(
            _readRecentTimeline(request, generation, storeGeneration),
          )
        : null;
    final sessionApplyFuture = sessionFuture == null
        ? null
        : _applySessionResultWhenReady(sessionFuture, generation);

    if (request.showFeedback) {
      // 网络请求已经并行启动，只让正文提交等待一帧，避免快响应吞掉加载提示。
      await WidgetsBinding.instance.endOfFrame;
    }
    final eventsResult = eventsFuture == null ? null : await eventsFuture;
    if (!_isCurrentLiveRefresh(generation)) {
      return;
    }

    // 两条读取链各自逐页提交。慢 Timeline、第二页或审批不能挡住第一页正文。
    final timelineResult = timelineFuture == null ? null : await timelineFuture;
    if (!_isCurrentLiveRefresh(generation)) {
      return;
    }

    await sessionApplyFuture;
    final approvalsResult = await approvalsFuture;
    final inputRequestsResult = await inputRequestsFuture;
    final scheduleDraftsResult = await scheduleDraftsFuture;
    if (!_isCurrentLiveRefresh(generation)) {
      return;
    }

    final approvals = approvalsResult?.value == null
        ? _approvals
        : _stateCoordinator.reconcileApprovals(
            token: token,
            current: _approvals,
            incoming: approvalsResult!.value!,
          );
    final inputRequests = inputRequestsResult?.value == null
        ? _inputRequests
        : _stateCoordinator.reconcileInputRequests(
            token: token,
            current: _inputRequests,
            incoming: inputRequestsResult!.value!,
          );
    final pendingScheduleDrafts = scheduleDraftsResult?.value == null
        ? _pendingScheduleDrafts
        : _stateCoordinator.reconcileScheduleDrafts(
            token: token,
            current: _pendingScheduleDrafts,
            incoming: scheduleDraftsResult!.value!,
          );

    if (scheduleDraftsResult?.isSuccess == true) {
      _conversationStore.updateSessionContext(
        session: _session,
        pendingScheduleDrafts: pendingScheduleDrafts,
      );
    }
    final planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
      _events,
      timelineItems: _conversationTimeline.items,
      completeIfTerminalSession: _session.status == 'completed',
    );
    final subagentSnapshot =
        SessionDetailStateReducer.subagentSnapshotFromEvents(_events);
    final eventError = eventsResult?.error;
    if (request.events || request.timeline) {
      _sessionSyncScheduler.recordMessageSyncResult(
        succeeded: eventError == null && timelineResult?.error == null,
      );
    }
    final approvalsChanged =
        approvalsResult?.isSuccess == true &&
        !_samePendingApprovals(_approvals, approvals);
    final inputRequestsChanged =
        inputRequestsResult?.isSuccess == true &&
        !_samePendingInputRequests(_inputRequests, inputRequests);

    setState(() {
      _approvals = approvals;
      _inputRequests = inputRequests;
      _inputRequestController.updateRequests(_inputRequests);
      _pendingScheduleDrafts = pendingScheduleDrafts;
      _planSnapshot = planSnapshot;
      _subagentSnapshot = subagentSnapshot;
      if (request.events && request.timeline) _loading = false;
      // 会话信息同步异常不变成横幅或整页错误，消息补齐仍保留原有重试反馈。
      _errorMessage = null;
    });

    if (approvalsResult?.isSuccess == true) {
      _foregroundApprovalAlertService.reconcilePending(
        sessionId: _session.id,
        approvals: approvals,
      );
    }
    if (approvalsResult?.isSuccess == true ||
        inputRequestsResult?.isSuccess == true) {
      _reconcilePendingActionPresentation(
        approvals: approvals,
        inputRequests: inputRequests,
      );
    }
    if (approvalsChanged || inputRequestsChanged) {
      // 仍有待处理授权时原地刷新弹层，避免后台同步把正在操作的授权弹层关闭。
      if (_approvals.any((item) => item.isPending)) {
        _notifyPendingSheetChanged();
      } else {
        _closePendingSheetIfOpen();
      }
    }

    unawaited(_widgetRefreshService.refreshNow());
    _syncTurnElapsedTimer();
    unawaited(_syncWakelockState());
    _saveDetailCache();
  }

  Future<void> _readRecentEvents(
    SessionSyncRequest request,
    int generation,
    int storeGeneration,
  ) async {
    final after = request.initial
        ? null
        : sessionIncrementalAfter(_confirmedHttpEventCursor);
    if (after != null) {
      final delta = await _gatewayApi.fetchSessionEventPage(
        widget.config,
        widget.initialSession.id,
        includeRaw: _showRawEvents,
        limit: 400,
        after: after,
      );
      if (!_isCurrentLiveRefresh(generation)) return;
      if (!delta.hasMore) {
        // after 的 hasMore 表示增量积压，不是旧历史边界；保留用户现有翻页位置。
        await _applyRecentConversationPage(
          request: request,
          storeGeneration: storeGeneration,
          eventPage: SessionEventPage(
            events: delta.events,
            hasMore: _hasMoreOlderEvents,
            nextBefore: _nextEventsBefore,
            nextAfter: delta.nextAfter,
            tokenUsage: delta.tokenUsage,
            turnFileCounts: delta.turnFileCounts,
            turnFileChanges: delta.turnFileChanges,
          ),
        );
        _confirmHttpEventCursor(delta.nextAfter);
        return;
      }
      // 积压超出一页时不推进水位，按已有两页快照恢复并留下手动历史入口。
    }
    // 只读两页，不为离线缺口保存第三组游标。手动历史已经加载时保留其边界；
    // 若新两页与旧尾部完全断开，则从新页边界手动向前补读，避免跳过中间内容。
    final previousLatest = DateTime.tryParse(
      _conversationState.latestEventCursor ?? '',
    );
    var replaceBoundary = !_hasLoadedOlderEvents;
    await for (final page in readSessionRecentPages(
      loadPage: (limit, before) => _gatewayApi.fetchSessionEventPage(
        widget.config,
        widget.initialSession.id,
        includeRaw: _showRawEvents,
        limit: limit,
        before: before,
      ),
    )) {
      if (!_isCurrentLiveRefresh(generation)) return;
      final firstAt = page.events.isEmpty
          ? null
          : DateTime.tryParse(page.events.first.timestamp);
      if (previousLatest != null &&
          firstAt != null &&
          firstAt.isAfter(previousLatest)) {
        replaceBoundary = true;
      }
      await _applyRecentConversationPage(
        request: request,
        storeGeneration: storeGeneration,
        eventPage: page,
        replaceHistoryBoundary: replaceBoundary,
      );
      _confirmHttpEventCursor(page.nextAfter);
    }
  }

  void _confirmHttpEventCursor(String? candidate) {
    final at = DateTime.tryParse(candidate ?? '');
    final previous = DateTime.tryParse(_confirmedHttpEventCursor ?? '');
    if (at != null && (previous == null || at.isAfter(previous))) {
      _confirmedHttpEventCursor = candidate;
    }
  }

  Future<void> _readRecentTimeline(
    SessionSyncRequest request,
    int generation,
    int storeGeneration,
  ) async {
    String? cursor;
    final previousLatestSequence = _conversationTimeline.latestSequence;
    var replaceBoundary = !_hasLoadedOlderEvents;
    for (var index = 0; index < 2; index += 1) {
      final page = await _gatewayApi.fetchSessionTimeline(
        widget.config,
        widget.initialSession.id,
        cursor: cursor,
      );
      if (!_isCurrentLiveRefresh(generation)) return;
      if (previousLatestSequence > 0 &&
          page.items.isNotEmpty &&
          page.items.every(
            (item) => item.firstSequence > previousLatestSequence,
          )) {
        replaceBoundary = true;
      }
      final next = page.nextCursor?.trim();
      final canLoad =
          page.hasMore && next != null && next.isNotEmpty && next != cursor;
      await _applyRecentConversationPage(
        request: request,
        storeGeneration: storeGeneration,
        timelinePage: AgentTimelinePage(
          items: page.items,
          hasMore: canLoad,
          nextCursor: canLoad ? next : null,
          snapshotSequence: page.snapshotSequence,
          latestSequence: page.latestSequence,
          turnFileCounts: page.turnFileCounts,
          turnFileChanges: page.turnFileChanges,
        ),
        replaceTimelineBoundary: replaceBoundary,
      );
      if (!canLoad) {
        return;
      }
      cursor = next;
    }
  }

  Future<void> _applyRecentConversationPage({
    required SessionSyncRequest request,
    required int storeGeneration,
    SessionEventPage? eventPage,
    AgentTimelinePage? timelinePage,
    bool replaceHistoryBoundary = false,
    bool replaceTimelineBoundary = false,
  }) async {
    final incoming = eventPage?.events ?? const <GatewayEvent>[];
    for (final event in incoming) {
      final snapshot = sessionSnapshotFromEvent(event);
      if (snapshot != null) {
        _applyObservedSessionSnapshot(
          snapshot,
          timestamp: event.timestamp,
          playTerminalCue: true,
        );
      }
    }
    final removeMessageIds = <String>{};
    if (_pendingWorkingMessageId != null &&
        incoming.any(
          (event) =>
              (event.type == 'session-output' ||
                  event.type == 'session-finished') &&
              _isNewSubmissionEvent(event),
        )) {
      removeMessageIds.add(_pendingWorkingMessageId!);
    }
    if (incoming.any(_confirmsPendingPrompt)) {
      removeMessageIds.add(_pendingPromptMessageId!);
    }
    final pageState = eventPage == null
        ? null
        : SessionHistoryPageState.fromResponse(
            requestedBefore: null,
            hasMore: eventPage.hasMore,
            nextBefore: eventPage.nextBefore,
          );
    final committed = _conversationStore.commitRemoteBatch(
      generation: storeGeneration,
      session: _session,
      events: incoming,
      timeline: timelinePage ?? AgentTimelinePage.empty,
      hasMoreOlderEvents: pageState?.canLoad ?? _hasMoreOlderEvents,
      nextEventsBefore: pageState?.cursor ?? _nextEventsBefore,
      latestEventCursor: eventPage?.nextAfter,
      replaceHistoryBoundary: eventPage != null && replaceHistoryBoundary,
      replaceTimelineBoundary: timelinePage != null && replaceTimelineBoundary,
      removeMessageIds: removeMessageIds,
      pendingScheduleDrafts: _pendingScheduleDrafts,
      turnFileCounts: {
        ...?eventPage?.turnFileCounts,
        ...?timelinePage?.turnFileCounts,
      },
      turnFileChanges: {
        ...?eventPage?.turnFileChanges,
        ...?timelinePage?.turnFileChanges,
      },
    );
    if (!committed || !mounted) return;
    for (final event in incoming) {
      _observeCompleteFinalAgentMessage(event);
    }
    void updateState() {
      _tokenUsage =
          eventPage?.tokenUsage ??
          SessionDetailStateReducer.tokenUsageFromEvents(_events) ??
          _tokenUsage;
      _planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
        _events,
        timelineItems: _conversationTimeline.items,
        completeIfTerminalSession: _session.status == 'completed',
      );
      _subagentSnapshot = SessionDetailStateReducer.subagentSnapshotFromEvents(
        _events,
      );
      if (removeMessageIds.contains(_pendingPromptMessageId)) {
        _pendingPromptMessageId = null;
        _pendingPromptText = null;
      }
      if (removeMessageIds.contains(_pendingWorkingMessageId)) {
        _pendingWorkingMessageId = null;
      }
      // 另一条读取链可能还没返回；本页为空时继续显示加载态，
      // 避免先闪一下“暂无消息”再跳出正文。两条链都结束后由同步收尾关闭加载态。
      if (_conversationMessages.isNotEmpty) {
        _loading = false;
      }
      _errorMessage = null;
    }

    setState(updateState);
    if (_positionController.followingLatest) {
      _handleMessageListUpdated(
        forceScrollToBottom: request.initial || request.followLatest,
      );
    }
    _saveDetailCache();
  }

  bool _isNewSubmissionEvent(GatewayEvent event) {
    final timestamp = DateTime.tryParse(event.timestamp);
    final watermark = _pendingSubmissionEventWatermark;
    return timestamp != null &&
        (watermark == null || timestamp.isAfter(watermark));
  }

  bool _confirmsPendingPrompt(GatewayEvent event) =>
      _pendingPromptMessageId != null &&
      event.type == 'session-user-input' &&
      event.payload?['prompt']?.toString() == _pendingPromptText &&
      _isNewSubmissionEvent(event);

  Future<void> _applySessionResultWhenReady(
    Future<_SyncResult<RemoteSessionModel>> resultFuture,
    int generation,
  ) async {
    final result = await resultFuture;
    final snapshot = result.value;
    if (snapshot == null || !_isCurrentLiveRefresh(generation)) {
      return;
    }
    _applyObservedSessionSnapshot(snapshot, playTerminalCue: true);
  }

  void _applyObservedSessionSnapshot(
    RemoteSessionModel incoming, {
    String? timestamp,
    bool playTerminalCue = false,
  }) {
    if (!mounted) {
      return;
    }
    final previousSession = _session;
    final nextSession = reconcileRemoteSessionSnapshot(
      previousSession,
      incoming,
    );
    if (identical(previousSession, nextSession) ||
        _sameRemoteSessionSnapshot(previousSession, nextSession)) {
      return;
    }

    _conversationStore.updateSessionContext(
      session: nextSession,
      pendingScheduleDrafts: null,
    );
    setState(() {
      _syncInterruptRequestState(nextSession);
      _session = nextSession;
      _inputRequestController.updateSessionStatus(_session.status);
      _planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
        _events,
        timelineItems: _conversationTimeline.items,
        completeIfTerminalSession: nextSession.status == 'completed',
      );
      _subagentSnapshot = SessionDetailStateReducer.subagentSnapshotFromEvents(
        _events,
      );
      // 元数据可能先于历史正文返回，不能据此结束首屏加载。
    });
    widget.onSessionChanged?.call(nextSession);
    _syncProviderBindingStateForSession(nextSession);
    _scheduleTerminalEventReconcile(previousSession, nextSession);
    if (playTerminalCue) {
      _playTerminalCueForObservedTransition(
        previousSession: previousSession,
        nextSession: nextSession,
        timestamp: timestamp,
      );
    }
    _syncTurnElapsedTimer();
    unawaited(_syncWakelockState());
    _saveDetailCache();
  }

  String _friendlyErrorMessage(Object error) {
    final text = error.toString().replaceFirst('Exception: ', '');
    if (text.contains('FormatException') || text.contains('FormatUnexpected')) {
      return AppText.current('网关返回了无法识别的响应，可能正在重启或代理异常。请稍后重试，必要时回到首页刷新服务状态。');
    }

    return text;
  }

  Future<void> _loadOlderEvents() async {
    if (!mounted ||
        _reconcilingSubmissionSession ||
        _loadingOlderEvents ||
        !_conversationState.canLoadOlder) {
      return;
    }
    // 排队也属于用户的本次加载操作：立即更新同一个 Store 的 Loading，
    // 由唯一调度器实际读页，避免慢最近页在途时点击后毫无反馈。
    setState(() => _conversationStore.beginOlderRequest());
    await _scheduleSessionSync(
      const SessionSyncRequest(olderHistory: true),
      force: true,
    );
  }

  Future<void> _readOlderEvents() async {
    final initialPageState = _hasMoreOlderEvents
        ? SessionHistoryPageState.fromCursor(_nextEventsBefore)
        : SessionHistoryPageState.fromCursor(null);
    final timelineCursor = _conversationTimeline.nextCursor?.trim();
    final canLoadOlderEvents = initialPageState.canLoad;
    final canLoadOlderTimeline =
        _conversationTimeline.hasMore && timelineCursor?.isNotEmpty == true;
    if (!canLoadOlderEvents && !canLoadOlderTimeline) {
      // 排队期间最近校准可能确认已到起点；结束本次操作，不留下悬挂 Loading。
      if (_loadingOlderEvents) {
        final generation = _conversationStore.beginOlderRequest();
        setState(() => _conversationStore.finishOlderRequest(generation));
      }
      return;
    }

    _positionController.pauseForUserReading();
    // 排队时已经开始的代次会原样返回，不另开历史请求状态。
    final windowGeneration = _conversationStore.beginOlderRequest();
    var minimumLoadingVisibility = Future<void>.value();
    setState(() {});
    try {
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted) {
        return;
      }
      // 从 Loading 真正完成首帧布局后开始计时，避免下拉回弹动画吞掉可见时长。
      minimumLoadingVisibility = Future<void>.delayed(
        _minimumOlderHistoryLoadingDuration,
      );

      var pageState = initialPageState;
      final initialTimelineBatch = AgentTimelinePage(
        items: const [],
        hasMore: canLoadOlderTimeline,
        nextCursor: canLoadOlderTimeline ? timelineCursor : null,
        snapshotSequence: _conversationTimeline.snapshotSequence,
        latestSequence: _conversationTimeline.latestSequence,
      );
      var rawEventCount = 0;
      var receivedEventPage = false;
      final olderEvents = <GatewayEvent>[];
      final turnFileCounts = <String, int>{};
      final turnFileChanges = <String, SessionTurnFileChangesModel>{};
      SessionTokenUsageModel? batchTokenUsage;
      Object? batchError;
      final baselineReadableMessageIds = {
        for (final message in _messagesForDisplay(_conversationMessages))
          if (message.isUser || message.isAssistant) message.id,
      };
      final olderBatchProbe = SessionConversationOlderBatchProbe(
        baselineReadableMessageIds: baselineReadableMessageIds,
        initialTimeline: initialTimelineBatch,
        maxTimelineItems: _conversationStore.maxTimelineItems,
        maxTimelineBytes: _conversationStore.maxTimelineBytes,
      );
      var timelineBatch = olderBatchProbe.timelineBatch;
      var hasVisiblePrepend = olderBatchProbe.hasReadablePrepend;

      // 一次主动操作最多续读 5 页 / 2000 条传统事件。每一轮的 Events 与
      // Timeline 并行请求，所有结果只在循环结束后提交一次窗口状态。
      for (
        var pageIndex = 0;
        pageIndex < _maxOlderHistoryBatchPages &&
            rawEventCount < _maxOlderHistoryBatchRawEvents;
        pageIndex += 1
      ) {
        final requestedBefore = pageState.canLoad ? pageState.cursor : null;
        final requestedTimelineCursor = timelineBatch.hasMore
            ? timelineBatch.nextCursor?.trim()
            : null;
        if ((requestedBefore == null || requestedBefore.isEmpty) &&
            (requestedTimelineCursor == null ||
                requestedTimelineCursor.isEmpty)) {
          break;
        }

        _SyncResult<SessionEventPage>? eventResult;
        _SyncResult<AgentTimelinePage>? timelineResult;
        final requests = <Future<void>>[];
        if (requestedBefore != null && requestedBefore.isNotEmpty) {
          final remainingRawEvents =
              _maxOlderHistoryBatchRawEvents - rawEventCount;
          final requestLimit = remainingRawEvents < _olderSessionEventPageLimit
              ? remainingRawEvents
              : _olderSessionEventPageLimit;
          requests.add(() async {
            eventResult = await _captureSync(
              _gatewayApi.fetchSessionEventPage(
                widget.config,
                widget.initialSession.id,
                includeRaw: _showRawEvents,
                limit: requestLimit,
                before: requestedBefore,
              ),
            );
          }());
        }
        if (requestedTimelineCursor != null &&
            requestedTimelineCursor.isNotEmpty) {
          requests.add(() async {
            timelineResult = await _captureSync(
              _gatewayApi.fetchSessionTimeline(
                widget.config,
                widget.initialSession.id,
                cursor: requestedTimelineCursor,
              ),
            );
          }());
        }
        await Future.wait(requests);
        if (!mounted ||
            !_conversationStore.isCurrentOlderRequest(windowGeneration)) {
          return;
        }

        final eventPage = eventResult?.value;
        if (eventResult?.error != null) {
          batchError ??= eventResult!.error;
        }
        if (eventPage != null && requestedBefore != null) {
          receivedEventPage = true;
          rawEventCount += eventPage.events.length;
          olderEvents.addAll(eventPage.events);
          turnFileCounts.addAll(eventPage.turnFileCounts);
          turnFileChanges.addAll(eventPage.turnFileChanges);
          batchTokenUsage = eventPage.tokenUsage ?? batchTokenUsage;
          pageState = SessionHistoryPageState.fromResponse(
            requestedBefore: requestedBefore,
            hasMore: eventPage.hasMore,
            nextBefore: eventPage.nextBefore,
          );
        }

        final timelinePage = timelineResult?.value;
        AgentTimelinePage? normalizedTimelinePage;
        if (timelineResult?.error != null) {
          batchError ??= timelineResult!.error;
        }
        if (timelinePage != null && requestedTimelineCursor != null) {
          final nextCursor = timelinePage.nextCursor?.trim();
          final canContinueTimeline =
              timelinePage.hasMore &&
              nextCursor?.isNotEmpty == true &&
              nextCursor != requestedTimelineCursor;
          normalizedTimelinePage = AgentTimelinePage(
            items: timelinePage.items,
            hasMore: canContinueTimeline,
            nextCursor: canContinueTimeline ? nextCursor : null,
            snapshotSequence: timelinePage.snapshotSequence,
            latestSequence: timelinePage.latestSequence,
            turnFileCounts: timelinePage.turnFileCounts,
            turnFileChanges: timelinePage.turnFileChanges,
          );
          turnFileCounts.addAll(timelinePage.turnFileCounts);
          turnFileChanges.addAll(timelinePage.turnFileChanges);
        }

        olderBatchProbe.consume(
          events: eventPage?.events ?? const [],
          incomingTimeline: normalizedTimelinePage,
          includeTimeline: canLoadOlderTimeline,
        );
        timelineBatch = olderBatchProbe.timelineBatch;
        hasVisiblePrepend = olderBatchProbe.hasReadablePrepend;
        if (hasVisiblePrepend ||
            (!pageState.canLoad && !timelineBatch.hasMore) ||
            (eventResult?.error != null && timelineResult?.error != null)) {
          break;
        }
      }

      if (!mounted) {
        return;
      }
      final committed = _conversationStore.prependOlderBatch(
        generation: windowGeneration,
        session: _session,
        events: olderEvents,
        timeline: timelineBatch,
        hasMoreOlderEvents: pageState.canLoad,
        nextEventsBefore: pageState.cursor,
        // 未取得任何历史页时保留原游标，不能把网络失败误判成已到历史起点。
        updateEventCursor: canLoadOlderEvents && receivedEventPage,
        updateTimelineCursor: canLoadOlderTimeline,
        keepLoading: true,
        error: batchError == null ? null : _friendlyErrorMessage(batchError),
        pendingScheduleDrafts: _pendingScheduleDrafts,
        turnFileCounts: turnFileCounts,
        turnFileChanges: turnFileChanges,
      );
      if (!committed) {
        return;
      }

      final planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
        _events,
        timelineItems: _conversationTimeline.items,
        completeIfTerminalSession: _session.status == 'completed',
      );
      final subagentSnapshot =
          SessionDetailStateReducer.subagentSnapshotFromEvents(_events);

      void updateHistoryState() {
        _planSnapshot = planSnapshot;
        _subagentSnapshot = subagentSnapshot;
        if (batchTokenUsage != null) {
          _tokenUsage = batchTokenUsage;
        }
      }

      // 视口在同一次布局中保持可见消息锚点；数据提交不再启动跨帧跳转。
      setState(updateHistoryState);

      _saveDetailCache();

      // 内容一返回就提交；Loading 只独立保证最短可见时长，
      // 不再把快速历史页人为压在未提交状态。
      await minimumLoadingVisibility;
      if (!mounted) {
        return;
      }
      if (_conversationStore.isCurrentOlderRequest(windowGeneration) &&
          _loadingOlderEvents) {
        setState(() {
          _conversationStore.finishOlderRequest(windowGeneration);
        });
      }
    } catch (error) {
      await minimumLoadingVisibility;
      if (mounted) {
        _conversationStore.failOlderRequest(
          windowGeneration,
          _friendlyErrorMessage(error),
        );
        setState(() {
          // 结束历史加载状态，保留上一份正文和普通历史入口，不展示异常文案。
        });
      }
    }
  }

  Future<void> _handleMessageListTopRefresh() {
    final current = _messageListTopLoadInFlight;
    if (current != null) {
      return current;
    }

    late final Future<void> next;
    next = _loadMessageListTop().whenComplete(() {
      if (identical(_messageListTopLoadInFlight, next)) {
        _messageListTopLoadInFlight = null;
      }
    });
    _messageListTopLoadInFlight = next;
    return next;
  }

  Future<void> _loadMessageListTop() async {
    if (_canLoadOlderEventsFromPull) {
      await _loadOlderEvents();
    }
  }

  bool get _canLoadOlderEventsFromPull =>
      !_loadingOlderEvents && _conversationState.canLoadOlder;

  bool get _hasMoreOlderContent => _conversationState.canLoadOlder;

  void _handleMessageListUpdated({bool forceScrollToBottom = false}) {
    _positionController.handleConversationChanged(
      loadingOlder: _loadingOlderEvents,
      forceFollow: forceScrollToBottom,
    );
  }

  void _syncTurnElapsedTimer() {
    final shouldTick =
        mounted && (_isSessionRunning || _session.status == 'waiting-approval');
    // 页面已销毁时时钟也已释放，迟到的回调只需确保计时器停止。
    if (!shouldTick) {
      final wasRunning = _turnElapsedTimer != null;
      _turnElapsedTimer?.cancel();
      _turnElapsedTimer = null;
      if (wasRunning && mounted) {
        // 轮次结束后轻量校准一次分支，避免对话期间切换分支后顶栏仍显示旧分支。
        unawaited(_refreshWorkspaceBranch());
      }
      return;
    }

    _turnElapsedClock.value = DateTime.now();
    _turnElapsedTimer ??= Timer.periodic(const Duration(seconds: 1), (_) {
      // 后台时界面不可见，跳过刷新；回到前台会经 _syncTurnElapsedTimer 刷新时间。
      if (!mounted || _appLifecycleState != AppLifecycleState.resumed) {
        return;
      }
      _turnElapsedClock.value = DateTime.now();
    });
  }

  void _applyLiveConversationBatch(SessionLiveEventBatch batch) {
    if (!mounted) {
      return;
    }
    final changed = _conversationStore.applyLiveBatch(
      session: _session,
      events: batch.events,
      timeline: batch.timeline,
      removeMessageIds: batch.removeMessageIds,
      turnFileCounts: batch.timeline.turnFileCounts,
      turnFileChanges: batch.timeline.turnFileChanges,
    );
    if (!changed) {
      return;
    }

    var tokenUsage = _tokenUsage;
    var refreshPlan = false;
    var refreshSubagents = false;
    for (final event in batch.events) {
      tokenUsage = SessionDetailStateReducer.mergeTokenUsageEvent(
        tokenUsage,
        event,
      );
      refreshPlan =
          refreshPlan ||
          event.type == 'session-plan-updated' ||
          event.type == 'session-finished' ||
          (event.type == 'session-output' &&
              event.payload?['eventType'] == 'turn/plan/updated');
      refreshSubagents =
          refreshSubagents ||
          event.type == 'session-subagents-updated' ||
          event.type == 'session-finished' ||
          (event.type == 'session-output' &&
              event.payload?['jsonPayload'] is Map &&
              (event.payload!['jsonPayload'] as Map)['item'] is Map &&
              ((event.payload!['jsonPayload'] as Map)['item'] as Map)['type'] ==
                  'collabAgentToolCall');
    }
    refreshPlan =
        refreshPlan || batch.timeline.items.any((item) => item.kind == 'todo');

    setState(() {
      _tokenUsage = tokenUsage;
      if (refreshPlan) {
        _planSnapshot = SessionDetailStateReducer.planSnapshotFromEvents(
          _events,
          timelineItems: _conversationTimeline.items,
          completeIfTerminalSession: _session.status == 'completed',
        );
      }
      if (refreshSubagents) {
        _subagentSnapshot =
            SessionDetailStateReducer.subagentSnapshotFromEvents(_events);
      }
    });
    _saveDetailCache();
    _handleMessageListUpdated();
  }

  Future<void> _syncWakelockState() async {
    final shouldKeepAwake =
        mounted &&
        _isRouteVisible &&
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed &&
        _isSessionRunning;
    if (shouldKeepAwake) {
      await WakelockPlus.enable();
      return;
    }

    await WakelockPlus.disable();
  }

  Future<void> _bindSocket() async {
    final showRawEvents = await _sessionDetailSettingsService
        .loadShowRawEvents();
    if (!mounted) {
      return;
    }
    _showRawEvents = showRawEvents;
    final stream = _gatewaySocket.connect(
      widget.config,
      sessionId: widget.initialSession.id,
      includeRaw: showRawEvents,
    );
    _socketStateSubscription = _gatewaySocket.connectionState.listen((online) {
      if (!mounted) {
        return;
      }
      final wasConnected = _socketConnected;
      _socketConnected = online;
      if (online) {
        _httpFallbackAttempt = 0;
        _syncLiveRefreshState();
        if (_providerBindingState == _SessionProviderBindingState.unavailable) {
          // unavailable 只代表上一次查询瞬时失败；连接恢复后复用同一仓库强制复核。
          unawaited(_refreshProviderBindingState(forceRefresh: true));
        }
        // WebSocket 不重放断线期间的 session-status；建连后补一次轻量
        // session 快照，同时继续恢复事件和 Timeline，不请求其他控制面数据。
        unawaited(
          _refreshLiveState(eventsOnly: true, includeSessionSnapshot: true),
        );
        return;
      }
      _syncLiveRefreshState(forceStart: wasConnected);
    });
    _socketConnected = _gatewaySocket.isConnected;
    _syncLiveRefreshState();
    _eventSubscription = stream.listen(
      (event) {
        _widgetRefreshService.requestRefreshForEvent(event);
        if (!isSessionConversationEvent(
          event,
          sessionId: widget.initialSession.id,
        )) {
          return;
        }
        _stateCoordinator.observeEvent(event);
        // 详情同时消费独立状态快照；完成状态不一定伴随最后一条工具输出。
        if (event.type == 'session-subagent-output' ||
            event.type == 'session-subagents-updated') {
          _subagentEventController.add(event);
          if (event.type == 'session-subagent-output') return;
        }
        if (event.type == 'session-timeline') {
          final payload = event.payload;
          if (payload == null) {
            return;
          }
          final timelinePage = AgentTimelinePage.fromJson(payload);
          if (timelinePage.items.isEmpty &&
              timelinePage.turnFileCounts.isEmpty &&
              timelinePage.turnFileChanges.isEmpty) {
            return;
          }
          final hasSequenceGap = AgentTimelineWindow.hasSequenceGap(
            _conversationTimeline,
            timelinePage,
          );
          _liveEventBatcher.addTimeline(timelinePage);
          if (hasSequenceGap) {
            unawaited(_refreshLiveState(force: true, eventsOnly: true));
          }
          return;
        }
        final eventKind = classifySessionDetailEvent(event.type);
        _liveEventBatcher.addEvent(event);

        if (eventKind == SessionDetailEventKind.sessionStatus) {
          final snapshot = sessionSnapshotFromEvent(event);
          if (snapshot != null) {
            _applyObservedSessionSnapshot(
              snapshot,
              timestamp: event.timestamp,
              playTerminalCue: true,
            );
          }
        }

        if (eventKind == SessionDetailEventKind.content ||
            eventKind == SessionDetailEventKind.finished) {
          _observeCompleteFinalAgentMessage(event);
          if (event.type == 'session-user-input') {
            widget.onSessionInteraction?.call();
          }
          _pendingScheduleDrafts = _applyScheduleDraftEvent(
            _pendingScheduleDrafts,
            event,
          );
          if (_pendingWorkingMessageId != null &&
              (event.type == 'session-output' ||
                  event.type == 'session-finished') &&
              _isNewSubmissionEvent(event)) {
            _liveEventBatcher.removeMessage(_pendingWorkingMessageId);
            _pendingWorkingMessageId = null;
          }
          if (_confirmsPendingPrompt(event)) {
            _liveEventBatcher.removeMessage(_pendingPromptMessageId);
            _pendingPromptMessageId = null;
            _pendingPromptText = null;
          }
          if (event.type == 'session-generated-image') {
            unawaited(_cacheGeneratedImageEvent(event));
          }
          _syncTurnElapsedTimer();
        }

        if (eventKind == SessionDetailEventKind.approval) {
          final approvalJson = (event.payload?['approval'] as Map?)
              ?.cast<String, dynamic>();
          if (approvalJson != null) {
            final updatedApproval = ApprovalRequestModel.fromJson(approvalJson);
            setState(() {
              _approvals = SessionDetailStateReducer.mergeApproval(
                _approvals,
                updatedApproval,
              );
            });
            _notifyPendingSheetChanged();
            _saveDetailCache();
            _syncLiveRefreshState();
            _syncTurnElapsedTimer();
            unawaited(_syncWakelockState());
            if (event.type == 'approval-requested') {
              _pendingActionNotificationCleared = false;
              // 系统通知音不能依赖当前路由可见性，否则锁屏/后台授权请求会静默。
              unawaited(_soundCueService.playForEvent(event));
              _handleForegroundApprovalAlert(updatedApproval, event.timestamp);
            } else {
              _foregroundApprovalAlertService.clearAlert(updatedApproval.id);
              _reconcilePendingActionPresentation(
                approvals: _approvals,
                inputRequests: _inputRequests,
              );
            }
          }
        }

        if (eventKind == SessionDetailEventKind.inputRequest) {
          final requestJson = (event.payload?['request'] as Map?)
              ?.cast<String, dynamic>();
          if (requestJson != null) {
            final updatedRequest = InputRequestModel.fromJson(requestJson);
            setState(() {
              _inputRequests = SessionDetailStateReducer.mergeInputRequest(
                _inputRequests,
                updatedRequest,
              );
              _inputRequestController.updateRequests([updatedRequest]);
            });
            _saveDetailCache();
            _syncLiveRefreshState();
            _syncTurnElapsedTimer();
            unawaited(_syncWakelockState());
            if (event.type == 'input-requested') {
              _pendingActionNotificationCleared = false;
              unawaited(_soundCueService.playForEvent(event));
            } else {
              _reconcilePendingActionPresentation(
                approvals: _approvals,
                inputRequests: _inputRequests,
              );
            }
          }
        }

        if (eventKind == SessionDetailEventKind.finished) {
          final snapshot = sessionSnapshotFromEvent(event);
          if (snapshot != null) {
            _applyObservedSessionSnapshot(snapshot, timestamp: event.timestamp);
            _syncLiveRefreshState();
          }
          // 会话完成提醒不能依赖 payload 里一定带完整 session；
          // SoundCueService 会 fallback 到 payload.status/sessionId 并自行处理开关、权限和去重。
          unawaited(_soundCueService.playForEvent(event));
        }

        if (eventKind == SessionDetailEventKind.sessionStatus) {
          _saveDetailCache();
          _syncLiveRefreshState();
          _syncTurnElapsedTimer();
          unawaited(_syncWakelockState());
        }
      },
      onError: (error) {
        debugPrint('[session-sync] socket_failed type=${error.runtimeType}');
        _socketConnected = false;
        _syncLiveRefreshState();
        unawaited(_syncWakelockState());
      },
      onDone: () {
        _socketConnected = false;
        _syncLiveRefreshState();
        unawaited(_syncWakelockState());
      },
    );
  }

  Future<void> _cacheGeneratedImageEvent(GatewayEvent event) async {
    final payload = event.payload;
    if (payload == null) {
      return;
    }
    final image = GeneratedChatImageModel.fromPayload(payload);
    final encoded = image.base64?.trim();
    if (encoded == null ||
        encoded.isEmpty ||
        image.sha256.trim().isEmpty ||
        image.byteSize > 25 * 1024 * 1024) {
      return;
    }

    try {
      final bytes = base64Decode(encoded);
      if (sha256.convert(bytes).toString() != image.sha256.toLowerCase()) {
        return;
      }
      await _generatedImageCache.putBytes(
        namespaceId: widget.namespaceId,
        sessionId: _session.id,
        sha256Value: image.sha256,
        mimeType: image.mimeType,
        bytes: bytes,
      );
      if (!mounted) {
        return;
      }
      // 图片事件可能仍在本帧合批队列里；先提交消息，再原子清理消息和事件中的 Base64。
      _liveEventBatcher.flushNow();
      if (_conversationStore.markGeneratedImageCached(image.sha256)) {
        setState(() {});
        _saveDetailCache();
      }
    } catch (_) {
      // 缓存失败时保留当前消息里的实时 Base64，确保本次会话仍能显示图片。
    }
  }

  bool get _hasPendingActions =>
      _approvals.any((item) => item.isPending) ||
      _inputRequests.any((item) => item.isPending);

  // 异步提问保留待答入口，但不阻止插话。阻塞型 RPC 发送后须等原生确认，
  // sending/uncertain 期间仍不能把任务视为已经恢复执行。
  bool get _hasBlockingActions =>
      _approvals.any((item) => item.isPending) ||
      _inputRequests.any(
        (item) =>
            item.isBlocking &&
            (item.isPending ||
                item.status == 'sending' ||
                item.status == 'uncertain'),
      );

  bool get _providerBindingAllowsExecution =>
      _providerBindingState == _SessionProviderBindingState.legacy ||
      _providerBindingState == _SessionProviderBindingState.available;

  void _resetProviderBindingState(RemoteSessionModel session) {
    _modelCatalog = null;
    _catalogHandoff = false;
    final providerConfigId = session.providerConfigId?.trim() ?? '';
    final sessionProvider = session.provider.trim();
    _providerBindingGeneration += 1;
    _checkedProviderConfigId = providerConfigId.isEmpty
        ? null
        : providerConfigId;
    _providerBindingState = providerConfigId.isEmpty
        ? _SessionProviderBindingState.legacy
        : _SessionProviderBindingState.checking;
    _providerBindingIssue = AgentProviderBindingIssue.unknown;
    _checkedSessionProvider = sessionProvider;
    _providerCapabilities = ProviderCapabilitiesModel.fallback(
      sessionProvider: sessionProvider,
    );
  }

  void _syncProviderBindingStateForSession(RemoteSessionModel session) {
    final providerConfigId = session.providerConfigId?.trim() ?? '';
    if (providerConfigId == (_checkedProviderConfigId ?? '') &&
        session.provider.trim() == (_checkedSessionProvider ?? '')) {
      return;
    }
    setState(() => _resetProviderBindingState(session));
    unawaited(_refreshProviderBindingState());
  }

  Future<void> _refreshProviderBindingState({bool forceRefresh = false}) async {
    final providerConfigId = _session.providerConfigId?.trim() ?? '';
    if (providerConfigId.isEmpty) {
      if (_providerBindingState != _SessionProviderBindingState.legacy &&
          mounted) {
        setState(() => _resetProviderBindingState(_session));
      }
      if (_supportsAnyRuntimeConfig) _readModelCatalog().ignore();
      return;
    }

    final generation = ++_providerBindingGeneration;
    if (_checkedProviderConfigId != providerConfigId) {
      if (mounted) {
        setState(() {
          _checkedProviderConfigId = providerConfigId;
          _providerBindingState = _SessionProviderBindingState.checking;
        });
      }
    }

    try {
      final result = await _agentProviderRepository.loadBinding(
        widget.namespaceId,
        widget.config,
        providerConfigId,
        forceRefresh: forceRefresh,
      );
      if (!mounted ||
          generation != _providerBindingGeneration ||
          _session.providerConfigId?.trim() != providerConfigId) {
        return;
      }
      setState(() {
        final provider = result.provider;
        if (provider != null) {
          _providerCapabilities = provider.capabilities;
        }
        _providerBindingIssue = AgentProviderBindingIssue.unknown;
        _providerBindingState = switch (result.state) {
          AgentProviderBindingState.available =>
            _SessionProviderBindingState.available,
          AgentProviderBindingState.missing =>
            _SessionProviderBindingState.missing,
          AgentProviderBindingState.disabled =>
            _SessionProviderBindingState.disabled,
        };
      });
      if ((_providerBindingAllowsExecution && _supportsAnyRuntimeConfig) ||
          _providerBindingState == _SessionProviderBindingState.missing) {
        _readModelCatalog().ignore();
      }
    } catch (error) {
      if (!mounted ||
          generation != _providerBindingGeneration ||
          _session.providerConfigId?.trim() != providerConfigId) {
        return;
      }
      // Provider 查询失败不触碰已经加载的会话历史，只暂停可能串配置的新执行。
      setState(() {
        _providerBindingIssue = classifyAgentProviderBindingIssue(error);
        _providerBindingState = _SessionProviderBindingState.unavailable;
      });
    }
  }

  bool get _canSubmitFollowUp {
    if (_loading ||
        _submittingDecision ||
        _submittingPrompt ||
        _pickingAttachment ||
        _interruptingTurn ||
        _forkingSession ||
        _hasPendingInterruptRequest) {
      return false;
    }

    if (!_providerBindingAllowsExecution) {
      return false;
    }

    if (_hasBlockingActions) {
      return false;
    }

    if (_isSessionRunning) {
      return _session.hasActiveTurn && _providerCapabilities.actions.canSteer;
    }

    return _session.isResumable && _providerCapabilities.actions.canContinue;
  }

  bool get _isSessionRunning =>
      _session.status == 'running' || _session.status == 'starting';

  bool get _canInterruptTurn =>
      !_loading &&
      !_submittingDecision &&
      !_submittingPrompt &&
      !_interruptingTurn &&
      !_hasPendingInterruptRequest &&
      _providerCapabilities.actions.canInterrupt &&
      _isRunningLikeStatus(_session.status) &&
      _session.hasActiveTurn;

  bool get _hasPendingInterruptRequest =>
      _interruptRequestedTurnId != null &&
      _session.activeTurnId == _interruptRequestedTurnId &&
      _isRunningLikeStatus(_session.status) &&
      _session.hasActiveTurn;

  bool get _showInterruptProgress =>
      _interruptingTurn || _hasPendingInterruptRequest;

  void _syncInterruptRequestState(RemoteSessionModel session) {
    // 中断后仍可能返回同一轮在运行或等审批；轮次变化或离开这些状态才解锁。
    if (_interruptRequestedTurnId == null) {
      return;
    }

    final stillSameTurn = session.activeTurnId == _interruptRequestedTurnId;
    final stillRunning = _isRunningLikeStatus(session.status);
    if (!stillSameTurn || !stillRunning || !session.hasActiveTurn) {
      _interruptRequestedTurnId = null;
    }
  }

  bool get _shouldKeepLiveRefreshing {
    if (_loading || _submittingPrompt || _submittingDecision) {
      return true;
    }

    if (_hasPendingActions) {
      return true;
    }

    return _session.status == 'running' ||
        _session.status == 'starting' ||
        _session.status == 'waiting-approval';
  }

  SessionMascotState get _sessionMascotState {
    if (_hasBlockingActions || _session.status == 'waiting-approval') {
      return SessionMascotState.waiting;
    }

    if (_submittingPrompt ||
        _session.status == 'running' ||
        _session.status == 'starting') {
      return SessionMascotState.working;
    }

    if (_session.status == 'failed' ||
        _session.status == 'cancelled' ||
        _session.resumeStatus == 'missing-thread' ||
        _session.resumeStatus == 'resume-failed' ||
        _providerBindingState == _SessionProviderBindingState.missing ||
        _providerBindingState == _SessionProviderBindingState.disabled ||
        _providerBindingState == _SessionProviderBindingState.unavailable) {
      return SessionMascotState.blocked;
    }

    return SessionMascotState.idle;
  }

  String get _sessionStateHint {
    if (_hasBlockingActions) {
      return AppText.current('先处理底部待办条里的授权或选择项，处理完成后会继续执行。');
    }

    switch (_providerBindingState) {
      case _SessionProviderBindingState.checking:
        return AppText.current('正在确认这个会话绑定的 Provider 配置，历史内容仍可正常查看。');
      case _SessionProviderBindingState.missing:
        return AppText.current('这个会话绑定的 Provider 配置已不存在，当前仅可回看历史。');
      case _SessionProviderBindingState.disabled:
        return AppText.current('这个会话绑定的 Provider 配置已停用，启用后才能继续执行。');
      case _SessionProviderBindingState.unavailable:
        return AppText.current(_providerBindingIssueHint);
      case _SessionProviderBindingState.legacy:
      case _SessionProviderBindingState.available:
        break;
    }

    if (_session.status == 'running' || _session.status == 'starting') {
      if (!_session.hasActiveTurn) {
        return AppText.current('当前轮正在执行，但活动 turn 尚未同步完成，请稍等片刻再操作。');
      }
      if (_providerCapabilities.actions.canSteer) {
        return AppText.current('当前这轮仍在执行中，你可以继续插话补充要求，或直接中断本轮。');
      }
      if (_providerCapabilities.actions.canInterrupt) {
        return AppText.current('当前这轮仍在执行中，这个 Provider 支持中断，但不支持插话。');
      }
      return AppText.current('当前这轮仍在执行中，请等待任务完成。');
    }

    if (_session.resumeStatus == 'missing-thread' ||
        _session.resumeStatus == 'resume-failed') {
      return AppText.current('原会话已经不可恢复，当前只能回看历史；如需继续处理，可以基于这个任务开新会话。');
    }

    if (!_session.isResumable) {
      return AppText.current('这个会话当前仅支持历史回看，暂时不能继续追问。');
    }

    if (!_providerCapabilities.actions.canContinue) {
      return _providerCapabilities.actions.canRebuild
          ? AppText.current('这个 Provider 不支持继续追问，可以按当前配置重建会话。')
          : AppText.current('这个 Provider 不支持继续追问，当前仅可回看历史。');
    }

    return AppText.current('这个会话可以继续追问，接着推进之前的任务。');
  }

  String get _providerBindingIssueLabel => switch (_providerBindingIssue) {
    AgentProviderBindingIssue.network => '局域网连接失败',
    AgentProviderBindingIssue.unauthorized => '登录已失效',
    AgentProviderBindingIssue.forbidden => '权限不足',
    AgentProviderBindingIssue.incompatible => '网关版本不兼容',
    AgentProviderBindingIssue.server => '网关服务异常',
    AgentProviderBindingIssue.invalidData => 'Provider 数据异常',
    AgentProviderBindingIssue.unknown => '配置不可用',
  };

  String get _providerBindingIssueHint => switch (_providerBindingIssue) {
    AgentProviderBindingIssue.network =>
      '暂时无法连接局域网 Gateway，历史内容仍可查看；请检查局域网地址和服务状态后重试。',
    AgentProviderBindingIssue.unauthorized => '局域网 Gateway 拒绝了当前登录凭据，请重新登录后重试。',
    AgentProviderBindingIssue.forbidden =>
      '当前账号没有读取 Provider 配置的权限，请检查 Gateway 账号权限。',
    AgentProviderBindingIssue.incompatible =>
      '当前 Gateway 没有提供兼容的 Provider 接口，请升级 Gateway 后重试。',
    AgentProviderBindingIssue.server =>
      'Gateway 返回了服务错误，历史内容仍可查看；请稍后重试并检查 Gateway 状态。',
    AgentProviderBindingIssue.invalidData =>
      'Gateway 返回的 Provider 配置格式无法识别，请检查 Gateway 与 App 的版本是否匹配。',
    AgentProviderBindingIssue.unknown =>
      '暂时无法确认这个会话的 Provider 配置，历史内容仍可查看，请稍后重试。',
  };

  String get _inputActionLabel =>
      _isSessionRunning ? AppText.current('插话') : AppText.current('发送');

  String? get _permissionModeForRequest {
    if (_session.isAssistant) {
      return null;
    }
    final modes = _providerCapabilities.runtimeConfig.permissionModes;
    if (modes.isEmpty) {
      return null;
    }
    final current = _session.permissionMode?.trim().toLowerCase();
    return modes.contains(current) ? current : modes.first;
  }

  void _openSessionOverviewSheet() {
    final assistantCount = _conversationMessages
        .where((item) => item.isAssistant)
        .length;
    final commandCount = _conversationMessages
        .where((item) => item.isCommand)
        .length;
    final pendingApprovalCount = _approvals
        .where((item) => item.isPending)
        .length;
    final pendingInputCount = _inputRequests
        .where((item) => item.isPending)
        .length;
    final statusColor = _statusColor(context);
    final summaryFuture = _gatewayApi.fetchSessionSummary(
      widget.config,
      _session.id,
    );

    showAppModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (context) => SessionOverviewSheet(
        session: _session,
        workspaceBranch: _workspaceBranch,
        mascotState: _sessionMascotState,
        statusColor: statusColor,
        stateHint: _sessionStateHint,
        modelLabel: _modelLabelText,
        assistantCount: assistantCount,
        commandCount: commandCount,
        pendingApprovalCount: pendingApprovalCount,
        pendingInputCount: pendingInputCount,
        tokenUsage: _tokenUsage,
        summaryFuture: summaryFuture,
        forkingSession: _forkingSession,
        canForkSession:
            _providerBindingAllowsExecution &&
            _providerCapabilities.actions.canRebuild,
        onOpenChanges: () {
          if (mounted) {
            _openWorkspaceFileBrowser(
              initialTab: WorkspaceFileBrowserInitialTab.changes,
            );
          }
        },
        onCopyPrompt: _copyPromptAndGoBack,
        onForkSession: _forkSession,
      ),
    );
  }

  Future<void> _copyPromptAndGoBack() async {
    await Clipboard.setData(ClipboardData(text: _session.prompt));
    if (!mounted) {
      return;
    }

    AppToast.showSuccess(context, context.tr('已复制任务描述，可返回首页新建会话继续处理。'));
  }

  bool get _nativeBranch =>
      _providerBindingAllowsExecution && _providerCapabilities.actions.canFork;

  bool get _handoffBranch =>
      !_session.isAssistant &&
      const {'codex', 'claude-code'}.contains(_session.provider) &&
      (_providerCapabilities.actions.canHandoff ||
          ((_session.providerConfigId == null ||
                  _providerBindingState ==
                      _SessionProviderBindingState.missing) &&
              _catalogHandoff));

  bool get _canBranchSession =>
      !_session.handoffPending &&
      (_nativeBranch || _handoffBranch) &&
      !_forkingSession;

  bool _canBranchMessage(ChatMessageModel message, bool completedAnswer) =>
      _canBranchSession &&
      message.isAssistant &&
      (message.isFinalAnswer || completedAnswer) &&
      message.isComplete &&
      message.turnId?.isNotEmpty == true &&
      message.turnId != _session.activeTurnId;

  Future<void> _branchSession({String? lastTurnId}) async {
    if (!_canBranchSession) return;
    final sourceId = _session.id;
    final namespaceId = widget.namespaceId;
    final connection = widget.config;
    final route = ModalRoute.of(context);
    bool sameConnection() =>
        mounted &&
        widget.namespaceId == namespaceId &&
        widget.config.baseUrl == connection.baseUrl &&
        widget.config.username == connection.username &&
        widget.config.token == connection.token;
    bool isCurrent() =>
        sameConnection() &&
        _session.id == sourceId &&
        route?.isCurrent != false;
    setState(() {
      _forkingSession = true;
      _branchingSession = true;
    });
    try {
      final branch = await branchWithProviderChoice(
        context: context,
        source: _session,
        namespaceId: namespaceId,
        config: widget.config,
        controller: _branchController,
        allowNative: _nativeBranch,
        allowHandoff: _handoffBranch,
        loadCatalog: _readModelCatalog,
        isCurrent: isCurrent,
        lastTurnId: lastTurnId,
      );
      if (branch == null || !sameConnection()) return;
      widget.onSessionChanged?.call(branch);
      // 创建期间用户可以切换聊天；完成后不抢走另一个聊天的阅读位置。
      if (!isCurrent()) return;
      await _openRelatedSession(branch);
    } catch (error) {
      if (!mounted || !isCurrent()) return;
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    } finally {
      if (mounted) {
        setState(() {
          _forkingSession = false;
          _branchingSession = false;
        });
      }
    }
  }

  Future<void> _openRelatedSession(RemoteSessionModel session) async {
    if (widget.onOpenSessionId != null) {
      widget.onOpenSessionId!(session.id);
      return;
    }
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => SessionDetailScreen(
          namespaceId: widget.namespaceId,
          config: widget.config,
          initialSession: session,
          gatewayApi: _gatewayApi,
          onSessionChanged: widget.onSessionChanged,
        ),
      ),
    );
  }

  Future<void> _openBranchSource() async {
    final sourceId = _session.forkedFromSessionId;
    final branchId = _session.id;
    final namespaceId = widget.namespaceId;
    if (sourceId == null) return;
    try {
      final source = await _gatewayApi.fetchSession(widget.config, sourceId);
      if (!mounted ||
          widget.namespaceId != namespaceId ||
          _session.id != branchId) {
        return;
      }
      widget.onSessionChanged?.call(source);
      await _openRelatedSession(source);
    } catch (_) {
      if (mounted &&
          widget.namespaceId == namespaceId &&
          _session.id == branchId) {
        AppToast.show(context, context.tr('原聊天暂时无法打开，当前分支可以继续使用。'));
      }
    }
  }

  Future<void> _forkSession() async {
    if (_forkingSession ||
        !_providerBindingAllowsExecution ||
        !_providerCapabilities.actions.canRebuild) {
      return;
    }

    setState(() {
      _forkingSession = true;
      _errorMessage = null;
    });

    try {
      final runtimeConfig = _filterRuntimeConfigForProvider(
        SessionRuntimeConfigDraft(
          model: _session.modelOverride,
          reasoningEffort: _session.reasoningEffort,
          serviceTier: _session.serviceTier,
          permissionMode: _permissionModeForRequest,
        ),
      );
      final session = await _gatewayApi.forkSession(
        widget.config,
        sessionId: _session.id,
        model: runtimeConfig.model,
        reasoningEffort: runtimeConfig.reasoningEffort,
        serviceTier: runtimeConfig.serviceTier,
        permissionMode: runtimeConfig.permissionMode,
      );
      if (!mounted) {
        return;
      }

      await Navigator.of(context).pushReplacement(
        MaterialPageRoute(
          builder: (context) => SessionDetailScreen(
            namespaceId: widget.namespaceId,
            config: widget.config,
            initialSession: session,
          ),
        ),
      );
    } catch (error) {
      if (!mounted) {
        return;
      }

      final message = error.toString().replaceFirst('Exception: ', '');
      setState(() {
        _errorMessage = message;
      });
      AppToast.showError(context, message);
    } finally {
      if (mounted) {
        setState(() {
          _forkingSession = false;
        });
      }
    }
  }

  Color _statusColor(BuildContext context) {
    final tokens = context.appThemeTokens;
    if (_hasBlockingActions || _session.status == 'waiting-approval') {
      return tokens.warning;
    }

    switch (_session.status) {
      case 'running':
      case 'starting':
        return tokens.accent;
      case 'completed':
        return tokens.success;
      case 'failed':
        return Theme.of(context).colorScheme.error;
      default:
        return tokens.neutral;
    }
  }

  DateTime? get _activeTurnStartedAt {
    final rawValue = _session.lastTurnStartedAt;
    if (rawValue == null || rawValue.trim().isEmpty) {
      return null;
    }

    return DateTime.tryParse(rawValue)?.toUtc();
  }

  String _formatElapsed(Duration duration) {
    final totalSeconds = duration.inSeconds;
    final hours = totalSeconds ~/ 3600;
    final minutes = (totalSeconds % 3600) ~/ 60;
    final seconds = totalSeconds % 60;
    if (hours > 0) {
      return '${hours.toString().padLeft(2, '0')}:'
          '${minutes.toString().padLeft(2, '0')}:'
          '${seconds.toString().padLeft(2, '0')}';
    }

    return '${minutes.toString().padLeft(2, '0')}:'
        '${seconds.toString().padLeft(2, '0')}';
  }

  String _compactPromptPreview(String value) {
    final lines = value
        .split(RegExp(r'\r?\n'))
        .map((line) => line.trim())
        .where((line) => line.isNotEmpty)
        .toList(growable: false);
    if (lines.isEmpty) {
      return value.trim();
    }

    // 第一行过短时拼接下一行，避免标题栏只露出“是的”这类弱信息。
    final firstLine = lines.first;
    final preview = firstLine.runes.length <= 12 && lines.length > 1
        ? '$firstLine · ${lines[1]}'
        : firstLine;
    return preview.replaceAll(RegExp(r'\s+'), ' ').trim();
  }

  SessionConversationTurnEntry? _runningTurnEntry(
    List<SessionConversationEntry> conversationEntries,
  ) {
    if (!_isSessionRunning && _session.status != 'waiting-approval') {
      return null;
    }
    for (final entry in conversationEntries.reversed) {
      if (entry is SessionConversationTurnEntry && entry.isRunning) {
        return entry;
      }
    }
    return null;
  }

  String? _inputElapsedTextAt(
    SessionConversationTurnEntry? entry,
    DateTime now,
  ) {
    final elapsed = entry?.elapsedAt(now);
    return elapsed == null ? null : _formatElapsed(elapsed);
  }

  String get _inputStatusText {
    if (_branchingSession) return AppText.current('正在创建分支');

    if (_hasBlockingActions) {
      return AppText.current('待处理');
    }

    if (_submittingPrompt) {
      return AppText.current('同步中');
    }

    switch (_providerBindingState) {
      case _SessionProviderBindingState.checking:
        return AppText.current('配置检查中');
      case _SessionProviderBindingState.missing:
        return AppText.current('配置缺失');
      case _SessionProviderBindingState.disabled:
        return AppText.current('配置已停用');
      case _SessionProviderBindingState.unavailable:
        return AppText.current(_providerBindingIssueLabel);
      case _SessionProviderBindingState.legacy:
      case _SessionProviderBindingState.available:
        break;
    }

    if (_isSessionRunning) {
      return _session.hasActiveTurn
          ? AppText.current('执行中')
          : AppText.current('同步中');
    }

    if (_session.status == 'failed') {
      return AppText.current('已阻塞');
    }

    if (_session.resumeStatus == 'missing-thread' ||
        _session.resumeStatus == 'resume-failed') {
      return AppText.current('回看中');
    }

    if (!_session.isResumable) {
      return AppText.current('回看中');
    }

    return AppText.current('空闲中');
  }

  String get _modelLabelText {
    final modelLabel = _session.effectiveModelLabel.trim();
    if (modelLabel.isNotEmpty) {
      return compactModelLabel(modelLabel);
    }

    return AppText.current('模型同步中');
  }

  bool get _supportsAnyRuntimeConfig {
    final runtime = _providerCapabilities.runtimeConfig;
    return runtime.model ||
        runtime.reasoningEffort ||
        runtime.serviceTier ||
        runtime.permissionModes.isNotEmpty;
  }

  SessionRuntimeConfigDraft _filterRuntimeConfigForProvider(
    SessionRuntimeConfigDraft config,
  ) {
    final runtime = _providerCapabilities.runtimeConfig;
    final permissionMode = config.permissionMode?.trim().toLowerCase();
    return SessionRuntimeConfigDraft(
      model: runtime.model ? config.model : null,
      reasoningEffort: runtime.reasoningEffort ? config.reasoningEffort : null,
      serviceTier: runtime.serviceTier ? config.serviceTier : null,
      permissionMode: _session.isAssistant || runtime.permissionModes.isEmpty
          ? null
          : runtime.permissionModes.contains(permissionMode)
          ? permissionMode
          : runtime.permissionModes.first,
    );
  }

  Future<void> _openRuntimeConfigSheet() async {
    if (_updatingRuntimeConfig ||
        _forkingSession ||
        !_providerBindingAllowsExecution ||
        !_supportsAnyRuntimeConfig ||
        (!_providerCapabilities.actions.canUpdateRuntimeConfig &&
            !_providerCapabilities.actions.canRebuild)) {
      return;
    }

    final result = await showSessionRuntimeConfigSheet(
      context: context,
      initialConfig: SessionRuntimeConfigDraft(
        model: _session.modelOverride ?? _session.modelLabel,
        reasoningEffort: _session.reasoningEffort,
        serviceTier: _session.serviceTier,
        permissionMode: _session.permissionMode,
      ),
      provider: _session.provider,
      loadAvailableModels: () => _loadRuntimeModelOptions(
        _session.provider,
        providerConfigId: _session.providerConfigId,
      ),
      loadProviderCatalog: () => _loadRuntimeModelProvider(
        _session.provider,
        providerConfigId: _session.providerConfigId,
      ),
      title: context.tr('会话运行配置'),
      primaryLabel: _providerCapabilities.actions.canUpdateRuntimeConfig
          ? context.trCompact('应用到后续轮次')
          : null,
      secondaryLabel: _providerCapabilities.actions.canRebuild
          ? context.trCompact('按此配置重建')
          : null,
      capabilities: _providerCapabilities,
      preservePermissionMode:
          !_session.isAssistant &&
          _providerCapabilities.runtimeConfig.permissionModes.isNotEmpty,
    );
    if (result == null || !mounted) {
      return;
    }

    if (result.action == SessionRuntimeConfigAction.rebuild) {
      await _rebuildSessionWithConfig(result.config);
      return;
    }

    await _updateRuntimeConfig(result.config);
  }

  Future<void> _openMemoryModeSheet() async {
    if (_session.isAssistant ||
        !_providerCapabilities.features.memory ||
        _updatingMemoryMode) {
      return;
    }
    final enabled = await showSessionMemoryModeSheet(
      context: context,
      enabled: _session.memoryMode == 'enabled',
    );
    if (enabled == null || !mounted) {
      return;
    }

    setState(() {
      _updatingMemoryMode = true;
      _errorMessage = null;
    });
    try {
      final session = await _gatewayApi.updateSessionMemoryMode(
        widget.config,
        sessionId: _session.id,
        enabled: enabled,
      );
      if (!mounted) return;
      final nextSession = reconcileRemoteSessionSnapshot(_session, session);
      setState(() => _session = nextSession);
      _inputRequestController.updateSessionStatus(_session.status);
      widget.onSessionChanged?.call(nextSession);
      widget.onSessionInteraction?.call();
      AppToast.showSuccess(context, context.tr('会话记忆设置已更新。'));
    } catch (error) {
      if (!mounted) return;
      final message = error.toString().replaceFirst('Exception: ', '');
      setState(() => _errorMessage = message);
      AppToast.showError(context, message);
    } finally {
      if (mounted) setState(() => _updatingMemoryMode = false);
    }
  }

  Future<List<RuntimeModelOptionModel>> _loadRuntimeModelOptions(
    String provider, {
    String? providerConfigId,
    bool forceRefresh = false,
  }) async {
    final selected = await _loadRuntimeModelProvider(
      provider,
      providerConfigId: providerConfigId,
      forceRefresh: forceRefresh,
    );
    return selected?.models ?? const [];
  }

  Future<RuntimeModelProviderModel?> _loadRuntimeModelProvider(
    String provider, {
    String? providerConfigId,
    bool forceRefresh = false,
  }) async {
    final catalog = await _readModelCatalog(forceRefresh: forceRefresh);
    final selected = catalog.providerConfig(
      providerConfigId,
      fallbackProvider: provider,
    );
    if (mounted &&
        selected != null &&
        provider == _session.provider &&
        (providerConfigId?.trim() ?? '') ==
            (_session.providerConfigId?.trim() ?? '')) {
      setState(() => _providerCapabilities = selected.capabilities);
    }
    return selected;
  }

  Future<RuntimeModelCatalogModel> _readModelCatalog({
    bool forceRefresh = false,
  }) {
    final useRepositoryCache =
        widget.gatewayApi == null || widget.agentProviderRepository != null;
    if (!forceRefresh) {
      final now = DateTime.now();
      if (_modelCatalog != null &&
          now.difference(_modelCatalogStarted!) < const Duration(seconds: 30)) {
        return _modelCatalog!;
      }
    }
    _modelCatalogStarted = DateTime.now();
    final request = _modelCatalog = useRepositoryCache
        ? _agentProviderRepository.loadModelCatalog(
            widget.config,
            forceRefresh: forceRefresh,
          )
        : _gatewayApi.fetchRuntimeModels(widget.config);
    request.then<void>(
      (catalog) {
        if (!mounted || !identical(_modelCatalog, request)) return;
        final supported = catalog.providers.any(
          (p) => p.capabilities.actions.canHandoff,
        );
        if (_catalogHandoff != supported) {
          setState(() => _catalogHandoff = supported);
        }
      },
      onError: (Object _, StackTrace _) {
        if (identical(_modelCatalog, request)) _modelCatalog = null;
      },
    );
    return request;
  }

  Future<void> _updateRuntimeConfig(
    SessionRuntimeConfigDraft config, {
    bool showConfirmation = true,
    String? confirmationMessage,
  }) async {
    if (!_providerBindingAllowsExecution ||
        !_providerCapabilities.actions.canUpdateRuntimeConfig) {
      return;
    }
    final filteredConfig = _filterRuntimeConfigForProvider(config);
    setState(() {
      _updatingRuntimeConfig = true;
      _errorMessage = null;
    });

    try {
      final session = await _gatewayApi.updateSessionRuntimeConfig(
        widget.config,
        sessionId: _session.id,
        model: filteredConfig.model,
        reasoningEffort: filteredConfig.reasoningEffort,
        serviceTier: filteredConfig.serviceTier,
        permissionMode: filteredConfig.permissionMode,
      );
      if (!mounted) {
        return;
      }

      final nextSession = reconcileRemoteSessionSnapshot(_session, session);
      setState(() {
        _session = nextSession;
        _inputRequestController.updateSessionStatus(_session.status);
      });
      widget.onSessionChanged?.call(nextSession);
      _syncProviderBindingStateForSession(nextSession);
      widget.onSessionInteraction?.call();
      if (showConfirmation || _session.provider == 'pi-agent') {
        AppToast.showSuccess(
          context,
          confirmationMessage ??
              context.tr(
                _session.provider == 'pi-agent'
                    ? '已保存，下次继续对话时生效；当前任务不变。'
                    : '已更新后续轮次运行配置。',
              ),
        );
      }
    } catch (error) {
      if (!mounted) {
        return;
      }

      final message = error.toString().replaceFirst('Exception: ', '');
      setState(() {
        _errorMessage = message;
      });
      AppToast.showError(context, message);
    } finally {
      if (mounted) {
        setState(() {
          _updatingRuntimeConfig = false;
        });
      }
    }
  }

  Future<void> _rebuildSessionWithConfig(
    SessionRuntimeConfigDraft config,
  ) async {
    if (_forkingSession ||
        !_providerBindingAllowsExecution ||
        !_providerCapabilities.actions.canRebuild) {
      return;
    }
    final filteredConfig = _filterRuntimeConfigForProvider(config);

    setState(() {
      _forkingSession = true;
      _errorMessage = null;
    });

    try {
      final session = await _gatewayApi.forkSession(
        widget.config,
        sessionId: _session.id,
        model: filteredConfig.model,
        reasoningEffort: filteredConfig.reasoningEffort,
        clearReasoningEffort: filteredConfig.reasoningEffort == null,
        serviceTier: filteredConfig.serviceTier,
        permissionMode: filteredConfig.permissionMode,
      );
      if (!mounted) {
        return;
      }

      await Navigator.of(context).pushReplacement(
        MaterialPageRoute(
          builder: (context) => SessionDetailScreen(
            namespaceId: widget.namespaceId,
            config: widget.config,
            initialSession: session,
          ),
        ),
      );
    } catch (error) {
      if (!mounted) {
        return;
      }

      final message = error.toString().replaceFirst('Exception: ', '');
      setState(() {
        _errorMessage = message;
      });
      AppToast.showError(context, message);
    } finally {
      if (mounted) {
        setState(() {
          _forkingSession = false;
        });
      }
    }
  }

  Future<void> _openWorkspaceFileBrowser({
    WorkspaceFileBrowserInitialTab initialTab =
        WorkspaceFileBrowserInitialTab.files,
  }) async {
    if (_session.isAssistant) {
      return;
    }
    final reference = await Navigator.of(context)
        .push<WorkspaceFileReferenceModel>(
          MaterialPageRoute(
            builder: (context) => WorkspaceFileBrowserScreen(
              config: widget.config,
              sessionId: _session.id,
              workspacePath: _session.workspacePath,
              initialTab: initialTab,
            ),
          ),
        );
    if (!mounted) {
      return;
    }
    unawaited(_refreshWorkspaceBranch(force: true));
    if (reference == null) {
      return;
    }
    _acceptWorkspaceFileReference(reference);
  }

  Future<void> _openTurnFileUndo(String turnId) async {
    if (_turnUndoDialogOpen ||
        _session.isAssistant ||
        _isRunningLikeStatus(_session.status)) {
      return;
    }
    _turnUndoDialogOpen = true;
    final sessionId = _session.id;
    final config = widget.config;
    try {
      final result = await showSessionTurnUndoDialog(
        context,
        load: () => _gatewayApi.fetchTurnFileUndo(
          config,
          sessionId: sessionId,
          turnId: turnId,
        ),
        execute: (request) => _gatewayApi.executeTurnFileUndo(
          config,
          sessionId: sessionId,
          turnId: turnId,
          request: request,
        ),
      );
      if (!mounted || result == null || _session.id != sessionId) return;
      // 只更新按钮状态，不刷新会话列表或移动用户正在阅读的位置。
      setState(() {
        if (result.state == 'undone') {
          _undoneFileTurns.add(turnId);
          if (_undoneFileTurns.length > 128) {
            _undoneFileTurns.remove(_undoneFileTurns.first);
          }
        } else if (result.state == 'ready') {
          _undoneFileTurns.remove(turnId);
        }
      });
    } finally {
      _turnUndoDialogOpen = false;
    }
  }

  Future<void> _openTurnFileDiff(SessionChangedFileModel file) async {
    if (_session.isAssistant) {
      return;
    }
    final reference = await Navigator.of(context)
        .push<WorkspaceFileReferenceModel>(
          MaterialPageRoute(
            builder: (context) => SessionFileDiffScreen(
              config: widget.config,
              sessionId: _session.id,
              workspacePath: _session.workspacePath,
              file: file,
              gatewayApi: _gatewayApi,
            ),
          ),
        );
    if (!mounted) {
      return;
    }
    unawaited(_refreshWorkspaceBranch(force: true));
    if (reference == null) {
      return;
    }
    _acceptWorkspaceFileReference(reference);
  }

  void _acceptWorkspaceFileReference(WorkspaceFileReferenceModel reference) {
    if (_pendingWorkspaceFileRefs.any((item) => item.path == reference.path)) {
      return;
    }
    if (_pendingWorkspaceFileRefs.length >= 5) {
      AppToast.show(context, context.tr('单轮最多引用 5 个工作区文件。'));
      return;
    }
    setState(() {
      _pendingWorkspaceFileRefs = [..._pendingWorkspaceFileRefs, reference];
      _errorMessage = null;
    });
  }

  void _handleForegroundApprovalAlert(
    ApprovalRequestModel approval,
    String timestamp,
  ) {
    if (!_foregroundApprovalAlertService.shouldAlert(approval)) {
      return;
    }

    if (!_isRouteVisible) {
      return;
    }

    _foregroundApprovalAlertService.markAlerted(
      approval.id,
      sessionId: approval.sessionId,
    );

    final alertMessages = _messageMapper.applyEvent(
      currentMessages: const [],
      event: GatewayEvent(
        type: 'session-output',
        sessionId: _session.id,
        timestamp: timestamp,
        payload: {
          'eventType': 'foreground/approval-alert',
          'jsonPayload': {
            'summary': approval.summary,
            'reason': approval.reason,
          },
        },
      ),
    );
    _conversationStore.appendOptimisticMessages(alertMessages);
    setState(() {});
    _handleMessageListUpdated();

    final alertMessage = _foregroundApprovalAlertService.buildMessage(
      sessionTitle: _session.displayTitle,
      approval: approval,
    );
    AppToast.show(context, alertMessage);
  }

  bool get _isRouteVisible => ModalRoute.of(context)?.isCurrent ?? true;

  Future<void> _resolveApproval(
    ApprovalRequestModel approval,
    String decision,
  ) async {
    // 弹层打开后请求可能已被其他客户端处理，提交前以最新状态再次校验。
    final current = _approvals
        .where((item) => item.id == approval.id)
        .firstOrNull;
    if (_submittingDecision ||
        current == null ||
        !current.canResolve(decision)) {
      return;
    }
    setState(() {
      _submittingDecision = true;
      _errorMessage = null;
      _pendingSheetError = null;
    });
    _notifyPendingSheetChanged();

    try {
      final updatedApproval = await _gatewayApi.resolveApproval(
        widget.config,
        sessionId: widget.initialSession.id,
        approvalId: approval.id,
        decision: decision,
        note: decision,
      );
      setState(() {
        _approvals = SessionDetailStateReducer.mergeApproval(
          _approvals,
          updatedApproval,
        );
        _pendingSheetError = null;
      });
      _notifyPendingSheetChanged();
      widget.onSessionInteraction?.call();
      _scheduleLiveRefreshNow();
      if (mounted && !_approvals.any((item) => item.isPending)) {
        _closePendingSheetIfOpen();
      }
    } catch (error) {
      final message = error.toString().replaceFirst('Exception: ', '');
      setState(() {
        _errorMessage = message;
        _pendingSheetError = message;
      });
      _notifyPendingSheetChanged();
      await _refreshLiveState();
      if (!mounted) {
        return;
      }
      final stillPending = _approvals.any(
        (item) => item.id == approval.id && item.isPending,
      );
      if (!stillPending && !_approvals.any((item) => item.isPending)) {
        _closePendingSheetIfOpen();
      } else {
        _notifyPendingSheetChanged();
      }
    } finally {
      if (mounted) {
        setState(() {
          _submittingDecision = false;
        });
        _notifyPendingSheetChanged();
      }
    }
  }

  Future<InputRequestModel> _resolveInputRequest(
    InputRequestModel request,
    InputAnswerSubmission answers,
  ) async {
    try {
      final updated = await _gatewayApi.resolveInputRequest(
        widget.config,
        sessionId: request.sessionId,
        requestId: request.id,
        answers: answers.answers,
        submissionId: answers.submissionId,
        skippedQuestionIds: answers.skippedQuestionIds,
        continueAfterTurn: request.canContinue,
        cancel: answers.cancel,
      );
      if (!mounted) return updated;
      _inputRequestController.updateRequests([updated]);
      setState(() {
        _inputRequests = SessionDetailStateReducer.mergeInputRequest(
          _inputRequests,
          updated,
        );
      });
      widget.onSessionInteraction?.call();
      _scheduleLiveRefreshNow();
      return updated;
    } catch (_) {
      // HTTP 回包可能丢失，先校准状态；表单保留草稿及提交标识，不自动重发。
      if (mounted) _scheduleLiveRefreshNow();
      rethrow;
    }
  }

  void _openInputRequest(InputRequestModel request) {
    if (_inputSheetOpen) return;
    _inputSheetOpen = true;
    _inputRequestController.updateSessionStatus(_session.status);
    unawaited(
      showAppModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        builder: (_) => InputRequestBottomSheet(
          request: request,
          controller: _inputRequestController,
          onSubmit: _resolveInputRequest,
        ),
      ).whenComplete(() => _inputSheetOpen = false),
    );
  }

  Future<void> _pickAttachments() async {
    if (_pickingAttachment || _submittingPrompt) {
      return;
    }

    setState(() {
      _pickingAttachment = true;
      _errorMessage = null;
    });

    try {
      final imageOnly = _session.isAssistant;
      final result = await FilePicker.platform.pickFiles(
        allowMultiple: true,
        type: imageOnly ? FileType.image : FileType.any,
      );
      if (result == null) {
        return;
      }
      if (!mounted) {
        return;
      }

      final nextAttachments = [..._pendingAttachments];
      var ignoredForLimit = 0;
      var ignoredUnsupported = 0;
      for (final file in result.files) {
        if (nextAttachments.length >= 5) {
          ignoredForLimit += 1;
          continue;
        }
        if (imageOnly && !isSupportedSessionImageAttachment(file.name)) {
          ignoredUnsupported += 1;
          continue;
        }

        final path = file.path;
        if (path == null || path.trim().isEmpty) {
          continue;
        }

        nextAttachments.add(
          PendingSessionAttachmentModel(
            name: file.name,
            path: path,
            size: file.size,
          ),
        );
      }

      setState(() {
        _pendingAttachments = nextAttachments;
        if (ignoredUnsupported > 0) {
          _errorMessage = context.tr('日常助手仅支持 png、jpg、jpeg、gif 和 webp 图片。');
        } else if (ignoredForLimit > 0) {
          _errorMessage = context.tr('单轮最多上传 5 个附件，超出的文件已忽略。');
        }
      });
    } catch (error) {
      if (mounted) {
        setState(() {
          _errorMessage = error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _pickingAttachment = false;
        });
      }
    }
  }

  Future<void> _openSessionActionSheet() async {
    FocusManager.instance.primaryFocus?.unfocus();

    final action = await showAppModalBottomSheet<SessionDetailAction>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (context) => SessionActionSheet(
        supportsBranch:
            !_session.handoffPending &&
            (_providerCapabilities.actions.canFork || _handoffBranch),
        canBranch: _canBranchSession,
        branching: _forkingSession,
        hasBranchSource: _session.isBranch,
        canConfigureModel:
            _providerBindingAllowsExecution &&
            _supportsAnyRuntimeConfig &&
            (_providerCapabilities.actions.canUpdateRuntimeConfig ||
                _providerCapabilities.actions.canRebuild) &&
            !_updatingRuntimeConfig &&
            !_forkingSession,
        supportsMemory:
            !_session.isAssistant && _providerCapabilities.features.memory,
        canConfigureMemory: !_updatingMemoryMode,
        showFileChanges: !_session.isAssistant,
      ),
    );

    if (!mounted || action == null) {
      return;
    }

    switch (action) {
      case SessionDetailAction.branch:
        await _branchSession();
      case SessionDetailAction.branchSource:
        await _openBranchSource();
      case SessionDetailAction.runtimeConfig:
        await _openRuntimeConfigSheet();
      case SessionDetailAction.memoryMode:
        await _openMemoryModeSheet();
      case SessionDetailAction.overview:
        _openSessionOverviewSheet();
      case SessionDetailAction.fileChanges:
        await _openWorkspaceFileBrowser(
          initialTab: WorkspaceFileBrowserInitialTab.changes,
        );
      case SessionDetailAction.diagnostics:
        _openEventInspectorSheet();
    }
  }

  Future<void> _openSessionAddSheet() async {
    FocusManager.instance.primaryFocus?.unfocus();

    final action = await showAppModalBottomSheet<SessionAddAction>(
      context: context,
      showDragHandle: true,
      builder: (context) => SessionAddSheet(
        canAttach:
            _canSubmitFollowUp && !_pickingAttachment && !_submittingPrompt,
        showWorkspaceReference: !_session.isAssistant,
        imageOnly: _session.isAssistant,
      ),
    );

    if (!mounted || action == null) {
      return;
    }

    switch (action) {
      case SessionAddAction.workspaceReference:
        if (!_session.isAssistant) {
          await _openWorkspaceFileReferenceSheet();
        }
      case SessionAddAction.localAttachment:
        await _pickAttachments();
    }
  }

  void _openMessageSearch() {
    if (_messageSearchActive) {
      return;
    }
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      _messageSearchActive = true;
    });
  }

  Future<bool> _syncOlderMessageSearch() async {
    await _handleMessageListTopRefresh();
    return _conversationState.canLoadOlder;
  }

  void _closeMessageSearch() {
    if (!_messageSearchActive) {
      return;
    }
    setState(() {
      _messageSearchActive = false;
    });
  }

  Future<void> _jumpToSearchHit(SessionMessageSearchHit hit) async {
    if (!mounted) return;
    _positionController.pauseForUserReading();
    setState(() => _searchTargetTimestamp = hit.timestamp);
    _searchHighlightTimer?.cancel();
    _searchHighlightTimer = Timer(const Duration(seconds: 4), () {
      if (mounted && _searchTargetTimestamp == hit.timestamp) {
        setState(() => _searchTargetTimestamp = null);
      }
    });
    // 结果已经存在于 Store，搜索只定位，不读磁盘或重新维护消息窗口。
    await WidgetsBinding.instance.endOfFrame;
    if (mounted) _positionController.revealSearchResult(_searchTargetKey);
  }

  Future<void> _openWorkspaceFileReferenceSheet() async {
    if (_session.isAssistant) {
      return;
    }
    final selected =
        await showAppModalBottomSheet<List<WorkspaceFileReferenceModel>>(
          context: context,
          isScrollControlled: true,
          showDragHandle: true,
          builder: (context) => WorkspaceFileReferenceSheet(
            config: widget.config,
            workspacePath: _session.workspacePath,
            initialSelection: _pendingWorkspaceFileRefs,
            gatewayApi: _gatewayApi,
          ),
        );

    if (!mounted || selected == null) {
      return;
    }

    setState(() {
      _pendingWorkspaceFileRefs = selected;
      _errorMessage = null;
    });
  }

  void _removePendingAttachment(int index) {
    if (index < 0 || index >= _pendingAttachments.length || _submittingPrompt) {
      return;
    }

    setState(() {
      _pendingAttachments = [
        ..._pendingAttachments.take(index),
        ..._pendingAttachments.skip(index + 1),
      ];
    });
  }

  void _removePendingWorkspaceFileRef(int index) {
    if (index < 0 ||
        index >= _pendingWorkspaceFileRefs.length ||
        _submittingPrompt) {
      return;
    }

    setState(() {
      _pendingWorkspaceFileRefs = [
        ..._pendingWorkspaceFileRefs.take(index),
        ..._pendingWorkspaceFileRefs.skip(index + 1),
      ];
    });
  }

  Future<void> _submitFollowUp() async {
    await _followUpSubmissionGate.run(_submitFollowUpOnce);
  }

  Future<void> _submitFollowUpOnce() async {
    final prompt = _followUpController.text.trim();
    if (prompt.isEmpty || !_canSubmitFollowUp) {
      return;
    }

    if (_isNewSessionCommand(prompt)) {
      await _createSessionFromSlashCommand(prompt);
      return;
    }

    final isSteering = _isSessionRunning;
    final pendingAttachments = [..._pendingAttachments];
    final pendingWorkspaceFileRefs = _session.isAssistant
        ? const <WorkspaceFileReferenceModel>[]
        : [..._pendingWorkspaceFileRefs];
    widget.onSessionInteraction?.call();

    setState(() {
      _submittingPrompt = true;
      _errorMessage = null;
    });

    String? submittedPromptMessageId;
    try {
      final uploadedAttachments = pendingAttachments.isEmpty
          ? const <SessionAttachmentModel>[]
          : await _gatewayApi.uploadSessionAttachments(
              widget.config,
              sessionId: widget.initialSession.id,
              files: pendingAttachments,
            );

      if (!mounted) {
        return;
      }

      setState(() {
        // 两页快照包含旧记录，不能仅按“继续”等文本确认新请求。
        // 捕获 Gateway 已观测尾部，不用手机时间，避免两端时钟偏差。
        final observedAt = DateTime.tryParse(
          _events.lastOrNull?.timestamp ?? '',
        );
        final confirmedAt = DateTime.tryParse(
          _conversationState.latestEventCursor ?? '',
        );
        _pendingSubmissionEventWatermark =
            observedAt == null ||
                (confirmedAt != null && confirmedAt.isAfter(observedAt))
            ? confirmedAt
            : observedAt;
        _pendingSubmissionEventWatermark ??= DateTime.tryParse(
          _session.lastUpdatedAt,
        );
        final timestamp = DateTime.now().toIso8601String();
        _pendingPromptMessageId =
            'pending-user-${DateTime.now().microsecondsSinceEpoch}';
        _pendingPromptText = prompt;
        _pendingWorkingMessageId =
            'pending-working-${DateTime.now().microsecondsSinceEpoch}';
        _conversationStore.appendOptimisticMessages([
          buildPendingUserMessage(
            id: _pendingPromptMessageId!,
            prompt: prompt,
            timestamp: timestamp,
            attachments: uploadedAttachments,
            workspaceFileRefs: pendingWorkspaceFileRefs,
          ),
          ChatMessageModel(
            id: _pendingWorkingMessageId!,
            type: 'system',
            text: isSteering
                ? AppText.providerSteeringMessage(_session.providerLabel)
                : AppText.current('Working...\n正在发起新一轮需求。'),
            timestamp: DateTime.now().toIso8601String(),
            isComplete: false,
            isPendingSteering: isSteering,
          ),
        ]);
      });
      submittedPromptMessageId = _pendingPromptMessageId;
      _syncTurnElapsedTimer();
      final pendingPromptMessageId = _pendingPromptMessageId;
      _positionController.followSubmittedMessage(
        () => pendingPromptMessageId == null
            ? null
            : _conversationMessageKeys[pendingPromptMessageId],
      );
      _syncLiveRefreshState(forceStart: !_socketConnected);
      unawaited(_syncWakelockState());

      final updatedSession = isSteering
          ? await _gatewayApi.steerSession(
              widget.config,
              sessionId: widget.initialSession.id,
              prompt: prompt,
              clientUserMessageId: _pendingPromptMessageId,
              deliveryMode: _session.provider == 'pi-agent' ? 'steer' : null,
              attachments: uploadedAttachments,
              workspaceFileRefs: pendingWorkspaceFileRefs,
            )
          : await _gatewayApi.continueSession(
              widget.config,
              sessionId: widget.initialSession.id,
              prompt: prompt,
              attachments: uploadedAttachments,
              workspaceFileRefs: pendingWorkspaceFileRefs,
              model: _session.modelOverride,
              reasoningEffort: _session.reasoningEffort,
              serviceTier: _session.serviceTier,
              permissionMode: _permissionModeForRequest,
            );
      if (!mounted) return;
      if (_followUpController.text.trim() == prompt) {
        _followUpController.clear();
      }
      final nextSession = reconcileRemoteSessionSnapshot(
        _session,
        updatedSession,
      );
      final acceptedSteeringMessageId = isSteering
          ? _pendingWorkingMessageId
          : null;
      if (acceptedSteeringMessageId != null) {
        // Gateway 已确认 turn/steer 后，请求已经进入活动轮次。此时只保留
        // 乐观用户消息等待权威事件去重，不能继续显示成“排队/发送中”。
        _conversationStore.removeOptimisticMessage(acceptedSteeringMessageId);
      }
      setState(() {
        _session = nextSession;
        _inputRequestController.updateSessionStatus(_session.status);
        _pendingAttachments = const [];
        _pendingWorkspaceFileRefs = const [];
        if (_pendingWorkingMessageId == acceptedSteeringMessageId) {
          _pendingWorkingMessageId = null;
        }
      });
      widget.onSessionChanged?.call(nextSession);
      _syncProviderBindingStateForSession(nextSession);
      _syncTurnElapsedTimer();
      _scheduleLiveRefreshNow();
      unawaited(_syncWakelockState());
    } catch (error) {
      if (!mounted) {
        return;
      }
      final apiError = error is GatewayApiException ? error : null;
      // 502 可能只是响应链路失败。清除 pending 关联前先核对权威用户事件，
      // 让晚到的接收记录仍能匹配本次提交；明确业务拒绝不进入确认流程。
      final acceptedWithoutResponse =
          submittedPromptMessageId != null &&
          await recoverSessionSubmission(
            error: error,
            isConfirmed: () => mounted && _pendingPromptMessageId == null,
            reconcileEvents: () => _scheduleSessionSync(
              const SessionSyncRequest(events: true),
              force: true,
            ),
          );
      if (!mounted) return;
      if (acceptedWithoutResponse &&
          _followUpController.text.trim() == prompt) {
        _followUpController.clear();
      }
      RemoteSessionModel? reconciledErrorSession;
      _conversationStore.removeOptimisticMessage(_pendingPromptMessageId ?? '');
      _conversationStore.removeOptimisticMessage(
        _pendingWorkingMessageId ?? '',
      );
      setState(() {
        final authoritativeSession = apiError?.session;
        if (authoritativeSession != null) {
          final nextSession = reconcileRemoteSessionSnapshot(
            _session,
            authoritativeSession,
          );
          _syncInterruptRequestState(nextSession);
          _session = nextSession;
          _inputRequestController.updateSessionStatus(_session.status);
          reconciledErrorSession = nextSession;
        }
        _pendingPromptMessageId = null;
        _pendingPromptText = null;
        _pendingWorkingMessageId = null;
        if (acceptedWithoutResponse) {
          _pendingAttachments = const [];
          _pendingWorkspaceFileRefs = const [];
        }
        _errorMessage = acceptedWithoutResponse
            ? null
            : _friendlyErrorMessage(error);
      });
      if (reconciledErrorSession case final session?) {
        widget.onSessionChanged?.call(session);
      }
      // mutation 的响应可能丢失，但 Gateway 已经进入 starting/running。
      // 失败边界只对账当前 session，并等待旧的全量刷新结束，避免旧快照覆盖新状态。
      await _reconcileSessionAfterSubmissionFailure();
    } finally {
      if (mounted) {
        setState(() {
          _submittingPrompt = false;
        });
      }
      _syncLiveRefreshState();
      _syncTurnElapsedTimer();
      unawaited(_syncWakelockState());
    }
  }

  Future<void> _interruptCurrentTurn() async {
    if (!_canInterruptTurn) {
      return;
    }

    final requestedTurnId = _session.activeTurnId;
    final interruptMessage = ChatMessageModel(
      id: 'interrupt-${DateTime.now().microsecondsSinceEpoch}',
      type: 'system',
      text: AppText.current('正在终止当前轮次...\n已发送中断请求，请等待当前 turn 结束。'),
      timestamp: DateTime.now().toIso8601String(),
      isComplete: false,
    );
    _conversationStore.appendOptimisticMessage(interruptMessage);
    setState(() {
      _interruptingTurn = true;
      _interruptRequestedTurnId = requestedTurnId;
      _errorMessage = null;
    });
    widget.onSessionInteraction?.call();
    _handleMessageListUpdated(forceScrollToBottom: true);
    _syncLiveRefreshState(forceStart: !_socketConnected);
    unawaited(_syncWakelockState());

    try {
      final updatedSession = await _gatewayApi.interruptSession(
        widget.config,
        sessionId: widget.initialSession.id,
      );
      if (!mounted) {
        return;
      }

      final nextSession = reconcileRemoteSessionSnapshot(
        _session,
        updatedSession,
      );
      setState(() {
        _syncInterruptRequestState(nextSession);
        _session = nextSession;
        _inputRequestController.updateSessionStatus(_session.status);
      });
      widget.onSessionChanged?.call(nextSession);
      _syncTurnElapsedTimer();
      _syncLiveRefreshState(forceStart: !_socketConnected);
      unawaited(_syncWakelockState());
    } catch (error) {
      if (!mounted) {
        return;
      }

      final message = _friendlyErrorMessage(error);
      final reconciledTerminal = await _reconcileSessionAfterInterruptFailure();
      if (!mounted) {
        return;
      }
      setState(() {
        _interruptRequestedTurnId = null;
        _errorMessage = reconciledTerminal ? null : message;
      });
    } finally {
      if (mounted) {
        setState(() {
          _interruptingTurn = false;
        });
      }
      _syncTurnElapsedTimer();
      unawaited(_syncWakelockState());
    }
  }

  void _scheduleLiveRefreshNow() {
    // HTTP ACK 与 WS 互不保证顺序；提交后只校准两页，不等待新输出才确认插话。
    unawaited(_refreshLiveState(force: true));
  }

  bool _isNewSessionCommand(String prompt) {
    return prompt == '/new' || prompt.startsWith('/new ');
  }

  Future<void> _createSessionFromSlashCommand(String prompt) async {
    final nextPrompt = prompt.length > 4 ? prompt.substring(4).trim() : null;
    if (_pendingAttachments.isNotEmpty ||
        _pendingWorkspaceFileRefs.isNotEmpty) {
      setState(() {
        _errorMessage = AppText.current('/new 暂不支持携带附件或引用文件，请先移除后再新建会话。');
      });
      return;
    }

    if (_forkingSession) {
      return;
    }

    setState(() {
      _forkingSession = true;
      _submittingPrompt = true;
      _errorMessage = null;
    });

    try {
      final session = await _gatewayApi.forkSession(
        widget.config,
        sessionId: _session.id,
        prompt: nextPrompt,
        model: _session.modelOverride,
        reasoningEffort: _session.reasoningEffort,
        serviceTier: _session.serviceTier,
        permissionMode: _permissionModeForRequest,
      );
      _followUpController.clear();
      if (!mounted) {
        return;
      }

      await Navigator.of(context).pushReplacement(
        MaterialPageRoute(
          builder: (context) => SessionDetailScreen(
            namespaceId: widget.namespaceId,
            config: widget.config,
            initialSession: session,
          ),
        ),
      );
    } catch (error) {
      if (!mounted) {
        return;
      }

      final message = error.toString().replaceFirst('Exception: ', '');
      setState(() {
        _errorMessage = message;
      });
      AppToast.showError(context, message);
    } finally {
      if (mounted) {
        setState(() {
          _forkingSession = false;
          _submittingPrompt = false;
        });
      }
    }
  }

  void _syncLiveRefreshState({bool forceStart = false}) {
    if (!mounted) {
      return;
    }

    if (_appLifecycleState != AppLifecycleState.resumed ||
        _loading ||
        _socketConnected ||
        !_shouldKeepLiveRefreshing) {
      _liveRefreshTimer?.cancel();
      _liveRefreshTimer = null;
      if (_socketConnected) {
        _httpFallbackAttempt = 0;
      }
      return;
    }

    if (forceStart) {
      _liveRefreshTimer?.cancel();
      _liveRefreshTimer = null;
      _httpFallbackAttempt = 0;
    }

    // 对账尚未完成时不安排下一轮，完成后的 finally 会按最新连接状态续排。
    // 即使前台再次恢复，也不能让计时器与在途请求重叠。
    if (_refreshingLiveState) {
      return;
    }
    if (_liveRefreshTimer != null) {
      return;
    }

    final delay = sessionHttpFallbackDelay(_httpFallbackAttempt);
    _liveRefreshTimer = Timer(delay, () {
      _liveRefreshTimer = null;
      if (!mounted ||
          _appLifecycleState != AppLifecycleState.resumed ||
          _socketConnected ||
          !_shouldKeepLiveRefreshing) {
        return;
      }
      if (_httpFallbackAttempt < sessionHttpFallbackDelays.length - 1) {
        _httpFallbackAttempt += 1;
      }
      unawaited(_refreshLiveState());
    });
  }

  bool _isTerminalStatus(String status) {
    return status == 'completed' || status == 'failed' || status == 'cancelled';
  }

  String? _completeFinalAgentMessageTurnId(GatewayEvent event) {
    if (event.payload?['eventType'] != 'item/completed') {
      return null;
    }
    final jsonPayload = event.payload?['jsonPayload'];
    if (jsonPayload is! Map) {
      return null;
    }
    final item = jsonPayload['item'];
    if (item is! Map) {
      return null;
    }
    final type = item['type']?.toString();
    if ((type != 'agentMessage' && type != 'agent_message') ||
        !item.containsKey('text') ||
        item['phase'] == 'commentary') {
      return null;
    }
    final turnId = jsonPayload['turnId']?.toString().trim() ?? '';
    return turnId.isEmpty ? null : turnId;
  }

  void _observeCompleteFinalAgentMessage(GatewayEvent event) {
    final turnId = _completeFinalAgentMessageTurnId(event);
    if (turnId == null) {
      return;
    }
    _completeFinalEventTurnId = turnId;
    if (_terminalEventReconcileTurnId == turnId) {
      _cancelTerminalEventReconcile();
    }
  }

  void _scheduleTerminalEventReconcile(
    RemoteSessionModel previousSession,
    RemoteSessionModel nextSession,
  ) {
    if (!_isTerminalStatus(nextSession.status)) {
      _cancelTerminalEventReconcile();
      return;
    }
    if (_isTerminalStatus(previousSession.status)) {
      return;
    }
    // 终态会折叠当前处理过程；本地视口纠偏不能被生命周期门禁跳过。
    _handleMessageListUpdated();
    if (_appLifecycleState != AppLifecycleState.resumed) {
      return;
    }
    final turnId = previousSession.activeTurnId?.trim();
    if (turnId != null &&
        turnId.isNotEmpty &&
        _completeFinalEventTurnId == turnId) {
      _cancelTerminalEventReconcile();
      return;
    }

    _terminalEventReconcileTimer?.cancel();
    _terminalEventReconcileTurnId = turnId;
    _terminalEventReconcileTimer = Timer(_terminalEventReconcileDelay, () {
      _terminalEventReconcileTimer = null;
      unawaited(_reconcileTerminalEvents());
    });
  }

  void _cancelTerminalEventReconcile() {
    _terminalEventReconcileTimer?.cancel();
    _terminalEventReconcileTimer = null;
    _terminalEventReconcileTurnId = null;
  }

  Future<void> _reconcileTerminalEvents() async {
    if (!mounted || _appLifecycleState != AppLifecycleState.resumed) {
      return;
    }
    // 终态校准复用唯一调度器，只读取最近两页，不产生历史续批。
    await _refreshLiveState(force: true, eventsOnly: true);
  }

  Future<void> _refreshLiveState({
    bool force = false,
    bool eventsOnly = false,
    bool includeSessionSnapshot = false,
    bool followLatest = false,
    bool showFailureFeedback = false,
  }) async {
    await _scheduleSessionSync(
      SessionSyncRequest(
        session: includeSessionSnapshot || !eventsOnly,
        approvals: !eventsOnly,
        inputRequests: !eventsOnly,
        scheduleDrafts: !eventsOnly,
        events: true,
        timeline: true,
        followLatest: followLatest,
        showFailureFeedback: showFailureFeedback,
      ),
      force: force,
    );
  }

  bool _isCurrentLiveRefresh(int generation) {
    return mounted && generation == _liveRefreshGeneration;
  }

  void _reconcilePendingActionPresentation({
    required List<ApprovalRequestModel> approvals,
    required List<InputRequestModel> inputRequests,
  }) {
    final hasPending =
        approvals.any((item) => item.isPending) ||
        inputRequests.any((item) => item.isPending);
    if (hasPending) {
      _pendingActionNotificationCleared = false;
      return;
    }
    if (_pendingActionNotificationCleared) {
      return;
    }
    _pendingActionNotificationCleared = true;
    unawaited(_soundCueService.dismissPendingActionNotifications(_session.id));
    final hasTransientAlert = _conversationMessages.any(
      (message) => message.eventType == 'foreground/approval-alert',
    );
    if (hasTransientAlert && mounted) {
      _conversationStore.removeMessagesWhere(
        (message) => message.eventType == 'foreground/approval-alert',
      );
      setState(() {});
      _saveDetailCache();
    }
    _closePendingSheetIfOpen();
  }

  bool _samePendingApprovals(
    List<ApprovalRequestModel> left,
    List<ApprovalRequestModel> right,
  ) {
    final leftIds = left
        .where((item) => item.isPending)
        .map((item) => item.id)
        .toSet();
    final rightIds = right
        .where((item) => item.isPending)
        .map((item) => item.id)
        .toSet();
    return leftIds.length == rightIds.length && leftIds.containsAll(rightIds);
  }

  bool _samePendingInputRequests(
    List<InputRequestModel> left,
    List<InputRequestModel> right,
  ) {
    final leftIds = left
        .where((item) => item.isPending)
        .map((item) => item.id)
        .toSet();
    final rightIds = right
        .where((item) => item.isPending)
        .map((item) => item.id)
        .toSet();
    return leftIds.length == rightIds.length && leftIds.containsAll(rightIds);
  }

  void _notifyPendingSheetChanged() {
    if (_pendingSheetContext != null) {
      _pendingSheetRevision.value += 1;
    }
  }

  void _closePendingSheetIfOpen() {
    final sheetContext = _pendingSheetContext;
    if (sheetContext == null || !sheetContext.mounted) {
      return;
    }
    _pendingSheetContext = null;
    Navigator.of(sheetContext).maybePop();
  }

  Future<void> _reconcileSessionAfterSubmissionFailure() async {
    if (!mounted || _reconcilingSubmissionSession) {
      return;
    }

    _reconcilingSubmissionSession = true;
    try {
      final activeRefresh = _activeSessionSyncFuture;
      if (activeRefresh != null) {
        await activeRefresh;
      }
      if (!mounted) {
        return;
      }

      final session = await _gatewayApi.fetchSession(
        widget.config,
        widget.initialSession.id,
      );
      if (!mounted) {
        return;
      }

      final previousSession = _session;
      final nextSession = reconcileRemoteSessionSnapshot(
        previousSession,
        session,
      );
      setState(() {
        _syncInterruptRequestState(nextSession);
        _session = nextSession;
        _inputRequestController.updateSessionStatus(_session.status);
      });
      widget.onSessionChanged?.call(nextSession);
      _syncProviderBindingStateForSession(nextSession);
      _playTerminalCueForObservedTransition(
        previousSession: previousSession,
        nextSession: nextSession,
      );
      _syncLiveRefreshState();
      _syncTurnElapsedTimer();
      unawaited(_syncWakelockState());
    } catch (_) {
      // 提交错误仍由原错误提示负责；对账失败时保留当前页面状态。
    } finally {
      _reconcilingSubmissionSession = false;
    }
  }

  Future<bool> _reconcileSessionAfterInterruptFailure() async {
    try {
      final session = await _gatewayApi.fetchSession(
        widget.config,
        widget.initialSession.id,
      );
      if (!mounted) {
        return false;
      }

      final previousSession = _session;
      final nextSession = reconcileRemoteSessionSnapshot(
        previousSession,
        session,
      );
      setState(() {
        _syncInterruptRequestState(nextSession);
        _session = nextSession;
        _inputRequestController.updateSessionStatus(_session.status);
      });
      widget.onSessionChanged?.call(nextSession);
      _syncProviderBindingStateForSession(nextSession);
      _scheduleTerminalEventReconcile(previousSession, nextSession);
      _playTerminalCueForObservedTransition(
        previousSession: previousSession,
        nextSession: nextSession,
      );
      _syncLiveRefreshState();
      _syncTurnElapsedTimer();
      unawaited(_syncWakelockState());
      _saveDetailCache();
      return _isTerminalStatus(nextSession.status);
    } catch (_) {
      return false;
    }
  }

  void _playTerminalCueForObservedTransition({
    required RemoteSessionModel previousSession,
    required RemoteSessionModel nextSession,
    String? timestamp,
  }) {
    if (!_isRunningLikeStatus(previousSession.status) ||
        !_isSoundCueTerminalStatus(nextSession.status)) {
      return;
    }

    final finishedAt =
        nextSession.lastTurnFinishedAt ??
        nextSession.finishedAt ??
        timestamp ??
        nextSession.lastUpdatedAt;

    // WebSocket 在 Cloudflare/Tunnel 场景下可能断流，页面会通过轮询看到“已完成”。
    // 这里补齐完成提示音链路，避免 UI 已结束但没有任何声音反馈。
    unawaited(
      _soundCueService.playForEvent(
        GatewayEvent(
          type: 'session-finished',
          sessionId: nextSession.id,
          timestamp: finishedAt,
          payload: {
            'sessionId': nextSession.id,
            'status': nextSession.status,
            'session': {
              'id': nextSession.id,
              'title': nextSession.title,
              'latestPrompt': nextSession.latestPrompt,
              'status': nextSession.status,
              'lastTurnFinishedAt': nextSession.lastTurnFinishedAt,
              'finishedAt': nextSession.finishedAt,
            },
          },
        ),
      ),
    );
  }

  bool _isRunningLikeStatus(String status) {
    return status == 'starting' ||
        status == 'running' ||
        status == 'waiting-approval';
  }

  bool _isSoundCueTerminalStatus(String status) {
    return status == 'completed' || status == 'failed';
  }

  void _openPendingSheet() {
    final pendingApprovals = _approvals
        .where((item) => item.isPending)
        .toList();
    final pendingInputs = _inputRequests
        .where((item) => item.isPending)
        .toList();
    if (pendingApprovals.isEmpty && pendingInputs.length == 1) {
      _openInputRequest(pendingInputs.single);
      return;
    }
    if (pendingApprovals.isEmpty && pendingInputs.isEmpty) {
      return;
    }
    _pendingSheetError = null;
    final sheetFuture = showAppModalBottomSheet<InputRequestModel>(
      context: context,
      isScrollControlled: true,
      builder: (sheetContext) {
        _pendingSheetContext = sheetContext;
        return ValueListenableBuilder<int>(
          valueListenable: _pendingSheetRevision,
          builder: (sheetContext, _, _) {
            final liveApprovals = _approvals
                .where((item) => item.isPending)
                .toList();
            final liveInputs = _inputRequests
                .where((item) => item.isPending)
                .toList();
            if (liveApprovals.isEmpty && liveInputs.isEmpty) {
              return const SizedBox.shrink();
            }
            return SafeArea(
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (liveApprovals.isNotEmpty)
                      ApprovalBottomSheet(
                        approvals: liveApprovals,
                        submitting: _submittingDecision,
                        providerDisplayName: _session.providerLabel,
                        errorMessage: _pendingSheetError,
                        onResolve: _resolveApproval,
                      ),
                    for (final request in liveInputs)
                      Padding(
                        padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
                        child: ListTile(
                          leading: const Icon(Icons.question_answer_outlined),
                          title: Text(
                            request.questions.firstOrNull?.question ??
                                request.summary,
                          ),
                          subtitle: Text(context.tr('回答问题')),
                          onTap: () => Navigator.of(sheetContext).pop(request),
                        ),
                      ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
    unawaited(
      sheetFuture.then((request) {
        _pendingSheetContext = null;
        _pendingSheetError = null;
        if (mounted && request != null) _openInputRequest(request);
      }),
    );
  }

  void _openEventInspectorSheet() {
    showAppModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (context) {
        return FractionallySizedBox(
          heightFactor: 0.92,
          child: SessionEventInspectorSheet(events: _events),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    _imageGallery.observe(
      session: _session,
      revision: _conversationState.revision,
      messages: _conversationMessages,
      ready: !_loading,
      before: _conversationState.canLoadOlderEvents
          ? _conversationState.nextEventsBefore
          : null,
      timelineCursor: _conversationState.canLoadOlderTimeline
          ? _conversationState.timeline.nextCursor
          : null,
    );

    final displaySubagentSnapshot = _displaySubagents();
    final conversationEntries = _conversationProjection.project(
      displayAgents: displaySubagentSnapshot?.agents ?? const [],
      revision: _conversationState.revision,
      messages: _conversationMessages,
      turnEvents: _events,
      activeTurnId: _session.activeTurnId,
      activeTurnStartedAt: _activeTurnStartedAt,
      sessionStatus: _session.status,
      // 运行中耗时由展示层按时钟计算，分组只需要一个与秒数无关的参考时间。
      now: _turnElapsedClock.value,
      hiddenMessageIds: {'prompt-${_session.id}'},
      // Store 顶层摘要是快照、Events、Timeline 与实时增量合并后的权威结果。
      // Codex 会话允许 Timeline 为空，不能让 Timeline 是否有 item 决定文件清单是否展示。
      turnFileCounts: _conversationState.turnFileCounts,
      turnFileChanges: _conversationState.turnFileChanges,
    );
    bool isStageProcessExpanded(SessionConversationStage stage) =>
        _stageProcessExpanded[stage.id] ?? false;
    final conversationRows = _conversationRenderProjection.project(
      entries: conversationEntries,
      isStageProcessExpanded: isStageProcessExpanded,
    );
    final activeConversationRowIds = conversationRows
        .map((row) => row.id)
        .toSet();
    _conversationRowKeyRegistry.removeWhere(
      (rowId, _) => !activeConversationRowIds.contains(rowId),
    );
    final conversationRowKeys = [
      for (final row in conversationRows)
        _conversationRowKeyRegistry.putIfAbsent(
          row.id,
          () => HistoryConversationEntryKey(_session.id, row.id),
        ),
    ];
    _conversationMessageKeys = {
      for (var index = 0; index < conversationRows.length; index += 1)
        if (conversationRows[index] case SessionConversationMessageRow(
          :final message,
        ))
          message.id: conversationRowKeys[index],
    };
    final runningTurnEntry = _runningTurnEntry(conversationEntries);
    final planSnapshot = _planSnapshot;
    final subagentSnapshot = _subagentSnapshot;
    final showPlanPanel =
        !_session.isAssistant &&
        planSnapshot != null &&
        !planSnapshot.isEmpty &&
        !planSnapshot.isCompleted;
    final messageListTopPadding =
        12.0 + (showPlanPanel ? (_planPanelCollapsed ? 44.0 : 118.0) : 0.0);

    final content = InputRequestScope(
      controller: _inputRequestController,
      onOpen: _openInputRequest,
      child: SessionDetailScaffold(
        showAppBar: widget.showAppBar,
        onOpenSessionList: widget.onOpenSessionList,
        title: _compactPromptPreview(_session.displayTitle),
        workspaceBranch: _workspaceBranch,
        titleAccessory: widget.titleAccessory,
        onScrollToTop: _positionController.scrollToTop,
        canInterruptTurn: _canInterruptTurn,
        showInterruptProgress: _showInterruptProgress,
        onInterruptTurn: () => unawaited(_interruptCurrentTurn()),
        onSearchMessages: _openMessageSearch,
        searchToolbar: _messageSearchActive
            ? SessionInlineMessageSearch(
                key: const ValueKey('session-inline-message-search'),
                hasMoreOlder: _conversationState.canLoadOlder,
                search: (query) => _messageSearchService.search(
                  messages: _conversationMessages,
                  query: query,
                ),
                syncOlder: _syncOlderMessageSearch,
                onSelected: _jumpToSearchHit,
                onClose: _closeMessageSearch,
              )
            : null,
        onOpenActions: _openSessionActionSheet,
        onOpenAddActions: _openSessionAddSheet,
        onOpenSession: widget.onOpenSessionId,
        canBranchMessage: _canBranchMessage,
        onBranchMessage: (message) =>
            unawaited(_branchSession(lastTurnId: message.turnId)),
        onOpenBranchSource: _session.isBranch
            ? () => unawaited(_openBranchSource())
            : null,
        onOpenPendingActions: _openPendingSheet,
        pendingApprovalCount: _approvals.where((item) => item.isPending).length,
        pendingInputCount: _inputRequests
            .where((item) => item.isPending)
            .length,
        inputController: _followUpController,
        canSubmitFollowUp: _canSubmitFollowUp,
        submittingPrompt: _submittingPrompt,
        statusText: _inputStatusText,
        elapsedText: _inputElapsedTextAt(
          runningTurnEntry,
          _turnElapsedClock.value,
        ),
        elapsedClock: runningTurnEntry?.runningSince == null
            ? null
            : _turnElapsedClock,
        elapsedTextAt: runningTurnEntry?.runningSince == null
            ? null
            : (now) => _inputElapsedTextAt(runningTurnEntry, now),
        fastModeActive:
            _providerCapabilities.runtimeConfig.serviceTier &&
            _session.serviceTier == 'fast',
        ultraModeActive:
            _providerCapabilities.runtimeConfig.reasoningEffort &&
            _session.reasoningEffort?.trim().toLowerCase() == 'ultra',
        runtimeConfigControl:
            !_supportsAnyRuntimeConfig &&
                !_providerCapabilities.features.contextUsage
            ? null
            : SessionRuntimeQuickSelector(
                unifiedPanel: true,
                providerHint: _session.provider,
                startWithModels: true,
                providerConfigId: _session.providerConfigId,
                modelLabel: _modelLabelText,
                selectedModel: _session.modelOverride,
                effectiveModel: _session.effectiveModelLabel,
                reasoningEffort: _session.reasoningEffort,
                serviceTier: _session.serviceTier,
                permissionMode: _permissionModeForRequest,
                includePermissionMode:
                    !_session.isAssistant &&
                    _providerCapabilities
                        .runtimeConfig
                        .permissionModes
                        .isNotEmpty,
                supportsModel: _providerCapabilities.runtimeConfig.model,
                supportsReasoningEffort:
                    _providerCapabilities.runtimeConfig.reasoningEffort,
                allowUnsetReasoning: _session.isAssistant,
                supportsServiceTier:
                    _providerCapabilities.runtimeConfig.serviceTier,
                showContextUsage: _providerCapabilities.features.contextUsage,
                contextUsedTokens: _providerCapabilities.features.contextUsage
                    ? _tokenUsage?.lastEventTokens
                    : null,
                contextWindowTokens: _providerCapabilities.features.contextUsage
                    ? _tokenUsage?.modelContextWindow ?? 0
                    : 0,
                enabled:
                    _providerBindingAllowsExecution &&
                    _providerCapabilities.actions.canUpdateRuntimeConfig &&
                    !_updatingRuntimeConfig &&
                    !_forkingSession,
                loadAvailableModels: () => _loadRuntimeModelOptions(
                  _session.provider,
                  providerConfigId: _session.providerConfigId,
                ),
                loadProviderCatalog: () => _loadRuntimeModelProvider(
                  _session.provider,
                  providerConfigId: _session.providerConfigId,
                ),
                onRefreshCatalog: () => _loadRuntimeModelProvider(
                  _session.provider,
                  providerConfigId: _session.providerConfigId,
                  forceRefresh: true,
                ),
                onSelected: (config) =>
                    _updateRuntimeConfig(config, showConfirmation: false),
              ),
        permissionControl:
            _session.isAssistant ||
                _providerCapabilities.runtimeConfig.permissionModes.isEmpty
            ? null
            : SessionPermissionQuickSelector(
                permissionMode: _session.permissionMode,
                enabled:
                    _providerBindingAllowsExecution &&
                    _providerCapabilities.actions.canUpdateRuntimeConfig &&
                    !_updatingRuntimeConfig &&
                    !_forkingSession,
                supported: true,
                appliesNextTurn: true,
                allowedModes:
                    _providerCapabilities.runtimeConfig.permissionModes,
                onSelected: (permissionMode) => _updateRuntimeConfig(
                  SessionRuntimeConfigDraft(
                    model: _session.modelOverride,
                    reasoningEffort: _session.reasoningEffort,
                    serviceTier: _session.serviceTier,
                    permissionMode: permissionMode,
                  ),
                  confirmationMessage: context.tr('将在下一轮任务生效'),
                ),
              ),
        mascotState: _sessionMascotState,
        inputActionLabel: _inputActionLabel,
        onSubmitFollowUp: _submitFollowUp,
        pendingAttachments: _pendingAttachments,
        pendingWorkspaceFileRefs: _session.isAssistant
            ? const []
            : _pendingWorkspaceFileRefs,
        pickingAttachment: _pickingAttachment,
        onRemoveAttachment: _removePendingAttachment,
        onRemoveWorkspaceFileRef: _session.isAssistant
            ? null
            : _removePendingWorkspaceFileRef,
        loading: _loading,
        session: _session,
        errorMessage: _errorMessage,
        conversationRows: conversationRows,
        images: _imageGallery.images,
        onRetryImageHistory: _imageGallery.hasHistoryError
            ? _imageGallery.retryHistory
            : null,
        onToggleStageProcess: (row) {
          final stage = row.stage;
          setState(() {
            final current = _stageProcessExpanded[stage.id] ?? false;
            _stageProcessExpanded[stage.id] = !current;
          });
        },
        isTurnFileListExpanded: _expandedTurnFileLists.contains,
        onToggleTurnFileList: (turnId) {
          setState(() {
            if (!_expandedTurnFileLists.remove(turnId)) {
              _expandedTurnFileLists.add(turnId);
            }
          });
        },
        onOpenTurnFile: (file) => unawaited(_openTurnFileDiff(file)),
        onUndoTurnFiles: _session.isAssistant
            ? null
            : (turnId) => unawaited(_openTurnFileUndo(turnId)),
        turnFileUndoEnabled: !_isRunningLikeStatus(_session.status),
        undoneFileTurns: _undoneFileTurns,
        onReviewAllFiles: () => unawaited(
          _openWorkspaceFileBrowser(
            initialTab: WorkspaceFileBrowserInitialTab.changes,
          ),
        ),
        onRetry: _loadInitialData,
        onBack: () => Navigator.of(context).maybePop(),
        canLoadOlderEvents: _canLoadOlderEventsFromPull,
        onTopRefresh: _handleMessageListTopRefresh,
        positionController: _positionController,
        conversationListKey: _conversationListKey,
        conversationEntryKeys: conversationRowKeys,
        messageListTopPadding: messageListTopPadding,
        loadingOlderEvents: _loadingOlderEvents,
        messageSyncFeedback: _sessionSyncScheduler.feedback,
        hasMoreOlderEvents: _hasMoreOlderContent,
        hasLoadedOlderEvents: _hasLoadedOlderEvents,
        onLoadOlderEvents: _handleMessageListTopRefresh,
        gatewayConfig: widget.config,
        namespaceId: widget.namespaceId,
        sessionId: _session.id,
        planSnapshot: _session.isAssistant ? null : planSnapshot,
        subagentSnapshot: _session.isAssistant ? null : subagentSnapshot,
        displaySubagentSnapshot: _session.isAssistant
            ? null
            : displaySubagentSnapshot,
        subagentLiveEvents: _subagentEventController.stream,
        planPanelCollapsed: _planPanelCollapsed,
        onTogglePlanCollapsed: () {
          setState(() {
            _planPanelCollapsed = !_planPanelCollapsed;
          });
        },
        searchTargetTimestamp: _searchTargetTimestamp,
        searchTargetKey: _searchTargetKey,
      ),
    );
    return PermissionSettingsScope(
      onOpenSettings: () => Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => AgentProviderListScreen(
            namespaceId: widget.namespaceId,
            config: widget.config,
            gatewayApi: _gatewayApi,
            repository: _agentProviderRepository,
          ),
        ),
      ),
      child: content,
    );
  }
}

class _SyncResult<T> {
  const _SyncResult.success(this.value) : error = null;
  const _SyncResult.failure(this.error) : value = null;

  final T? value;
  final Object? error;

  bool get isSuccess => error == null;
}

bool _sameRemoteSessionSnapshot(
  RemoteSessionModel left,
  RemoteSessionModel right,
) {
  // 会话字段固定且远小于消息历史；在进入 Store 上下文投影前先做轻量相等判断，
  // 避免每个自动续批重复 setState 和重建整段会话流水。
  if (identical(left, right)) {
    return true;
  }
  // 逐字段深比较 toJson 结果，省去两次完整 JSON 字符串编码。
  return jsonValueEquals(left.toJson(), right.toJson());
}

Future<_SyncResult<T>> _captureSync<T>(Future<T> future) async {
  try {
    return _SyncResult<T>.success(await future);
  } catch (error) {
    return _SyncResult<T>.failure(error);
  }
}

enum _SessionProviderBindingState {
  legacy,
  checking,
  available,
  missing,
  disabled,
  unavailable,
}
