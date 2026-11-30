import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../widgets/session_drawer_floating_header.dart';
import '../widgets/session_drawer_action_bar.dart';
import '../constants/default_paths.dart';
import '../controllers/session_list_controller.dart';
import '../l10n/app_text.dart';
import '../models/approval_request.dart';
import '../models/auth_config.dart';
import '../models/gateway_event.dart';
import '../models/gateway_namespace.dart';
import '../models/gateway_protocol_capabilities.dart';
import '../models/provider_capabilities.dart';
import '../models/remote_session.dart';
import '../models/runtime_model_catalog.dart';
import '../models/session_drawer_summary.dart';
import '../models/session_edge_switcher.dart';
import '../models/session_page.dart';
import '../models/session_startup_policy.dart';
import '../models/session_type.dart';
import '../models/token_usage_dashboard.dart';
import '../models/workspace_session_group.dart';
import '../models/workspace_roots.dart';
import '../services/foreground_approval_alert_service.dart';
import '../services/agent_provider_repository.dart';
import '../services/app_usage_report_service.dart';
import '../services/gateway_api.dart';
import '../services/gateway_connection_path_tracker.dart';
import '../services/gateway_namespace_repository.dart';
import '../services/gateway_socket.dart';
import '../services/hidden_session_batch_deleter.dart';
import '../services/local_storage_service.dart';
import '../services/session_drawer_refresh_policy.dart';
import '../services/session_drawer_branch_controller.dart';
import '../widgets/session_detail/session_branch_dialog.dart';
import '../services/session_edge_settings_service.dart';
import '../services/session_list_refresh_scheduler.dart';
import '../services/session_result_seen_store.dart';
import '../services/session_provider_preference_service.dart';
import '../services/sound_cue_service.dart';
import '../services/token_usage_dashboard_service.dart';
import '../services/widget_refresh_service.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_composer_theme.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/single_flight_gate.dart';
import '../widgets/app_brand_mark.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/app_motion_switcher.dart';
import '../widgets/app_toast.dart';
import '../widgets/app_dialog.dart';
import '../widgets/session_input_mode_aura.dart';
import '../widgets/settings_ui.dart';
import '../widgets/gateway_namespace_quick_switch.dart';
import '../widgets/gateway_connection_path_status.dart';
import '../widgets/hidden_session_management_controls.dart';
import '../widgets/importable_threads_sheet.dart';
import '../widgets/lazy_session_sliver_list.dart';
import '../widgets/provider_quota_summary_sheet.dart';
import '../widgets/running_mascot_indicator.dart';
import '../widgets/session_conversation_pane.dart';
import '../widgets/session_creation_pane.dart';
import '../widgets/session_agent_preset_selector.dart';
import '../widgets/session_edge_switcher.dart';
import '../widgets/session_drawer_session_tile.dart';
import '../widgets/session_drawer_session_actions.dart';
import '../widgets/session_list_section_header.dart';
import '../widgets/session_creation_runtime_selector.dart';
import '../widgets/session_creation_controls.dart';
import '../widgets/session_provider_selector.dart';
import '../widgets/session_runtime_config_sheet.dart';
import '../widgets/session_type_selector.dart';
import '../widgets/session_workspace_text_button.dart';
import '../widgets/token_usage_drawer_summary.dart';
import '../widgets/workspace_path_text.dart';
import 'directory_picker_screen.dart';
import 'diagnostics_screen.dart';
import 'settings_screen.dart';
import 'token_usage_dashboard_screen.dart';

class SessionsScreen extends StatefulWidget {
  const SessionsScreen({
    super.key,
    required this.namespace,
    required this.namespaceRepository,
    required this.storageService,
    required this.onNamespaceChanged,
    this.requestedSessionId,
    this.requestedSessionRequestId = 0,
  });

  final GatewayNamespace namespace;
  final GatewayNamespaceRepository namespaceRepository;
  final LocalStorageService storageService;
  final ValueChanged<GatewayNamespace?> onNamespaceChanged;
  final String? requestedSessionId;
  final int requestedSessionRequestId;

  AuthConfig get config => namespace.config;
  String get namespaceId => namespace.id;

  @override
  State<SessionsScreen> createState() => _SessionsScreenState();
}

class _SessionsScreenState extends State<SessionsScreen>
    with WidgetsBindingObserver {
  final ForegroundApprovalAlertService _foregroundApprovalAlertService =
      ForegroundApprovalAlertService.instance;
  final GatewayApi _gatewayApi = GatewayApi();
  final GatewayConnectionPathTracker _connectionPathTracker =
      GatewayConnectionPathTracker.instance;
  final AgentProviderRepository _agentProviderRepository =
      AgentProviderRepository.instance;
  final SessionProviderPreferenceService _sessionProviderPreferenceService =
      SessionProviderPreferenceService();
  final GatewaySocket _gatewaySocket = GatewaySocket();
  final GatewaySocket _detailGatewaySocket = GatewaySocket();
  final SoundCueService _soundCueService = SoundCueService.instance;
  final WidgetRefreshService _widgetRefreshService =
      WidgetRefreshService.instance;
  final TokenUsageDashboardService _tokenUsageService =
      TokenUsageDashboardService();
  final SessionEdgeSettingsService _sessionEdgeSettingsService =
      SessionEdgeSettingsService.instance;
  final SessionResultSeenStore _sessionResultSeenStore =
      SessionResultSeenStore.instance;
  final SingleFlightGate _settingsNavigationGate = SingleFlightGate();
  final SingleFlightGate _sessionCreationGate = SingleFlightGate();
  final SingleFlightGate _namespaceSwitchGate = SingleFlightGate();
  final HiddenSessionBatchDeleter _hiddenSessionBatchDeleter =
      const HiddenSessionBatchDeleter(maxConcurrent: 3);
  final SessionListRefreshScheduler _sessionRefreshScheduler =
      SessionListRefreshScheduler();
  late final SessionListController _sessionListController;
  final GlobalKey<ScaffoldState> _shellScaffoldKey = GlobalKey<ScaffoldState>();
  final ScrollController _scrollController = ScrollController();
  final _workspaceController = TextEditingController(
    text: defaultWorkspacePath,
  );
  final _promptController = TextEditingController();
  final FocusNode _promptFocusNode = FocusNode();
  StreamSubscription<GatewayEvent>? _eventSubscription;
  StreamSubscription<bool>? _socketStateSubscription;
  bool _socketConnected = false;
  bool _loading = true;
  bool _creating = false;
  bool _importing = false;
  bool _mutatingSession = false;
  bool _branchingFromDrawer = false;
  late final _drawerBranchController = SessionDrawerBranchController(
    api: _gatewayApi,
  );
  bool _hiddenSessionManagementMode = false;
  bool _hiddenSessionsExpanded = false;
  bool _deletingHiddenSessions = false;
  String? _errorMessage;
  List<RemoteSessionModel> _sessions = const [];
  List<String> _workspaceRoots = const [defaultWorkspacePath];
  String? _selectedSessionId;
  DateTime? _lastRefreshAt;
  DateTime? _lastDrawerRefreshAt;
  DateTime? _lastSessionInteractionAt;
  Set<String> _expandedWorkspacePaths = <String>{};
  Set<String> _collapsedWorkspacePaths = <String>{};
  Set<String> _selectedHiddenSessionIds = <String>{};
  String _selectedProvider = 'codex';
  String? _selectedProviderConfigId;
  // 当前 Provider 已加载的模型目录（≤256 项），仅用于提交前判断所选模型是否需要选推理强度。
  List<RuntimeModelOptionModel> _selectedProviderModels = const [];
  int _newSessionRuntimeGeneration = 0;
  String? _selectedAgentPreset;
  ProviderCapabilitiesModel _selectedProviderCapabilities =
      ProviderCapabilitiesModel.fallback(sessionProvider: 'codex');
  bool _sessionProviderSelectionReady = false;
  SessionType _selectedSessionType = SessionType.development;
  AssistantSessionCapabilityModel _assistantSessionCapability =
      const AssistantSessionCapabilityModel.unsupported();
  bool _loadingSessionCreationPreferences = true;
  String _defaultWorkspaceRoot = defaultWorkspacePath;
  bool _sessionCreateDraftOpen = false;
  bool _sessionCreateDraftInitialized = false;
  final ValueNotifier<int> _sessionCreateDraftRevision = ValueNotifier(0);
  TokenUsageDashboardModel? _todayTokenUsage;
  bool _loadingTodayTokenUsage = false;
  int _namespaceGeneration = 0;
  int _sessionResultRefreshSequence = 0;
  int _handledSessionOpenRequestId = 0;
  bool _sessionEdgeEnabled = true;
  DateTime? _lastRelayNoticeAt;
  GatewayConnectionPathSnapshot _connectionPath =
      const GatewayConnectionPathSnapshot.unknown();
  Set<String> _unreadSessionIds = const {};
  SessionEdgePlacement _sessionEdgePlacement = const SessionEdgePlacement();
  SessionRuntimeConfigDraft _newSessionRuntimeConfig =
      const SessionRuntimeConfigDraft();

  @override
  void initState() {
    super.initState();
    _sessionListController = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) {
        return _gatewayApi.fetchSessionPage(
          widget.config,
          visibility: visibility,
          limit: limit,
          cursor: cursor,
        );
      },
    );
    WidgetsBinding.instance.addObserver(this);
    _connectionPath = _matchingConnectionPath();
    _connectionPathTracker.addListener(_handleConnectionPathChanged);
    _promptFocusNode.addListener(_handlePromptFocusChanged);
    _sessionEdgeSettingsService.addListener(_handleSessionEdgeSettingChanged);
    unawaited(_loadWorkspaceRoots());
    unawaited(_loadSessionCreationPreferences());
    unawaited(_loadWorkspaceGroupExpansionPreferences());
    unawaited(_loadSessionEdgePlacement());
    unawaited(_loadSessionEdgeSetting());
    unawaited(_hydrateCachedSessions());
    _loadSessions();
    unawaited(_loadTodayTokenUsage());
    // 匿名使用统计：每天最多交给 Gateway 一次，失败静默。
    unawaited(AppUsageReportService.instance.reportIfDue(widget.config));
    _bindSocket();
  }

  @override
  void dispose() {
    AppToast.dismiss(notificationId: relayConnectionNoticeId);
    WidgetsBinding.instance.removeObserver(this);
    _connectionPathTracker.removeListener(_handleConnectionPathChanged);
    _promptFocusNode.removeListener(_handlePromptFocusChanged);
    _sessionEdgeSettingsService.removeListener(
      _handleSessionEdgeSettingChanged,
    );
    _sessionRefreshScheduler.invalidate();
    _eventSubscription?.cancel();
    _socketStateSubscription?.cancel();
    unawaited(_gatewaySocket.dispose());
    unawaited(_detailGatewaySocket.dispose());
    _scrollController.dispose();
    _workspaceController.dispose();
    _promptController.dispose();
    _promptFocusNode.dispose();
    _sessionCreateDraftRevision.dispose();
    super.dispose();
  }

  void _updateCreateSessionState(VoidCallback change) {
    if (!mounted) return;
    if (_sessionCreateDraftOpen) {
      // 草稿/焦点变化只重建输入区域，避免整个流水页和侧栏参与输入重建。
      change();
      _sessionCreateDraftRevision.value += 1;
    } else {
      setState(change);
    }
  }

  void _handlePromptFocusChanged() => _updateCreateSessionState(() {});

  void _dismissPromptKeyboard() {
    _promptFocusNode.unfocus();
  }

  GatewayConnectionPathSnapshot _matchingConnectionPath() {
    return _connectionPathTracker.matches(widget.config)
        ? _connectionPathTracker.value
        : const GatewayConnectionPathSnapshot.unknown();
  }

  void _handleConnectionPathChanged() {
    final next = _matchingConnectionPath();
    if (identical(next, _connectionPath) || !mounted) {
      return;
    }
    final previous = _connectionPath;
    final now = DateTime.now();
    final shouldShowRelayNotice = shouldShowRelayConnectionNotice(
      previous: previous,
      next: next,
      lastShownAt: _lastRelayNoticeAt,
      now: now,
    );
    setState(() {
      _connectionPath = next;
    });

    if (next.kind != GatewayConnectionPathKind.relay) {
      AppToast.dismiss(notificationId: relayConnectionNoticeId);
      return;
    }

    final lifecycleState = WidgetsBinding.instance.lifecycleState;
    if (!shouldShowRelayNotice ||
        (lifecycleState != null &&
            lifecycleState != AppLifecycleState.resumed)) {
      return;
    }
    _lastRelayNoticeAt = now;
    final noticeConfigIdentity = next.configIdentity;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted ||
          _connectionPath.kind != GatewayConnectionPathKind.relay ||
          _connectionPath.configIdentity != noticeConfigIdentity) {
        return;
      }
      AppToast.show(
        context,
        context.tr('已使用中继连接'),
        notificationId: relayConnectionNoticeId,
        presentation: AppToastPresentation.quiet,
        leadingIcon: Icons.alt_route_rounded,
        duration: const Duration(milliseconds: 1800),
      );
    });
  }

  @override
  void didUpdateWidget(covariant SessionsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    final sessionOpenRequestChanged =
        oldWidget.requestedSessionRequestId !=
            widget.requestedSessionRequestId ||
        oldWidget.requestedSessionId != widget.requestedSessionId;
    if (oldWidget.namespaceId == widget.namespaceId &&
        _isSameGatewayConfig(oldWidget.config, widget.config)) {
      if (sessionOpenRequestChanged) {
        _scheduleRequestedSessionOpen();
      }
      return;
    }

    _namespaceGeneration += 1;
    _sessionRefreshScheduler.invalidate();
    _sessionListController.reset();
    _eventSubscription?.cancel();
    _socketStateSubscription?.cancel();
    _socketConnected = false;
    unawaited(_gatewaySocket.disconnect());
    // namespace 或 Gateway 变化时不能沿用上一账号的详情订阅。
    unawaited(_detailGatewaySocket.disconnect());
    AppToast.dismiss(notificationId: relayConnectionNoticeId);
    _lastRelayNoticeAt = null;
    _sessionResultRefreshSequence += 1;
    setState(() {
      _loading = true;
      _sessions = const [];
      _selectedSessionId = null;
      _lastRefreshAt = null;
      _lastDrawerRefreshAt = null;
      _lastSessionInteractionAt = null;
      _errorMessage = null;
      _todayTokenUsage = null;
      _loadingTodayTokenUsage = false;
      _hiddenSessionManagementMode = false;
      _hiddenSessionsExpanded = false;
      _deletingHiddenSessions = false;
      _selectedHiddenSessionIds = <String>{};
      _unreadSessionIds = const {};
      _workspaceRoots = const [defaultWorkspacePath];
      _defaultWorkspaceRoot = defaultWorkspacePath;
      _selectedSessionType = SessionType.development;
      _selectedProvider = 'codex';
      _sessionCreateDraftOpen = false;
      _sessionCreateDraftInitialized = false;
      _selectedProviderConfigId = null;
      _selectedProviderModels = const [];
      _newSessionRuntimeConfig = const SessionRuntimeConfigDraft();
      _newSessionRuntimeGeneration += 1;
      _selectedAgentPreset = null;
      _selectedProviderCapabilities = ProviderCapabilitiesModel.fallback(
        sessionProvider: 'codex',
      );
      _sessionProviderSelectionReady = false;
      _assistantSessionCapability =
          const AssistantSessionCapabilityModel.unsupported();
      _loadingSessionCreationPreferences = true;
      _connectionPath = _matchingConnectionPath();
    });
    unawaited(_loadWorkspaceRoots());
    unawaited(_loadSessionCreationPreferences());
    unawaited(_hydrateCachedSessions());
    _loadSessions();
    unawaited(_loadTodayTokenUsage());
    // 匿名使用统计：每天最多交给 Gateway 一次，失败静默。
    unawaited(AppUsageReportService.instance.reportIfDue(widget.config));
    _bindSocket();
    if (sessionOpenRequestChanged) {
      _scheduleRequestedSessionOpen();
    }
  }

  Future<void> _loadTodayTokenUsage({bool forceRefresh = false}) async {
    if (_loadingTodayTokenUsage) return;
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final cached = _tokenUsageService.peek(
      namespaceId,
      widget.config,
      TokenUsagePeriod.today,
    );
    if (cached != null && mounted) {
      setState(() => _todayTokenUsage = cached);
    }
    if (mounted) setState(() => _loadingTodayTokenUsage = true);
    try {
      final data = await _tokenUsageService.load(
        namespaceId,
        widget.config,
        TokenUsagePeriod.today,
        forceRefresh: forceRefresh,
      );
      if (_isCurrentNamespace(generation, namespaceId)) {
        setState(() => _todayTokenUsage = data);
      }
    } catch (_) {
      // 摘要加载失败不影响会话列表，完整错误在看板页内提供重试。
    } finally {
      if (_isCurrentNamespace(generation, namespaceId)) {
        setState(() => _loadingTodayTokenUsage = false);
      }
    }
  }

  Future<void> _openTokenUsageDashboard() async {
    Navigator.of(context).pop();
    await Future<void>.delayed(Duration.zero);
    if (!mounted) return;
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (routeContext) => TokenUsageDashboardScreen(
          namespaceId: widget.namespaceId,
          config: widget.config,
          service: _tokenUsageService,
          onOpenSession: (sessionId) {
            Navigator.of(routeContext).pop();
            _markSessionInteraction(sessionId);
          },
        ),
      ),
    );
    if (mounted) unawaited(_loadTodayTokenUsage(forceRefresh: true));
  }

  Future<void> _hydrateCachedSessions() async {
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final snapshot = await widget.storageService.loadCachedSessionList(
      widget.config,
      namespaceId: namespaceId,
    );
    if (!_isCurrentNamespace(generation, namespaceId) ||
        snapshot == null ||
        _lastRefreshAt != null) {
      return;
    }

    _sessionListController.seed(snapshot.sessions);
    final cachedSessions = _sessionListController.items;
    setState(() {
      _sessions = cachedSessions;
      _lastSessionInteractionAt = snapshot.lastInteractionAt;
      _selectedSessionId = resolveStartupSelectedSessionId(
        sessions: cachedSessions,
        cachedSelectedSessionId: snapshot.selectedSessionId,
        lastInteractionAt: snapshot.lastInteractionAt,
      );
    });
    _scheduleRequestedSessionOpen();
    unawaited(_refreshSessionResultUnread());
  }

  Future<void> _loadWorkspaceRoots() async {
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    try {
      final roots = await _gatewayApi.fetchWorkspaceRoots(widget.config);
      if (!_isCurrentNamespace(generation, namespaceId)) {
        return;
      }
      _applyWorkspaceRoots(roots);
    } catch (_) {
      if (!_isCurrentNamespace(generation, namespaceId)) {
        return;
      }
      _applyWorkspaceRoots(WorkspaceRootsModel.fallback());
    }
  }

  Future<void> _loadSessionCreationPreferences() async {
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final storedTypeFuture = widget.storageService.loadLastSessionType();
    final storedProviderFuture = _sessionProviderPreferenceService.load(
      namespaceId,
      widget.config,
    );
    final capabilitiesFuture = _gatewayApi.fetchProtocolCapabilities(
      widget.config,
    );

    try {
      final storedType = await storedTypeFuture;
      final storedProviderConfigId = await storedProviderFuture;
      final capabilities = await capabilitiesFuture;
      if (!_isCurrentNamespace(generation, namespaceId)) {
        return;
      }
      final assistantCapability = capabilities.assistantSessions;
      _updateCreateSessionState(() {
        _assistantSessionCapability = assistantCapability;
        _selectedSessionType =
            storedType == SessionType.assistant && assistantCapability.supported
            ? SessionType.assistant
            : SessionType.development;
        _selectedProviderConfigId = storedProviderConfigId;
        _sessionProviderSelectionReady = false;
        _loadingSessionCreationPreferences = false;
      });
    } catch (_) {
      if (!_isCurrentNamespace(generation, namespaceId)) {
        return;
      }
      _updateCreateSessionState(() {
        _selectedSessionType = SessionType.development;
        _selectedProviderConfigId = null;
        _sessionProviderSelectionReady = false;
        _assistantSessionCapability =
            const AssistantSessionCapabilityModel.unsupported();
        _loadingSessionCreationPreferences = false;
      });
    }
  }

  bool get _creatingAssistantSession =>
      _selectedSessionType == SessionType.assistant;

  String get _assistantUnavailableReason {
    return switch (_assistantSessionCapability.reason) {
      'codex_version_too_old' => context.tr('当前 Codex 版本不支持日常助手，请升级后再试。'),
      'codex_version_unknown' => context.tr('暂时无法确认 Codex 版本，不能创建日常助手。'),
      _ => context.tr('当前 Gateway 暂不支持日常助手。'),
    };
  }

  void _selectSessionType(SessionType sessionType) {
    if (_creating ||
        (sessionType == SessionType.assistant &&
            !_assistantSessionCapability.supported)) {
      return;
    }
    _updateCreateSessionState(() {
      _selectedSessionType = sessionType;
      _newSessionRuntimeGeneration += 1;
      _sessionProviderSelectionReady = false;
      if (sessionType == SessionType.assistant) {
        _selectedAgentPreset = null;
        _newSessionRuntimeConfig = SessionRuntimeConfigDraft(
          model: _newSessionRuntimeConfig.model,
          reasoningEffort: _newSessionRuntimeConfig.reasoningEffort,
          serviceTier: _newSessionRuntimeConfig.serviceTier,
        );
      } else {
        _sessionProviderSelectionReady = false;
      }
    });
    unawaited(widget.storageService.saveLastSessionType(sessionType));
  }

  void _selectSessionProvider(SessionProviderSelection selection) {
    _sessionCreateDraftInitialized = true;
    final providerChanged =
        _selectedProviderConfigId != selection.providerConfigId ||
        _selectedProvider != selection.provider;
    final selectionReady = selection.capabilities.supportsSessionType(
      _selectedSessionType.wireValue,
    );
    if (!providerChanged &&
        selection.modelSelection == null &&
        identical(_selectedProviderCapabilities, selection.capabilities) &&
        _sessionProviderSelectionReady == selectionReady &&
        ((_newSessionRuntimeConfig.model?.trim().isNotEmpty ?? false) ||
            (selection.defaultModel?.trim().isEmpty ?? true))) {
      return;
    }
    _updateCreateSessionState(() {
      _selectedProvider = selection.provider;
      _selectedProviderConfigId = selection.providerConfigId;
      if (providerChanged) _selectedProviderModels = const [];
      _selectedProviderCapabilities = selection.capabilities;
      _sessionProviderSelectionReady = selectionReady;
      if (providerChanged) {
        _newSessionRuntimeGeneration += 1;
        _selectedAgentPreset = null;
        _newSessionRuntimeConfig = _filterRuntimeConfigForCapabilities(
          _newSessionRuntimeConfig.forNewSession(),
          selection.capabilities,
        );
      }
      _newSessionRuntimeConfig = _filterRuntimeConfigForCapabilities(
        _newSessionRuntimeConfig.withDefaultModel(selection.defaultModel),
        selection.capabilities,
      );
      final picked = selection.modelSelection;
      if (picked != null) {
        _selectedProviderModels = picked.provider.models;
        _newSessionRuntimeConfig = _filterRuntimeConfigForCapabilities(
          SessionRuntimeConfigDraft(
            model: picked.model.id,
            reasoningEffort: picked.reasoningEffort,
            serviceTier: providerChanged
                ? null
                : normalizeServiceTierForModel(
                    _newSessionRuntimeConfig.serviceTier,
                    picked.model,
                  ),
            permissionMode: _newSessionRuntimeConfig.permissionMode,
          ),
          selection.capabilities,
        );
      }
    });
    if (!providerChanged) return;
    unawaited(
      _sessionProviderPreferenceService.save(
        widget.namespaceId,
        widget.config,
        selection.providerConfigId,
      ),
    );
  }

  void _setSessionProviderSelectionReady(bool ready) {
    final effectiveReady =
        ready &&
        _selectedProviderCapabilities.supportsSessionType(
          _selectedSessionType.wireValue,
        );
    if (_sessionProviderSelectionReady == effectiveReady || !mounted) {
      return;
    }
    _updateCreateSessionState(
      () => _sessionProviderSelectionReady = effectiveReady,
    );
  }

  SessionRuntimeConfigDraft _filterRuntimeConfigForCapabilities(
    SessionRuntimeConfigDraft config,
    ProviderCapabilitiesModel capabilities,
  ) {
    final permissionModes = capabilities.runtimeConfig.permissionModes;
    final permissionMode = config.permissionMode?.trim().toLowerCase();
    return SessionRuntimeConfigDraft(
      model: capabilities.runtimeConfig.model ? config.model : null,
      reasoningEffort: capabilities.runtimeConfig.reasoningEffort
          ? config.reasoningEffort
          : null,
      serviceTier: capabilities.runtimeConfig.serviceTier
          ? config.serviceTier
          : null,
      permissionMode: permissionModes.isEmpty
          ? null
          : permissionModes.contains(permissionMode)
          ? permissionMode
          : permissionModes.first,
    );
  }

  void _applyWorkspaceRoots(WorkspaceRootsModel roots) {
    final uniqueRoots = <String>[];
    for (final root in [...roots.roots, roots.defaultRoot]) {
      final normalized = root.trim();
      if (normalized.isEmpty || uniqueRoots.contains(normalized)) {
        continue;
      }
      uniqueRoots.add(normalized);
    }
    final defaultRoot = roots.defaultRoot.trim().isEmpty
        ? defaultWorkspacePath
        : roots.defaultRoot.trim();
    final nextRoots = uniqueRoots.isEmpty ? <String>[defaultRoot] : uniqueRoots;
    final currentWorkspace = _workspaceController.text.trim();
    _updateCreateSessionState(() {
      _defaultWorkspaceRoot = defaultRoot;
      _workspaceRoots = nextRoots;
      // 只替换空值或旧版硬编码默认值，避免覆盖用户从某个会话分组进入时带入的目录。
      if (currentWorkspace.isEmpty ||
          currentWorkspace == defaultWorkspacePath) {
        _workspaceController.text = defaultRoot;
      }
    });
  }

  Future<void> _loadWorkspaceGroupExpansionPreferences() async {
    final expanded = await widget.storageService.loadExpandedWorkspacePaths();
    final collapsed = await widget.storageService.loadCollapsedWorkspacePaths();
    if (!mounted) {
      return;
    }

    setState(() {
      _expandedWorkspacePaths = expanded.toSet();
      _collapsedWorkspacePaths = collapsed.toSet();
    });
  }

  Future<void> _loadSessionEdgePlacement() async {
    final placement = await widget.storageService.loadSessionEdgePlacement();
    if (!mounted) {
      return;
    }
    setState(() {
      _sessionEdgePlacement = placement;
    });
  }

  Future<void> _loadSessionEdgeSetting() async {
    final enabled = await _sessionEdgeSettingsService.loadEnabled();
    if (!mounted) {
      return;
    }
    setState(() {
      _sessionEdgeEnabled = enabled;
    });
  }

  void _handleSessionEdgeSettingChanged() {
    if (!mounted) {
      return;
    }
    setState(() {
      _sessionEdgeEnabled = _sessionEdgeSettingsService.enabled;
    });
  }

  bool _isWorkspaceGroupCollapsed(WorkspaceSessionGroup group) {
    final key = group.groupKey;
    return shouldCollapseWorkspaceSessionGroup(
      hasActiveSession: group.hasActiveSession,
      manuallyExpanded: _expandedWorkspacePaths.contains(key),
      manuallyCollapsed: _collapsedWorkspacePaths.contains(key),
    );
  }

  Future<void> _toggleWorkspaceGroupCollapsed(
    WorkspaceSessionGroup group,
  ) async {
    await _toggleSessionGroupCollapsedPreference(
      group.groupKey,
      currentlyCollapsed: _isWorkspaceGroupCollapsed(group),
    );
  }

  bool _isSessionListSectionCollapsed(SessionListSection section) {
    return shouldCollapseSessionListSection(
      manuallyExpanded: _expandedWorkspacePaths.contains(section.groupKey),
      manuallyCollapsed: _collapsedWorkspacePaths.contains(section.groupKey),
    );
  }

  Future<void> _toggleSessionListSectionCollapsed(
    SessionListSection section,
  ) async {
    await _toggleSessionGroupCollapsedPreference(
      section.groupKey,
      currentlyCollapsed: _isSessionListSectionCollapsed(section),
    );
  }

  Future<void> _toggleSessionGroupCollapsedPreference(
    String key, {
    required bool currentlyCollapsed,
  }) async {
    final nextExpanded = {..._expandedWorkspacePaths};
    final nextCollapsed = {..._collapsedWorkspacePaths};
    final nextCollapsedState = !currentlyCollapsed;
    if (nextCollapsedState) {
      nextExpanded.remove(key);
      nextCollapsed.add(key);
    } else {
      nextCollapsed.remove(key);
      nextExpanded.add(key);
    }

    setState(() {
      _expandedWorkspacePaths = nextExpanded;
      _collapsedWorkspacePaths = nextCollapsed;
    });
    await widget.storageService.saveExpandedWorkspacePaths(
      nextExpanded.toList(),
    );
    await widget.storageService.saveCollapsedWorkspacePaths(
      nextCollapsed.toList(),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) {
      return;
    }

    // App 回到前台说明用户已经重新建立交互上下文，立即尝试刷新桌面小组件，
    // 避免小组件还停留在后台网络抖动时写入的旧离线状态。
    unawaited(_gatewaySocket.reconnect());
    unawaited(_widgetRefreshService.refreshNow());
    unawaited(_loadSessions());
  }

  Future<void> _loadSessions() {
    return _sessionRefreshScheduler.schedule(_loadSessionsInternal);
  }

  Future<void> _loadSessionsInternal() async {
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    setState(() {
      _loading = true;
      _errorMessage = null;
    });

    try {
      final previousSelectedId = _selectedSessionId;
      final result = await _sessionListController.loadInitial();
      if (!_isCurrentNamespace(generation, namespaceId)) {
        return;
      }
      if (!result.applied) {
        return;
      }
      if (previousSelectedId != null &&
          !_sessionListController.items.any(
            (session) => session.id == previousSelectedId,
          )) {
        try {
          final selectedSession = await _gatewayApi.fetchSession(
            widget.config,
            previousSelectedId,
          );
          if (_isCurrentNamespace(generation, namespaceId)) {
            _sessionListController.upsert(selectedSession);
          }
        } catch (_) {
          // 已选会话可能已删除；首批列表仍可正常展示并回退到可用会话。
        }
      }
      if (!_isCurrentNamespace(generation, namespaceId)) {
        return;
      }
      setState(() {
        final nextSessions = _sessionListController.items;
        _sessions = nextSessions;
        _selectedSessionId = _resolveSelectedSessionId(nextSessions);
        if (_selectedSessionId == null) _sessionCreateDraftOpen = true;
        if (result.successCount > 0) {
          _lastRefreshAt = DateTime.now();
        }
        _errorMessage = result.error?.toString().replaceFirst(
          'Exception: ',
          '',
        );
      });
      _scheduleRequestedSessionOpen();
      unawaited(_refreshSessionResultUnread());
      unawaited(_saveSessionListCache());
      unawaited(_widgetRefreshService.refreshNow());
    } catch (error) {
      if (!_isCurrentNamespace(generation, namespaceId)) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (_isCurrentNamespace(generation, namespaceId)) {
        setState(() {
          _loading = false;
        });
        _scheduleRequestedSessionOpen();
      }
    }
  }

  Future<void> _loadMoreSessions(SessionVisibility visibility) async {
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final future = _sessionListController.loadMore(visibility);
    if (mounted) {
      setState(() {});
    }
    await future;
    if (!_isCurrentNamespace(generation, namespaceId)) {
      return;
    }
    setState(() {
      _sessions = _sessionListController.items;
      _selectedSessionId = _resolveSelectedSessionId(_sessions);
    });
    unawaited(_refreshSessionResultUnread());
    unawaited(_saveSessionListCache());
  }

  Future<void> _createSession() async {
    // 按钮重建前仍可能收到第二次点击，入口闸门必须先于异步请求同步占位。
    await _sessionCreationGate.run(_createSessionOnce);
  }

  Future<void> _createSessionOnce() async {
    final namespaceGeneration = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final runtimeGeneration = _newSessionRuntimeGeneration;
    if (!_sessionProviderSelectionReady || _selectedProviderConfigId == null) {
      _updateCreateSessionState(
        () => _errorMessage = context.tr('原 Provider 不可用，请重新选择。'),
      );
      return;
    }
    final workspacePath = _workspaceController.text.trim();
    final prompt = _promptController.text;

    if (prompt.trim().isEmpty) {
      _updateCreateSessionState(() {
        _errorMessage = context.tr('请输入任务描述。');
      });
      return;
    }
    if (!_creatingAssistantSession && workspacePath.isEmpty) {
      _updateCreateSessionState(() {
        _errorMessage = context.tr('创建研发会话需要工作区路径。');
      });
      return;
    }
    if (_creatingAssistantSession && !_assistantSessionCapability.supported) {
      _updateCreateSessionState(() {
        _errorMessage = _assistantUnavailableReason;
      });
      return;
    }

    _updateCreateSessionState(() {
      _creating = true;
      _errorMessage = null;
    });

    try {
      // 默认模型允许跳过选择面板，开发会话仍须按模型目录校验推理要求。
      // 仅目录未加载且未选推理时查询一次；提交闸门防止重复请求。
      if (!_creatingAssistantSession &&
          _selectedProviderCapabilities.runtimeConfig.reasoningEffort &&
          _selectedProviderModels.isEmpty &&
          (_newSessionRuntimeConfig.reasoningEffort?.trim().isEmpty ?? true)) {
        await _loadRuntimeModelProvider(
          _selectedProvider,
          providerConfigId: _selectedProviderConfigId,
        );
        if (!_isCurrentNamespace(namespaceGeneration, namespaceId) ||
            runtimeGeneration != _newSessionRuntimeGeneration) {
          return;
        }
      }
      // 模型可来自 Provider 默认项；对话允许不指定推理强度。
      final runtimeError = _newSessionRuntimeConfig.validateForCreation(
        assistantSession: _creatingAssistantSession,
        capabilities: _selectedProviderCapabilities.runtimeConfig,
        models: _selectedProviderModels,
      );
      if (runtimeError != null) {
        _updateCreateSessionState(
          () => _errorMessage = context.tr(runtimeError),
        );
        return;
      }
      final session = await _gatewayApi.createSession(
        widget.config,
        sessionType: _selectedSessionType,
        workspacePath: _creatingAssistantSession ? null : workspacePath,
        prompt: prompt,
        title: prompt,
        provider: _selectedProvider,
        providerConfigId: _selectedProviderConfigId,
        agentPreset: _creatingAssistantSession ? null : _selectedAgentPreset,
        model:
            (_creatingAssistantSession ||
                _selectedProviderCapabilities.runtimeConfig.model)
            ? _newSessionRuntimeConfig.model
            : null,
        reasoningEffort:
            (_creatingAssistantSession ||
                _selectedProviderCapabilities.runtimeConfig.reasoningEffort)
            ? _newSessionRuntimeConfig.reasoningEffort
            : null,
        serviceTier:
            (_creatingAssistantSession ||
                _selectedProviderCapabilities.runtimeConfig.serviceTier)
            ? _newSessionRuntimeConfig.serviceTier
            : null,
        permissionMode: _creatingAssistantSession
            ? null
            : _filterRuntimeConfigForCapabilities(
                _newSessionRuntimeConfig,
                _selectedProviderCapabilities,
              ).permissionMode,
      );
      if (!_isCurrentNamespace(namespaceGeneration, namespaceId)) return;
      final wasViewingDraft =
          _sessionCreateDraftOpen || _selectedSession == null;
      setState(() {
        _sessionListController.upsert(session);
        _sessions = _sessionListController.items;
        _promptController.clear();
        _newSessionRuntimeConfig = _newSessionRuntimeConfig.forNewSession();
        _newSessionRuntimeGeneration += 1;
        _sessionCreateDraftInitialized = false;
        if (wasViewingDraft) {
          _sessionCreateDraftOpen = false;
          _selectedSessionId = session.id;
        }
      });
      if (wasViewingDraft) _markSessionInteraction(session.id);
      unawaited(_loadSessions());
      if (!mounted) {
        return;
      }
      _shellScaffoldKey.currentState?.closeDrawer();
    } catch (error) {
      if (_isCurrentNamespace(namespaceGeneration, namespaceId)) {
        _updateCreateSessionState(() {
          _errorMessage = error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        _updateCreateSessionState(() {
          _creating = false;
        });
      }
    }
  }

  Widget _buildNewSessionRuntimeSelector() {
    final namespaceGeneration = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final runtimeGeneration = _newSessionRuntimeGeneration;
    final provider = _selectedProvider;
    final providerConfigId = _selectedProviderConfigId;
    return SessionCreationRuntimeSelector(
      // 切空间、Provider、会话类型或重开表单时销毁旧菜单及其异步加载。
      key: ValueKey((
        namespaceGeneration,
        runtimeGeneration,
        provider,
        providerConfigId,
      )),
      unifiedPanel: true,
      providerHint: provider,
      config: _newSessionRuntimeConfig,
      providerConfigId: providerConfigId,
      capabilities: _selectedProviderCapabilities.runtimeConfig,
      assistantSession: _creatingAssistantSession,
      enabled: !_creating && _sessionProviderSelectionReady,
      loadAvailableModels: () => _loadRuntimeModelOptions(
        provider,
        providerConfigId: providerConfigId,
      ),
      loadProviderCatalog: () => _loadRuntimeModelProvider(
        provider,
        providerConfigId: providerConfigId,
      ),
      onRefreshCatalog: () => _loadRuntimeModelProvider(
        provider,
        providerConfigId: providerConfigId,
        forceRefresh: true,
      ),
      onChanged: (config) {
        if (!_isCurrentNamespace(namespaceGeneration, namespaceId) ||
            runtimeGeneration != _newSessionRuntimeGeneration ||
            provider != _selectedProvider ||
            providerConfigId != _selectedProviderConfigId ||
            _creating) {
          return;
        }
        _updateCreateSessionState(() {
          _newSessionRuntimeConfig = _filterRuntimeConfigForCapabilities(
            config,
            _selectedProviderCapabilities,
          );
        });
      },
    );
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
    final namespaceGeneration = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final runtimeGeneration = _newSessionRuntimeGeneration;
    final catalog = await _agentProviderRepository.loadModelCatalog(
      widget.config,
      forceRefresh: forceRefresh,
    );
    final selected = catalog.providerConfig(
      providerConfigId,
      fallbackProvider: provider,
    );
    if (_isCurrentNamespace(namespaceGeneration, namespaceId) &&
        runtimeGeneration == _newSessionRuntimeGeneration &&
        selected != null &&
        provider == _selectedProvider &&
        (providerConfigId?.trim() ?? '') ==
            (_selectedProviderConfigId?.trim() ?? '')) {
      _updateCreateSessionState(() {
        _selectedProviderModels = selected.models;
        _selectedProviderCapabilities = selected.capabilities;
        _newSessionRuntimeConfig = _filterRuntimeConfigForCapabilities(
          _newSessionRuntimeConfig,
          selected.capabilities,
        );
      });
    }
    return selected;
  }

  Future<void> _pickWorkspacePath() async {
    final selectedPath = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (context) => DirectoryPickerScreen(
          config: widget.config,
          initialPath: _workspaceController.text.trim().isEmpty
              ? _defaultWorkspaceRoot
              : _workspaceController.text.trim(),
          allowedRoots: _workspaceRoots,
          defaultRoot: _defaultWorkspaceRoot,
        ),
      ),
    );

    if (selectedPath != null && selectedPath.trim().isNotEmpty) {
      _updateCreateSessionState(() {
        _workspaceController.text = selectedPath.trim();
      });
    }
  }

  Future<void> _showImportThreadsSheet() async {
    _updateCreateSessionState(() {
      _importing = true;
      _errorMessage = null;
    });

    try {
      final payload = await _gatewayApi.fetchImportableThreads(widget.config);
      if (!mounted) {
        return;
      }

      final importedSession = await showAppModalBottomSheet<RemoteSessionModel>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (_) => ImportableThreadsSheet(
          groups: payload.groups,
          sources: payload.sources,
          onImport: (thread, onProgress) => _gatewayApi.importSession(
            widget.config,
            threadId: thread.id,
            provider: thread.provider,
            title: thread.title,
            onProgress: onProgress,
          ),
        ),
      );

      if (importedSession == null) {
        return;
      }

      if (!mounted) {
        return;
      }

      _markSessionInteraction(importedSession.id);
      await _loadSessions();
      if (!mounted) {
        return;
      }
      _shellScaffoldKey.currentState?.closeDrawer();
    } catch (error) {
      if (!mounted) {
        return;
      }

      _updateCreateSessionState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        _updateCreateSessionState(() {
          _importing = false;
        });
      }
    }
  }

  Future<void> _openSession(RemoteSessionModel session) async {
    setState(() => _sessionCreateDraftOpen = false);
    _markSessionInteraction(session.id);
    _shellScaffoldKey.currentState?.closeDrawer();
  }

  Future<void> _openSessionById(String sessionId) async {
    var target = _sessions.cast<RemoteSessionModel?>().firstWhere(
      (item) => item?.id == sessionId,
      orElse: () => null,
    );
    if (target == null) {
      try {
        target = await _gatewayApi.fetchSession(widget.config, sessionId);
        if (mounted) {
          _upsertSession(target);
        }
      } catch (_) {
        target = null;
      }
    }
    if (!mounted) return;
    if (target == null) {
      AppToast.show(context, context.tr('执行会话尚未同步，请稍后再试。'));
      return;
    }
    await _openSession(target);
  }

  void _openSessionFromEdge(RemoteSessionModel session) {
    setState(() => _sessionCreateDraftOpen = false);
    _markSessionInteraction(session.id);
  }

  void _updateSessionEdgePlacement(SessionEdgePlacement placement) {
    final normalized = placement.normalized();
    setState(() {
      _sessionEdgePlacement = normalized;
    });
    unawaited(widget.storageService.saveSessionEdgePlacement(normalized));
  }

  void _bindSocket() {
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    _socketStateSubscription?.cancel();
    _socketConnected = false;
    _socketStateSubscription = _gatewaySocket.connectionState.listen((online) {
      if (!_isCurrentNamespace(generation, namespaceId)) {
        return;
      }
      final wasConnected = _socketConnected;
      _socketConnected = online;
      if (online && !wasConnected) {
        // 初次连通和断线重连都经过同一刷新调度器；若首批请求仍在途，
        // 这里只登记一次尾随刷新，不启动并发第一页请求。
        unawaited(_loadSessions());
      }
    });
    // 列表只需要状态和通知，正文由详情连接接收，避免重复传输与解码。
    final stream = _gatewaySocket.connect(widget.config, summaryOnly: true);
    _eventSubscription = stream.listen((event) {
      _widgetRefreshService.requestRefreshForEvent(event);
      if (!_isCurrentNamespace(generation, namespaceId)) {
        return;
      }

      if (event.type == 'session-status' || event.type == 'session-finished') {
        final sessionJson = (event.payload?['session'] as Map?)
            ?.cast<String, dynamic>();
        if (sessionJson != null) {
          _upsertSession(RemoteSessionModel.fromJson(sessionJson));
        }
        if (event.type == 'session-finished') {
          // 声音服务内部会做设置开关、通知权限和事件去重判断；
          // 这里不能再用页面可见性拦截，否则锁屏/后台时会话完成不会触发系统通知。
          unawaited(_soundCueService.playForEvent(event));
        }
        return;
      }

      if (event.type == 'input-requested') {
        unawaited(_soundCueService.playForEvent(event));
      }

      if (event.type == 'approval-requested' ||
          event.type == 'approval-resolved') {
        final approvalJson = (event.payload?['approval'] as Map?)
            ?.cast<String, dynamic>();
        if (approvalJson == null) {
          return;
        }

        final approval = ApprovalRequestModel.fromJson(approvalJson);
        if (event.type == 'approval-requested') {
          // 授权声音提醒需要覆盖后台和锁屏场景，前台弹窗仍只在页面可见时展示。
          unawaited(_soundCueService.playForEvent(event));
          _showForegroundApprovalAlert(
            approval,
            sessionId: event.sessionId ?? approval.sessionId,
          );
        } else {
          _foregroundApprovalAlertService.clearAlert(approval.id);
        }
      }
    });
  }

  Future<void> _copyPrompt(RemoteSessionModel session) async {
    await Clipboard.setData(ClipboardData(text: session.prompt));
    if (!mounted) {
      return;
    }

    AppToast.showSuccess(context, context.tr('已复制任务描述，可重新发起新会话。'));
  }

  Future<void> _restartFromSession(RemoteSessionModel session) async {
    setState(() {
      _workspaceController.text = session.workspacePath;
      _promptController.text = session.prompt;
      _selectedProvider = session.provider;
      _selectedProviderConfigId = session.providerConfigId;
      _selectedProviderModels = const [];
      _newSessionRuntimeConfig = _newSessionRuntimeConfig.forNewSession();
      _newSessionRuntimeGeneration += 1;
      _selectedAgentPreset = session.agentPreset;
      _sessionProviderSelectionReady = false;
      _sessionCreateDraftOpen = true;
      _sessionCreateDraftInitialized = true;
    });
    _shellScaffoldKey.currentState?.closeDrawer();
    _dismissPromptKeyboard();

    if (!mounted) {
      return;
    }

    AppToast.showSuccess(context, context.tr('已回填工作区和任务描述，可直接创建新会话继续处理。'));
  }

  Future<bool> _confirmSessionAction({
    required String title,
    required String message,
    required String confirmLabel,
    bool destructive = false,
  }) async {
    return showSettingsConfirmDialog(
      context: context,
      title: title,
      message: message,
      confirmLabel: confirmLabel,
      destructive: destructive,
    );
  }

  Future<void> _hideSession(RemoteSessionModel session) async {
    final confirmed = await _confirmSessionAction(
      title: context.tr('隐藏任务'),
      message: context.tr('隐藏后，这条任务会从主列表移到“隐藏任务”区域，但历史和详情仍会保留。'),
      confirmLabel: context.tr('确认隐藏'),
    );
    if (!confirmed || !mounted) {
      return;
    }

    setState(() {
      _mutatingSession = true;
      _errorMessage = null;
    });

    try {
      final updated = await _gatewayApi.hideSession(
        widget.config,
        sessionId: session.id,
      );
      _upsertSession(updated);
    } catch (error) {
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _mutatingSession = false;
        });
      }
    }
  }

  Future<void> _unhideSession(RemoteSessionModel session) async {
    setState(() {
      _mutatingSession = true;
      _errorMessage = null;
    });

    try {
      final updated = await _gatewayApi.unhideSession(
        widget.config,
        sessionId: session.id,
      );
      _upsertSession(updated);
    } catch (error) {
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _mutatingSession = false;
        });
      }
    }
  }

  Future<void> _pinSession(RemoteSessionModel session) async {
    setState(() {
      _mutatingSession = true;
      _errorMessage = null;
    });

    try {
      final updated = await _gatewayApi.pinSession(
        widget.config,
        sessionId: session.id,
      );
      _upsertSession(updated);
    } catch (error) {
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _mutatingSession = false;
        });
      }
    }
  }

  Future<void> _unpinSession(RemoteSessionModel session) async {
    setState(() {
      _mutatingSession = true;
      _errorMessage = null;
    });

    try {
      final updated = await _gatewayApi.unpinSession(
        widget.config,
        sessionId: session.id,
      );
      _upsertSession(updated);
    } catch (error) {
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _mutatingSession = false;
        });
      }
    }
  }

  Future<String?> _showRenameSessionDialog(RemoteSessionModel session) async {
    final controller = TextEditingController(
      text: session.displayName?.trim().isNotEmpty == true
          ? session.displayName!.trim()
          : session.displayTitle,
    );
    try {
      return await showDialog<String?>(
        context: context,
        builder: (context) {
          return AppDialog(
            icon: Icons.edit_outlined,
            title: Text(context.tr('重命名任务')),
            content: TextField(
              controller: controller,
              autofocus: true,
              maxLength: 80,
              textInputAction: TextInputAction.done,
              decoration: InputDecoration(
                labelText: context.tr('任务名称'),
                helperText: context.tr('留空将恢复默认标题。'),
              ),
              onSubmitted: (_) =>
                  Navigator.of(context).pop(controller.text.trim()),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(context).pop(null),
                child: Text(context.tr('取消')),
              ),
              if (session.displayName?.trim().isNotEmpty == true)
                TextButton(
                  onPressed: () => Navigator.of(context).pop(''),
                  child: Text(context.tr('清除名称')),
                ),
              FilledButton(
                onPressed: () =>
                    Navigator.of(context).pop(controller.text.trim()),
                child: Text(context.tr('保存')),
              ),
            ],
          );
        },
      );
    } finally {
      controller.dispose();
    }
  }

  Future<void> _renameSession(RemoteSessionModel session) async {
    final displayName = await _showRenameSessionDialog(session);
    if (displayName == null || !mounted) {
      return;
    }

    setState(() {
      _mutatingSession = true;
      _errorMessage = null;
    });

    try {
      final updated = await _gatewayApi.updateSessionDisplayName(
        widget.config,
        sessionId: session.id,
        displayName: displayName,
      );
      _upsertSession(updated);
    } catch (error) {
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _mutatingSession = false;
        });
      }
    }
  }

  Future<void> _deleteSession(RemoteSessionModel session) async {
    final confirmed = await _confirmSessionAction(
      title: context.tr('删除任务'),
      message: context.tr('删除后，这条任务的会话记录、审批记录、选择题记录和事件历史都会一起清掉，且不能恢复。'),
      confirmLabel: context.tr('确认删除'),
      destructive: true,
    );
    if (!confirmed || !mounted) {
      return;
    }

    setState(() {
      _mutatingSession = true;
      _errorMessage = null;
    });

    try {
      await _gatewayApi.deleteSession(widget.config, sessionId: session.id);
      _sessionListController.removeAll([session.id]);
      setState(() {
        _sessions = _sessionListController.items;
        _selectedSessionId = _resolveSelectedSessionId(_sessions);
      });
      unawaited(_refreshSessionResultUnread());
      unawaited(_saveSessionListCache());
    } catch (error) {
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _mutatingSession = false;
        });
      }
    }
  }

  void _enterHiddenSessionManagement([RemoteSessionModel? initialSession]) {
    if (_mutatingSession || _deletingHiddenSessions) {
      return;
    }
    final initialId = initialSession?.id;
    setState(() {
      _hiddenSessionManagementMode = true;
      _hiddenSessionsExpanded = true;
      if (initialSession != null &&
          initialId != null &&
          canBatchDeleteHiddenSession(initialSession)) {
        _selectedHiddenSessionIds = {..._selectedHiddenSessionIds, initialId};
      }
    });
    unawaited(HapticFeedback.selectionClick());
  }

  void _exitHiddenSessionManagement() {
    if (!_hiddenSessionManagementMode && _selectedHiddenSessionIds.isEmpty) {
      return;
    }
    setState(() {
      _hiddenSessionManagementMode = false;
      _selectedHiddenSessionIds = <String>{};
    });
  }

  void _toggleHiddenSessionSelection(RemoteSessionModel session) {
    if (!canBatchDeleteHiddenSession(session) || _deletingHiddenSessions) {
      return;
    }
    setState(() {
      final next = {..._selectedHiddenSessionIds};
      if (!next.add(session.id)) {
        next.remove(session.id);
      }
      _selectedHiddenSessionIds = next;
    });
    unawaited(HapticFeedback.selectionClick());
  }

  void _toggleAllHiddenSessions(List<RemoteSessionModel> hiddenSessions) {
    if (_deletingHiddenSessions) {
      return;
    }
    final selectableIds = hiddenSessions
        .where(canBatchDeleteHiddenSession)
        .map((session) => session.id)
        .toSet();
    if (selectableIds.isEmpty) {
      return;
    }
    final allSelected = selectableIds.every(_selectedHiddenSessionIds.contains);
    setState(() {
      _selectedHiddenSessionIds = allSelected ? <String>{} : selectableIds;
    });
    unawaited(HapticFeedback.selectionClick());
  }

  Future<void> _deleteSelectedHiddenSessions() async {
    if (_deletingHiddenSessions) {
      return;
    }
    final selectableIds = _sessions
        .where(canBatchDeleteHiddenSession)
        .map((session) => session.id)
        .toSet();
    final selectedIds = _selectedHiddenSessionIds
        .where(selectableIds.contains)
        .toSet();
    if (selectedIds.isEmpty) {
      setState(() => _selectedHiddenSessionIds = <String>{});
      return;
    }

    final confirmed = await _confirmSessionAction(
      title: context.tr('彻底删除所选任务'),
      message: AppText.hiddenDeleteConfirmMessage(selectedIds.length),
      confirmLabel: context.tr('确认删除'),
      destructive: true,
    );
    if (!confirmed || !mounted) {
      return;
    }

    setState(() {
      _deletingHiddenSessions = true;
      _mutatingSession = true;
      _errorMessage = null;
    });

    try {
      final result = await _hiddenSessionBatchDeleter.delete(
        sessionIds: selectedIds,
        deleteSession: (sessionId) =>
            _gatewayApi.deleteSession(widget.config, sessionId: sessionId),
      );
      if (!mounted) {
        return;
      }

      _sessionListController.removeAll(result.deletedIds);
      setState(() {
        _sessions = _sessionListController.items;
        _selectedSessionId = _resolveSelectedSessionId(_sessions);
        _selectedHiddenSessionIds = result.failures.keys.toSet();
        _hiddenSessionManagementMode = result.failures.isNotEmpty;
      });

      if (result.deletedIds.isNotEmpty) {
        unawaited(_refreshSessionResultUnread());
        unawaited(_saveSessionListCache());
      }
      if (result.failures.isNotEmpty) {
        AppToast.showError(
          context,
          AppText.hiddenDeleteFailedCount(result.failures.length),
        );
      } else {
        AppToast.showSuccess(
          context,
          AppText.hiddenDeletedCount(result.deletedIds.length),
        );
      }
    } catch (error) {
      if (mounted) {
        AppToast.showError(
          context,
          error.toString().replaceFirst('Exception: ', ''),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _deletingHiddenSessions = false;
          _mutatingSession = false;
        });
      }
    }
  }

  void _upsertSession(RemoteSessionModel session) {
    _sessionListController.upsert(session);
    setState(() {
      _sessions = _sessionListController.items;
      _selectedSessionId = _resolveSelectedSessionId(_sessions);
      _lastRefreshAt = DateTime.now();
      _errorMessage = null;
    });
    _scheduleRequestedSessionOpen();
    unawaited(_refreshSessionResultUnread());
    unawaited(_saveSessionListCache());
  }

  Future<void> _refreshSessionResultUnread() async {
    final sequence = ++_sessionResultRefreshSequence;
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final markers = <String, String>{};
    for (final candidate in buildSessionEdgeCandidates(_sessions)) {
      final marker = sessionResultMarker(candidate.session);
      if (marker != null) {
        markers[candidate.session.id] = marker;
      }
    }

    try {
      await _sessionResultSeenStore.initializeNamespace(namespaceId, markers);
      final selectedId = _selectedSessionId;
      final selectedMarker = selectedId == null ? null : markers[selectedId];
      if (selectedId != null && selectedMarker != null) {
        await _sessionResultSeenStore.markSeen(
          namespaceId,
          selectedId,
          selectedMarker,
        );
      }
      final unread = await _sessionResultSeenStore.unreadSessionIds(
        namespaceId,
        markers,
      );
      unread.remove(selectedId);
      if (!_isCurrentNamespace(generation, namespaceId) ||
          sequence != _sessionResultRefreshSequence) {
        return;
      }
      if (!_sameStringSet(_unreadSessionIds, unread)) {
        setState(() {
          _unreadSessionIds = unread;
        });
      }
    } catch (_) {
      // 已读状态属于辅助体验，持久化失败不能影响会话列表和实时事件处理。
    }
  }

  String? _resolveSelectedSessionId(List<RemoteSessionModel> sessions) {
    return resolveStartupSelectedSessionId(
      sessions: sessions,
      currentSelectedSessionId: _selectedSessionId,
      lastInteractionAt: _lastSessionInteractionAt,
    );
  }

  void _scheduleRequestedSessionOpen() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        _applyRequestedSessionOpen();
      }
    });
  }

  void _applyRequestedSessionOpen() {
    final requestId = widget.requestedSessionRequestId;
    if (requestId <= _handledSessionOpenRequestId) {
      return;
    }
    final sessionId = widget.requestedSessionId?.trim() ?? '';
    if (sessionId.isEmpty) {
      _handledSessionOpenRequestId = requestId;
      return;
    }

    for (final session in _sessions) {
      if (session.id == sessionId && !session.isHidden) {
        _handledSessionOpenRequestId = requestId;
        // 通知或深链与列表点击一致：退出草稿视图，但保留本地输入。
        unawaited(_openSession(session));
        return;
      }
    }
    if (_loading) {
      return;
    }

    _handledSessionOpenRequestId = requestId;
    AppToast.showError(context, context.tr('会话暂不可用，可能已被移除。'));
  }

  void _markSessionInteraction(String? sessionId) {
    setState(() {
      _selectedSessionId = sessionId;
      _lastSessionInteractionAt = DateTime.now();
    });
    _markSessionResultSeen(sessionId);
    unawaited(_saveSessionListCache());
  }

  void _markSessionResultSeen(String? sessionId) {
    if (sessionId == null || sessionId.isEmpty) {
      return;
    }
    _sessionResultRefreshSequence += 1;
    if (_unreadSessionIds.contains(sessionId)) {
      setState(() {
        _unreadSessionIds = {..._unreadSessionIds}..remove(sessionId);
      });
    }

    RemoteSessionModel? session;
    for (final item in _sessions) {
      if (item.id == sessionId) {
        session = item;
        break;
      }
    }
    final marker = session == null ? null : sessionResultMarker(session);
    if (marker == null) {
      return;
    }
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    unawaited(
      _persistSeenResult(
        generation: generation,
        namespaceId: namespaceId,
        sessionId: sessionId,
        marker: marker,
      ),
    );
  }

  Future<void> _persistSeenResult({
    required int generation,
    required String namespaceId,
    required String sessionId,
    required String marker,
  }) async {
    try {
      await _sessionResultSeenStore.markSeen(namespaceId, sessionId, marker);
      if (_isCurrentNamespace(generation, namespaceId)) {
        await _refreshSessionResultUnread();
      }
    } catch (_) {
      // 已读写入失败保持静默，避免阻塞用户切换会话。
    }
  }

  Future<void> _saveSessionListCache() async {
    await widget.storageService.saveCachedSessionList(
      widget.config,
      namespaceId: widget.namespaceId,
      sessions: _sessions,
      selectedSessionId: _selectedSessionId,
      lastInteractionAt:
          _lastSessionInteractionAt ?? DateTime.fromMillisecondsSinceEpoch(0),
    );
  }

  RemoteSessionModel? get _selectedSession {
    final selectedId = _selectedSessionId;
    if (selectedId == null) {
      return null;
    }

    for (final session in _sessions) {
      if (session.id == selectedId && !session.isHidden) {
        return session;
      }
    }
    return null;
  }

  String _workspaceTail(String workspacePath) {
    final normalized = workspacePath.replaceAll('\\', '/');
    final parts = normalized
        .split('/')
        .where((item) => item.isNotEmpty)
        .toList();
    if (parts.isEmpty) {
      return workspacePath;
    }

    if (parts.length == 1) {
      return parts.first;
    }

    return '${parts[parts.length - 2]}/${parts.last}';
  }

  String get _selectedWorkspaceLabel {
    final current = _workspaceController.text.trim();
    if (current.isEmpty) {
      return AppText.current('默认工作区');
    }

    return _workspaceTail(current);
  }

  bool _isWorkspaceUnderRoot(String workspacePath, String root) {
    final workspace = workspacePath.replaceAll('\\', '/');
    final normalizedRoot = root.replaceAll('\\', '/');
    if (workspace == normalizedRoot) {
      return true;
    }
    final rootPrefix = normalizedRoot.endsWith('/')
        ? normalizedRoot
        : '$normalizedRoot/';
    return workspace.startsWith(rootPrefix);
  }

  Widget _buildWorkspaceRootChips(
    BuildContext context, {
    required bool compact,
  }) {
    final roots = _workspaceRoots
        .map((root) => root.trim())
        .where((root) => root.isNotEmpty)
        .toSet()
        .toList(growable: false);
    if (roots.length <= 1) {
      return const SizedBox.shrink();
    }

    final currentWorkspace = _workspaceController.text.trim();
    return Padding(
      padding: EdgeInsets.only(top: compact ? 7 : 10),
      child: Wrap(
        spacing: 8,
        runSpacing: 8,
        children: roots.map((root) {
          final selected =
              currentWorkspace.isNotEmpty &&
              _isWorkspaceUnderRoot(currentWorkspace, root);
          return ChoiceChip(
            label: Text(_workspaceTail(root)),
            selected: selected,
            tooltip: root,
            visualDensity: compact ? VisualDensity.compact : null,
            onSelected: _creating
                ? null
                : (_) {
                    _updateCreateSessionState(
                      () => _workspaceController.text = root,
                    );
                  },
          );
        }).toList(),
      ),
    );
  }

  String _serviceStatusLabel() {
    if (_loading) {
      return AppText.current('正在刷新');
    }

    if (_errorMessage != null) {
      return AppText.current('连接异常');
    }

    if (_sessions.any((session) => session.status == 'waiting-approval')) {
      return AppText.current('待你确认');
    }

    if (_sessions.any(
      (session) => session.status == 'running' || session.status == 'starting',
    )) {
      return AppText.current('正在处理');
    }

    return AppText.current('已连接');
  }

  String _serviceStatusWithPath() {
    final serviceStatus = _serviceStatusLabel();
    if (_errorMessage != null ||
        _connectionPath.kind == GatewayConnectionPathKind.unknown) {
      return serviceStatus;
    }
    return '$serviceStatus · '
        '${gatewayConnectionPathLabel(_connectionPath.kind)}';
  }

  SessionMascotState _homeMascotState() {
    if (_errorMessage != null) {
      return SessionMascotState.blocked;
    }

    if (_sessions.any((session) => session.status == 'waiting-approval')) {
      return SessionMascotState.waiting;
    }

    if (_sessions.any(
      (session) => session.status == 'running' || session.status == 'starting',
    )) {
      return SessionMascotState.working;
    }

    return SessionMascotState.idle;
  }

  String _homeMascotTitle({
    required int waitingApprovalCount,
    required int runningCount,
  }) {
    if (_errorMessage != null) {
      return AppText.current('连接遇到问题');
    }

    if (waitingApprovalCount > 0) {
      return AppText.homeWaitingTasks(waitingApprovalCount);
    }

    if (runningCount > 0) {
      return AppText.homeRunningTasks(runningCount);
    }

    return AppText.current('空闲中，可以开始新任务');
  }

  String? _homeMascotDescription({
    required int waitingApprovalCount,
    required int runningCount,
  }) {
    if (_errorMessage != null) {
      return AppText.current('请检查网关连接。');
    }

    if (waitingApprovalCount > 0) {
      return AppText.current('优先处理等待授权的任务。');
    }

    return null;
  }

  void _openSettingsScreen() {
    unawaited(
      _settingsNavigationGate.run(() async {
        await Navigator.of(context).push<void>(
          MaterialPageRoute(
            builder: (context) => SettingsScreen(
              namespace: widget.namespace,
              namespaceRepository: widget.namespaceRepository,
              storageService: widget.storageService,
              onNamespaceChanged: widget.onNamespaceChanged,
              serviceStatusLabel: _serviceStatusLabel(),
              lastRefreshAt: _lastRefreshAt,
              workspacePath: _workspaceController.text.trim(),
            ),
          ),
        );
        if (mounted) {
          await _loadSessions();
        }
      }),
    );
  }

  void _openConnectionDiagnostics() {
    unawaited(
      Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (context) => DiagnosticsScreen(
            config: widget.config,
            connectionLabel: _serviceStatusWithPath(),
            lastRefreshAt: _lastRefreshAt,
          ),
        ),
      ),
    );
  }

  bool _isSameGatewayConfig(AuthConfig left, AuthConfig right) {
    return left.baseUrl == right.baseUrl &&
        left.lanBaseUrl == right.lanBaseUrl &&
        left.connectionMode == right.connectionMode &&
        left.username == right.username &&
        left.token == right.token;
  }

  bool _isCurrentNamespace(int generation, String namespaceId) {
    return mounted &&
        generation == _namespaceGeneration &&
        namespaceId == widget.namespaceId;
  }

  void _showForegroundApprovalAlert(
    ApprovalRequestModel approval, {
    required String sessionId,
  }) {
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

    final session = _sessions.cast<RemoteSessionModel?>().firstWhere(
      (item) => item?.id == sessionId,
      orElse: () => null,
    );
    final alertMessage = _foregroundApprovalAlertService.buildMessage(
      sessionTitle: session?.displayTitle ?? AppText.current('有一个会话'),
      approval: approval,
    );

    AppToast.show(
      context,
      alertMessage,
      actionLabel: context.tr('查看'),
      onAction: () {
        final target = session;
        if (target != null) {
          _openSession(target);
        }
      },
    );
  }

  bool get _isRouteVisible => ModalRoute.of(context)?.isCurrent ?? true;

  Widget _buildInlineComposer(BuildContext context, {bool elevated = true}) {
    final colorScheme = Theme.of(context).colorScheme;
    final tokens = context.appThemeTokens;
    final composerTheme = Theme.of(context).extension<AppComposerTheme>();
    final canSubmit =
        !_creating &&
        _sessionProviderSelectionReady &&
        _promptController.text.trim().isNotEmpty &&
        (_creatingAssistantSession
            ? _assistantSessionCapability.supported
            : _workspaceController.text.trim().isNotEmpty &&
                  _sessionProviderSelectionReady);
    final compact = MediaQuery.sizeOf(context).width <= 380;

    void refreshComposer() {
      _updateCreateSessionState(() {});
    }

    Future<void> submitComposer() async {
      if (!canSubmit) {
        return;
      }
      final creation = _createSession();
      refreshComposer();
      await creation;
      refreshComposer();
    }

    return Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 10 : 14,
        compact ? 10 : 14,
        compact ? 10 : 14,
        compact ? 10 : 14,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (elevated)
            Text(
              context.tr('新建会话'),
              style: Theme.of(context).textTheme.titleSmall?.copyWith(
                color: tokens.primary,
                fontWeight: FontWeight.w700,
                letterSpacing: 0,
              ),
            ),
          SizedBox(height: compact ? 8 : 10),
          Center(
            child: SessionTypeSelector(
              selected: _selectedSessionType,
              assistantSupported: _assistantSessionCapability.supported,
              assistantUnavailableReason: _loadingSessionCreationPreferences
                  ? context.tr('正在确认日常助手能力。')
                  : _assistantUnavailableReason,
              enabled: !_creating && !_loadingSessionCreationPreferences,
              compact: compact,
              onChanged: (value) {
                _selectSessionType(value);
              },
            ),
          ),
          SizedBox(height: compact ? 7 : 10),
          SessionCreationControls(
            workspace: _creatingAssistantSession
                ? null
                : SessionWorkspaceTextButton(
                    label: _selectedWorkspaceLabel,
                    path: _workspaceController.text.trim(),
                    onPressed: _creating
                        ? null
                        : () async {
                            await _pickWorkspacePath();
                            refreshComposer();
                          },
                  ),
            provider: SessionProviderSelector(
              namespaceId: widget.namespaceId,
              config: widget.config,
              repository: _agentProviderRepository,
              selectedProvider: _selectedProvider,
              selectedProviderConfigId: _selectedProviderConfigId,
              sessionType: _selectedSessionType.wireValue,
              enabled: !_creating,
              textOnly: true,
              onChanged: _selectSessionProvider,
              onReadyChanged: _setSessionProviderSelectionReady,
            ),
            runtime: _buildNewSessionRuntimeSelector(),
          ),
          if (!_creatingAssistantSession &&
              _selectedProviderCapabilities.features.agentPresets &&
              (_selectedProviderConfigId?.trim().isNotEmpty ?? false)) ...[
            SizedBox(height: compact ? 7 : 10),
            SessionAgentPresetSelector(
              provider: _selectedProvider,
              providerConfigId: _selectedProviderConfigId,
              selectedPreset: _selectedAgentPreset,
              enabled: !_creating,
              supported: _selectedProviderCapabilities.features.agentPresets,
              compact: compact,
              loadPresets: () => _gatewayApi.fetchAgentPresets(
                widget.config,
                _selectedProviderConfigId!,
              ),
              onChanged: (value) {
                if (mounted && _selectedAgentPreset != value) {
                  _updateCreateSessionState(() => _selectedAgentPreset = value);
                }
              },
            ),
          ],
          if (!_creatingAssistantSession)
            _buildWorkspaceRootChips(context, compact: compact),
          SizedBox(height: compact ? 7 : 10),
          Builder(
            builder: (context) {
              final fastModeActive =
                  (_creatingAssistantSession ||
                      _selectedProviderCapabilities
                          .runtimeConfig
                          .serviceTier) &&
                  _newSessionRuntimeConfig.serviceTier == 'fast';
              final ultraModeActive =
                  (_creatingAssistantSession ||
                      _selectedProviderCapabilities
                          .runtimeConfig
                          .reasoningEffort) &&
                  _newSessionRuntimeConfig.reasoningEffort
                          ?.trim()
                          .toLowerCase() ==
                      'ultra';
              final composerRadius = BorderRadius.circular(compact ? 24 : 28);
              final composerBox = Container(
                padding: EdgeInsets.all(compact ? 3 : 4),
                decoration:
                    composerTheme?.decorationFor(
                      hasFocus: _promptFocusNode.hasFocus,
                    ) ??
                    BoxDecoration(
                      color: tokens.surface,
                      borderRadius: composerRadius,
                      boxShadow: [
                        BoxShadow(
                          color: tokens.primary.withValues(
                            alpha: canSubmit ? 0.1 : 0.05,
                          ),
                          blurRadius: 22,
                          offset: const Offset(0, 10),
                        ),
                      ],
                      border: Border.all(
                        color: tokens.primary.withValues(
                          alpha: canSubmit ? 0.08 : 0.05,
                        ),
                      ),
                    ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(
                      child: TextField(
                        key: const ValueKey('session-create-prompt'),
                        controller: _promptController,
                        focusNode: _promptFocusNode,
                        enabled: !_creating,
                        // 只改变空输入的默认行数，保留草稿页造型、换行和八行扩展。
                        minLines: 1,
                        maxLines: elevated ? (compact ? 2 : 3) : 8,
                        textInputAction: TextInputAction.newline,
                        onChanged: (_) => refreshComposer(),
                        onTapOutside: (_) => _dismissPromptKeyboard(),
                        onSubmitted: (_) {
                          if (canSubmit) {
                            unawaited(submitComposer());
                          }
                        },
                        decoration: InputDecoration(
                          hintText: context.tr(
                            _creatingAssistantSession ? '想聊点什么？' : '描述一下你现在要做什么',
                          ),
                          hintMaxLines: 1,
                          border: InputBorder.none,
                          // 首页与会话页都由外层表面绘制聚焦边框。
                          focusedBorder: composerTheme == null
                              ? null
                              : InputBorder.none,
                          fillColor: composerTheme == null
                              ? null
                              : Colors.transparent,
                          hintStyle: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(color: colorScheme.onSurfaceVariant),
                          contentPadding: EdgeInsets.fromLTRB(
                            16,
                            compact ? 10 : 12,
                            12,
                            compact ? 10 : 12,
                          ),
                        ),
                      ),
                    ),
                    SizedBox(
                      width: 44,
                      height: compact ? 42 : 52,
                      child: (_promptFocusNode.hasFocus || !elevated)
                          ? IconButton(
                              tooltip: context.tr('收起键盘'),
                              onPressed: _dismissPromptKeyboard,
                              visualDensity: compact
                                  ? VisualDensity.compact
                                  : VisualDensity.standard,
                              icon: const Icon(Icons.keyboard_hide_rounded),
                            )
                          : const SizedBox.shrink(),
                    ),
                    SizedBox(
                      width: compact ? 42 : 52,
                      height: compact ? 42 : 52,
                      child: FilledButton(
                        key: const ValueKey('session-create-send'),
                        onPressed: canSubmit
                            ? () => unawaited(submitComposer())
                            : null,
                        style: FilledButton.styleFrom(
                          backgroundColor: tokens.primary,
                          foregroundColor: tokens.onDarkAction,
                          padding: EdgeInsets.zero,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(
                              compact ? 20 : 24,
                            ),
                          ),
                          elevation: 0,
                        ),
                        child: Icon(
                          _creating ? Icons.more_horiz : Icons.arrow_upward_rounded,
                          size: 20,
                          semanticLabel: context.tr('发送'),
                        ),
                      ),
                    ),
                  ],
                ),
              );
              if (!fastModeActive && !ultraModeActive) {
                return composerBox;
              }
              return Stack(
                children: [
                  composerBox,
                  Positioned.fill(
                    child: SessionInputModeAura(
                      fastEnabled: fastModeActive,
                      ultraEnabled: ultraModeActive,
                      borderRadius: composerRadius,
                    ),
                  ),
                ],
              );
            },
          ),
        ],
      ),
    );
  }

  Widget _buildActiveOverview(
    BuildContext context,
    SessionDrawerSummary summary,
  ) {
    final compact = MediaQuery.sizeOf(context).width <= 380;
    final description = _homeMascotDescription(
      waitingApprovalCount: summary.waitingApprovalCount,
      runningCount: summary.runningCount,
    );

    return Row(
      children: [
        SessionMascotIndicator(
          state: _homeMascotState(),
          size: compact ? 34 : 42,
          compact: true,
          showBadge: true,
        ),
        SizedBox(width: compact ? 10 : 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                _homeMascotTitle(
                  waitingApprovalCount: summary.waitingApprovalCount,
                  runningCount: summary.runningCount,
                ),
                style: Theme.of(
                  context,
                ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
              ),
              if (description != null) ...[
                const SizedBox(height: 4),
                Text(
                  description,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                    height: 1.35,
                  ),
                ),
              ],
              if (_errorMessage == null &&
                  _connectionPath.kind == GatewayConnectionPathKind.relay) ...[
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: GatewayConnectionPathBadge(
                    snapshot: _connectionPath,
                    namespaceName: widget.namespace.name,
                    onOpenDiagnostics: _openConnectionDiagnostics,
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildErrorCard(BuildContext context) {
    if (_errorMessage == null) {
      return const SizedBox.shrink();
    }

    return Padding(
      padding: const EdgeInsets.all(2),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            context.tr('当前刷新失败'),
            style: Theme.of(context).textTheme.titleMedium,
          ),
          const SizedBox(height: 8),
          Text(_errorMessage!),
          const SizedBox(height: 14),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              FilledButton.icon(
                onPressed: _loadSessions,
                icon: const Icon(Icons.refresh),
                label: Text(context.tr('重新刷新')),
              ),
              OutlinedButton.icon(
                onPressed: _openSettingsScreen,
                icon: const Icon(Icons.cloud_sync_outlined),
                label: Text(context.tr('网关连接')),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Future<void> _openCreateSessionDraftForWorkspace([
    String? workspacePath,
  ]) async {
    _shellScaffoldKey.currentState?.closeDrawer();
    if (_sessionCreateDraftOpen) return;
    final requestedWorkspace = (workspacePath ?? '').trim();
    _dismissPromptKeyboard();
    setState(() {
      if (requestedWorkspace.isNotEmpty) {
        _selectedSessionType = SessionType.development;
        _workspaceController.text = requestedWorkspace;
      } else if (_workspaceController.text.trim().isEmpty) {
        _workspaceController.text = _defaultWorkspaceRoot;
      }
      _errorMessage = null;
      _sessionCreateDraftOpen = true;
      if (!_sessionCreateDraftInitialized) {
        _sessionCreateDraftInitialized = true;
        _sessionProviderSelectionReady = false;
        _newSessionRuntimeConfig = _newSessionRuntimeConfig.forNewSession();
        _newSessionRuntimeGeneration += 1;
      }
    });
    if (requestedWorkspace.isNotEmpty) {
      unawaited(
        widget.storageService.saveLastSessionType(SessionType.development),
      );
    }
  }

  Widget _buildSessionCreationPane(BuildContext context) => SessionCreationPane(
    revision: _sessionCreateDraftRevision,
    onOpenSessionList: () => _shellScaffoldKey.currentState?.openDrawer(),
    builder: (context) => Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        _buildInlineComposer(context, elevated: false),
        if (_errorMessage != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
            child: _buildErrorCard(context),
          ),
      ],
    ),
  );

  Future<void> _showNamespaceQuickSwitch(BuildContext anchorContext) async {
    await _namespaceSwitchGate.run(() async {
      try {
        final state = await widget.namespaceRepository.load();
        if (!mounted) {
          return;
        }
        final namespaces = state.namespaces.isEmpty
            ? [widget.namespace]
            : state.namespaces;
        if (!anchorContext.mounted) {
          return;
        }
        final selected = await showGatewayNamespaceQuickSwitchMenu(
          context: anchorContext,
          currentNamespace: widget.namespace,
          namespaces: namespaces,
          onActivate: widget.namespaceRepository.activate,
          onActivationFailed: () =>
              AppToast.showError(context, context.tr('切换空间失败，请重试。')),
        );
        if (!mounted || selected == null || selected.id == widget.namespaceId) {
          return;
        }
        _shellScaffoldKey.currentState?.closeDrawer();
        widget.onNamespaceChanged(selected);
      } catch (_) {
        if (mounted) {
          AppToast.showError(context, context.tr('切换空间失败，请重试。'));
        }
      }
    });
  }

  void _handleSessionDrawerChanged(bool isOpened) {
    if (isOpened) {
      final now = DateTime.now();
      if (!shouldRefreshSessionDrawer(
        lastRefreshAt: _lastDrawerRefreshAt,
        now: now,
      )) {
        return;
      }

      _lastDrawerRefreshAt = now;
      // 侧栏先展示现有数据；会话和 Token 在后台对账，避免打开动画等待网络。
      unawaited(_loadSessions());
      unawaited(_loadTodayTokenUsage(forceRefresh: true));
      return;
    }

    if (_hiddenSessionManagementMode && !_deletingHiddenSessions) {
      _exitHiddenSessionManagement();
    }
  }

  Widget _buildSessionDrawer(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    final drawerWidth = size.width <= 480 ? size.width * 0.88 : 390.0;
    final visibleSessions = _sessions
        .where((session) => !session.isHidden)
        .toList();
    final groups = buildWorkspaceSessionGroups(visibleSessions);
    final sections = buildSessionListSections(groups);
    final hiddenSessions = _sessions
        .where((session) => session.isHidden)
        .toList(growable: false);
    final hiddenConversationSessions = hiddenSessions
        .where((session) => session.isAssistant)
        .toList(growable: false);
    final hiddenDevelopmentSessions = hiddenSessions
        .where((session) => !session.isAssistant)
        .toList(growable: false);
    final selectableHiddenIds = hiddenSessions
        .where(canBatchDeleteHiddenSession)
        .map((session) => session.id)
        .toSet();
    final selectedHiddenIds = _selectedHiddenSessionIds
        .where(selectableHiddenIds.contains)
        .toSet();
    final allSelectableHiddenSessionsSelected =
        selectableHiddenIds.isNotEmpty &&
        selectedHiddenIds.length == selectableHiddenIds.length;
    final pageSummary = _sessionListController.activeSummary;
    final drawerSummary = pageSummary == null
        ? buildSessionDrawerSummary(_sessions)
        : SessionDrawerSummary(
            visibleCount: pageSummary.totalCount,
            waitingApprovalCount: pageSummary.waitingApprovalCount,
            runningCount: pageSummary.runningCount,
            resumableCount: pageSummary.resumableCount,
            historyOnlyCount: pageSummary.historyOnlyCount,
          );
    final visibleItemBuilders = _buildVisibleSessionItemBuilders(sections);
    final hiddenItemBuilders = _buildHiddenSessionItemBuilders(
      hiddenConversationSessions: hiddenConversationSessions,
      hiddenDevelopmentSessions: hiddenDevelopmentSessions,
    );
    final anyVisibleSectionExpanded = sections.any(
      (section) => !_isSessionListSectionCollapsed(section),
    );

    return Drawer(
      width: drawerWidth,
      child: SafeArea(
        // 底部安全区交由 SessionDrawerActionBar / HiddenSessionBatchDeleteBar 处理，让底栏渐隐直铺手势横条下方。
        bottom: false,
        child: Column(
          children: [
            _buildDrawerHeader(context),
            // 空间和全局入口固定在顶部，不随会话列表滚走。
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 4, 14, 10),
              child: GatewayNamespaceQuickSwitchButton(
                namespace: widget.namespace,
                enabled: !_namespaceSwitchGate.isRunning,
                onPressed: (anchorContext) =>
                    unawaited(_showNamespaceQuickSwitch(anchorContext)),
              ),
            ),
            Expanded(
              child: RefreshIndicator(
                onRefresh: _loadSessions,
                child: CustomScrollView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  slivers: [
                    SliverPadding(
                      padding: const EdgeInsets.fromLTRB(14, 4, 14, 0),
                      sliver: SliverList(
                        delegate: SliverChildListDelegate.fixed([
                          if (_errorMessage != null) ...[
                            _buildErrorCard(context),
                            const SizedBox(height: 10),
                          ],
                          TokenUsageDrawerSummary(
                            data: _todayTokenUsage,
                            loading: _loadingTodayTokenUsage,
                            onTap: () => unawaited(_openTokenUsageDashboard()),
                          ),
                          const SizedBox(height: 12),
                          _buildActiveOverview(context, drawerSummary),
                          const SizedBox(height: 10),
                          if (_loading && visibleSessions.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: ClipRRect(
                                borderRadius: BorderRadius.circular(2),
                                child: LinearProgressIndicator(
                                  minHeight: 2,
                                  backgroundColor: Colors.transparent,
                                  color: Theme.of(
                                    context,
                                  ).colorScheme.primary.withValues(alpha: 0.5),
                                ),
                              ),
                            ),
                          if (_loading && visibleSessions.isEmpty)
                            const _SessionListLoadingView()
                          else if (sections.isEmpty)
                            _DrawerEmptySessionsCard(
                              message: context.tr('当前还没有任务。'),
                            ),
                        ]),
                      ),
                    ),
                    if (visibleItemBuilders.isNotEmpty)
                      SliverPadding(
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        sliver: LazySessionSliverList(
                          itemCount: visibleItemBuilders.length,
                          itemBuilder: (context, index) =>
                              visibleItemBuilders[index](context),
                        ),
                      ),
                    if (_sessionListController.activeHasMore ||
                        _sessionListController.loadingActiveMore ||
                        _sessionListController.activeLoadMoreError != null)
                      SliverPadding(
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        sliver: SliverToBoxAdapter(
                          child: _SessionPageLoadMoreTrigger(
                            key: const ValueKey('active-session-page-trigger'),
                            loading: _sessionListController.loadingActiveMore,
                            hasMore: _sessionListController.activeHasMore,
                            hasError:
                                _sessionListController.activeLoadMoreError !=
                                null,
                            autoLoad:
                                anyVisibleSectionExpanded || sections.isEmpty,
                            onLoadMore: () => unawaited(
                              _loadMoreSessions(SessionVisibility.active),
                            ),
                          ),
                        ),
                      ),
                    if (hiddenSessions.isNotEmpty) ...[
                      const SliverToBoxAdapter(child: SizedBox(height: 6)),
                      SliverPadding(
                        padding: const EdgeInsets.symmetric(horizontal: 14),
                        sliver: SliverToBoxAdapter(
                          child: _HiddenSessionSectionHeader(
                            count: hiddenSessions.length,
                            hasMore: _sessionListController.hiddenHasMore,
                            expanded: _hiddenSessionsExpanded,
                            managementMode: _hiddenSessionManagementMode,
                            selectedCount: selectedHiddenIds.length,
                            allSelected: allSelectableHiddenSessionsSelected,
                            canManage: selectableHiddenIds.isNotEmpty,
                            onManage: _enterHiddenSessionManagement,
                            onCloseManagement: _exitHiddenSessionManagement,
                            onToggleAll: () =>
                                _toggleAllHiddenSessions(hiddenSessions),
                            onToggleExpanded: () {
                              setState(() {
                                _hiddenSessionsExpanded =
                                    !_hiddenSessionsExpanded;
                              });
                            },
                          ),
                        ),
                      ),
                      if ((_hiddenSessionsExpanded ||
                              _hiddenSessionManagementMode) &&
                          hiddenItemBuilders.isNotEmpty)
                        SliverPadding(
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          sliver: LazySessionSliverList(
                            itemCount: hiddenItemBuilders.length,
                            itemBuilder: (context, index) =>
                                hiddenItemBuilders[index](context),
                          ),
                        ),
                      if ((_hiddenSessionsExpanded ||
                              _hiddenSessionManagementMode) &&
                          (_sessionListController.hiddenHasMore ||
                              _sessionListController.loadingHiddenMore ||
                              _sessionListController.hiddenLoadMoreError !=
                                  null))
                        SliverPadding(
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          sliver: SliverToBoxAdapter(
                            child: _SessionPageLoadMoreTrigger(
                              key: const ValueKey(
                                'hidden-session-page-trigger',
                              ),
                              loading: _sessionListController.loadingHiddenMore,
                              hasMore: _sessionListController.hiddenHasMore,
                              hasError:
                                  _sessionListController.hiddenLoadMoreError !=
                                  null,
                              autoLoad: true,
                              onLoadMore: () => unawaited(
                                _loadMoreSessions(SessionVisibility.hidden),
                              ),
                            ),
                          ),
                        ),
                    ],
                    const SliverToBoxAdapter(child: SizedBox(height: 12)),
                  ],
                ),
              ),
            ),
            if (_hiddenSessionManagementMode && hiddenSessions.isNotEmpty)
              HiddenSessionBatchDeleteBar(
                selectedCount: selectedHiddenIds.length,
                deleting: _deletingHiddenSessions,
                onDelete: () => unawaited(_deleteSelectedHiddenSessions()),
              )
            else
              SessionDrawerActionBar(
                creating: _creating,
                onCreate: () => _openCreateSessionDraftForWorkspace(),
                importing: _importing,
                onImport: _showImportThreadsSheet,
                onSettings: _openSettingsScreen,
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildDrawerHeader(BuildContext context) =>
      SessionDrawerFloatingHeader(
        brand: const AppBrandMark(size: 28),
        status: _serviceStatusWithPath(),
        onOpenQuota: (anchorContext) => unawaited(
          showProviderQuotaSummarySheet(
            context,
            config: widget.config,
            gatewayApi: _gatewayApi,
            anchorContext: anchorContext,
          ),
        ),
      );

  List<WidgetBuilder> _buildVisibleSessionItemBuilders(
    List<SessionListSection> sections,
  ) {
    final builders = <WidgetBuilder>[];
    for (final section in sections) {
      final collapsed = _isSessionListSectionCollapsed(section);
      builders.add(
        (_) => SessionListSectionHeader(
          icon: section.isConversationSection
              ? Icons.chat_bubble_outline_rounded
              : Icons.code_rounded,
          title: section.title,
          count: section.count,
          collapsed: collapsed,
          onTap: () => unawaited(_toggleSessionListSectionCollapsed(section)),
        ),
      );
      if (!collapsed) {
        builders.add((_) => const SizedBox(height: 6));
        if (section.isConversationSection) {
          for (final session in section.sessions) {
            builders.add((_) => _buildDrawerSessionTile(session));
          }
        } else {
          for (final group in section.workspaceGroups) {
            builders.add((_) => _buildWorkspaceGroupHeader(group));
            if (!_isWorkspaceGroupCollapsed(group)) {
              builders.add((_) => const SizedBox(height: 8));
              for (final session in group.sessions) {
                builders.add((_) => _buildDrawerSessionTile(session));
              }
            }
            builders.add((_) => const SizedBox(height: 14));
          }
        }
      }
      builders.add((_) => const SizedBox(height: 10));
    }
    return builders;
  }

  List<WidgetBuilder> _buildHiddenSessionItemBuilders({
    required List<RemoteSessionModel> hiddenConversationSessions,
    required List<RemoteSessionModel> hiddenDevelopmentSessions,
  }) {
    final builders = <WidgetBuilder>[];
    void addGroup({
      required IconData icon,
      required String title,
      required List<RemoteSessionModel> sessions,
    }) {
      if (sessions.isEmpty) return;
      builders.add((_) => _HiddenSessionTypeHeader(icon: icon, title: title));
      for (final session in sessions) {
        builders.add((_) => _buildHiddenDrawerSessionTile(session));
      }
      builders.add((_) => const SizedBox(height: 8));
    }

    addGroup(
      icon: Icons.chat_bubble_outline_rounded,
      title: context.tr('对话'),
      sessions: hiddenConversationSessions,
    );
    addGroup(
      icon: Icons.code_rounded,
      title: context.tr('研发'),
      sessions: hiddenDevelopmentSessions,
    );
    return builders;
  }

  Widget _buildWorkspaceGroupHeader(WorkspaceSessionGroup group) {
    final tokens = context.appThemeTokens;
    final collapsed = _isWorkspaceGroupCollapsed(group);
    final activeColor = group.priority >= 3
        ? tokens.warning
        : group.priority >= 2
        ? tokens.primary
        : group.priority >= 1
        ? tokens.success
        : tokens.textMuted;

    return Row(
      children: [
        Expanded(
          child: Tooltip(
            message: context.tr(collapsed ? '展开目录' : '收起目录'),
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                borderRadius: BorderRadius.circular(12),
                onTap: () => unawaited(_toggleWorkspaceGroupCollapsed(group)),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(0, 6, 6, 6),
                  child: Row(
                    children: [
                      AnimatedRotation(
                        turns: collapsed ? -0.25 : 0,
                        duration: AppMotion.resolve(
                          context,
                          AppMotion.standard,
                        ),
                        curve: AppMotion.stateCurve,
                        child: Icon(
                          Icons.keyboard_arrow_down_rounded,
                          size: 20,
                          color: tokens.textMuted,
                        ),
                      ),
                      const SizedBox(width: 2),
                      if (group.isAssistantGroup)
                        Icon(
                          Icons.chat_bubble_outline_rounded,
                          size: 17,
                          color: activeColor,
                        )
                      else
                        Container(
                          width: 8,
                          height: 8,
                          decoration: BoxDecoration(
                            color: activeColor,
                            borderRadius: BorderRadius.circular(999),
                          ),
                        ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              group.title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.titleSmall
                                  ?.copyWith(fontWeight: FontWeight.w600),
                            ),
                            if (group.workspacePath.isNotEmpty)
                              WorkspacePathText(
                                path: group.workspacePath,
                                style: Theme.of(context).textTheme.bodySmall
                                    ?.copyWith(color: tokens.textMuted),
                              ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        '${group.count}',
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.textMuted,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
        if (!group.isAssistantGroup)
          IconButton(
            tooltip: context.tr('在此目录新建'),
            visualDensity: VisualDensity.compact,
            onPressed: () =>
                _openCreateSessionDraftForWorkspace(group.workspacePath),
            icon: const Icon(Icons.add_rounded),
          ),
      ],
    );
  }

  Future<void> _showDrawerSessionActionMenu(
    BuildContext anchorContext,
    RemoteSessionModel session,
  ) async {
    if (_mutatingSession || _deletingHiddenSessions || _branchingFromDrawer) {
      return;
    }
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final action = await showSessionDrawerActions(
      context: anchorContext,
      session: session,
      canManageHidden: canBatchDeleteHiddenSession(session),
      canBranch: _canBranchFromDrawer(session),
    );
    if (!_isCurrentNamespace(generation, namespaceId) || action == null) {
      return;
    }
    _handleDrawerSessionAction(action, session);
  }

  Widget _buildDrawerSessionTile(RemoteSessionModel session) =>
      SessionDrawerSessionTile(
        key: ValueKey('session-drawer-session-${session.id}'),
        session: session,
        selected: session.id == _selectedSessionId,
        onOpen: () => _openSession(session),
        onShowActions: _mutatingSession || _branchingFromDrawer
            ? null
            : (anchor) =>
                  unawaited(_showDrawerSessionActionMenu(anchor, session)),
      );

  Widget _buildHiddenDrawerSessionTile(RemoteSessionModel session) {
    final tokens = context.appThemeTokens;
    final canSelect = canBatchDeleteHiddenSession(session);
    final selected =
        canSelect && _selectedHiddenSessionIds.contains(session.id);

    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Material(
        color: selected
            ? tokens.primarySoft.withValues(alpha: 0.58)
            : Colors.transparent,
        borderRadius: AppLayoutTokens.panelRadius,
        child: Builder(
          builder: (anchor) => ListTile(
            key: ValueKey('hidden-session-drawer-session-${session.id}'),
            dense: true,
            minTileHeight: 48,
            minLeadingWidth: 22,
            horizontalTitleGap: 8,
            shape: const RoundedRectangleBorder(
              borderRadius: AppLayoutTokens.panelRadius,
            ),
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 12,
              vertical: 6,
            ),
            onTap: _hiddenSessionManagementMode
                ? () => _toggleHiddenSessionSelection(session)
                : null,
            // 隐藏区同样长按打开菜单；进入管理模式后继续沿用原有多选流程。
            onLongPress:
                _mutatingSession ||
                    _deletingHiddenSessions ||
                    _branchingFromDrawer
                ? null
                : _hiddenSessionManagementMode
                ? (canSelect
                      ? () => _enterHiddenSessionManagement(session)
                      : null)
                : () =>
                      unawaited(_showDrawerSessionActionMenu(anchor, session)),
            leading: _hiddenSessionManagementMode
                ? HiddenSessionSelectionIndicator(
                    selected: selected,
                    enabled: canSelect && !_deletingHiddenSessions,
                  )
                : Icon(
                    Icons.visibility_off_outlined,
                    size: 20,
                    color: tokens.textMuted,
                  ),
            title: Text(
              session.displayTitle,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(
                context,
              ).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w500),
            ),
          ),
        ),
      ),
    );
  }

  bool _canBranchFromDrawer(RemoteSessionModel session) =>
      !_branchingFromDrawer &&
      canBranchDrawerSession(
        session,
        _agentProviderRepository.peek(widget.namespaceId, widget.config),
      );

  Future<void> _branchFromDrawer(RemoteSessionModel session) async {
    if (!_canBranchFromDrawer(session)) return;
    final generation = _namespaceGeneration;
    final namespaceId = widget.namespaceId;
    final interactionAt = _lastSessionInteractionAt;
    final selectedId = _selectedSessionId;
    final route = ModalRoute.of(context);
    setState(() => _branchingFromDrawer = true);
    try {
      final options = drawerBranchOptions(
        session,
        _agentProviderRepository.peek(namespaceId, widget.config),
      );
      final branch = await branchWithProviderChoice(
        context: context,
        source: session,
        namespaceId: namespaceId,
        config: widget.config,
        controller: _drawerBranchController,
        allowNative: options.native,
        allowHandoff: options.handoff,
        loadCatalog: () => _gatewayApi.fetchRuntimeModels(widget.config),
        isCurrent: () =>
            mounted &&
            _isCurrentNamespace(generation, namespaceId) &&
            _selectedSessionId == selectedId &&
            route?.isCurrent == true,
      );
      if (!_isCurrentNamespace(generation, namespaceId) || branch == null) {
        return;
      }
      // 创建期间允许继续阅读、切换聊天或打开设置；迟到结果只更新列表。
      final shouldOpen =
          _selectedSessionId == selectedId &&
          _lastSessionInteractionAt == interactionAt &&
          route?.isCurrent == true &&
          !_sessionCreateDraftOpen;
      _upsertSession(branch);
      if (shouldOpen) await _openSession(branch);
    } catch (error) {
      if (!mounted || !_isCurrentNamespace(generation, namespaceId)) return;
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    } finally {
      if (mounted) setState(() => _branchingFromDrawer = false);
    }
  }

  void _handleDrawerSessionAction(String action, RemoteSessionModel session) {
    switch (action) {
      case 'copy':
        unawaited(_copyPrompt(session));
      case 'restart':
        unawaited(_restartFromSession(session));
      case 'branch':
        unawaited(_branchFromDrawer(session));
      case 'hide':
        unawaited(_hideSession(session));
      case 'pin':
        unawaited(_pinSession(session));
      case 'unpin':
        unawaited(_unpinSession(session));
      case 'rename':
        unawaited(_renameSession(session));
      case 'unhide':
        unawaited(_unhideSession(session));
      case 'delete':
        unawaited(_deleteSession(session));
      case 'manage':
        _enterHiddenSessionManagement(session);
    }
  }

  Widget _buildLoadingConversationHome(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Center(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(24, 28, 24, 32),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const RunningMascotIndicator(size: 54, showBadge: true),
              const SizedBox(height: 18),
              Text(
                context.tr('正在加载任务'),
                textAlign: TextAlign.center,
                style: Theme.of(
                  context,
                ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 8),
              Text(
                context.tr('请稍等。'),
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                  color: tokens.textMuted,
                  height: 1.45,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final selectedSession = _selectedSession;
    final screenWidth = MediaQuery.sizeOf(context).width;
    final edgeCandidates = buildSessionEdgeCandidates(_sessions);
    final relayTitleAccessory =
        _errorMessage == null &&
            _connectionPath.kind == GatewayConnectionPathKind.relay
        ? GatewayConnectionPathBadge(
            snapshot: _connectionPath,
            namespaceName: widget.namespace.name,
            onOpenDiagnostics: _openConnectionDiagnostics,
            iconOnly: true,
          )
        : null;
    late final Widget conversationContent;
    if (_sessionCreateDraftOpen || (selectedSession == null && !_loading)) {
      conversationContent = KeyedSubtree(
        key: ValueKey(('sessions-create-draft', widget.namespaceId)),
        child: _buildSessionCreationPane(context),
      );
    } else if (selectedSession == null) {
      conversationContent = KeyedSubtree(
        key: ValueKey(
          _loading && _sessions.isEmpty
              ? 'sessions-home-loading'
              : 'sessions-home-empty',
        ),
        child: _buildLoadingConversationHome(context),
      );
    } else {
      // 会话之间切换时保持同一详情状态节点，避免动画重建导致 WebSocket 重连。
      conversationContent = KeyedSubtree(
        key: const ValueKey('sessions-home-conversation'),
        child: SessionConversationPane(
          namespaceId: widget.namespaceId,
          config: widget.config,
          initialSession: selectedSession,
          onOpenSessionList: () => _shellScaffoldKey.currentState?.openDrawer(),
          onSessionInteraction: () =>
              _markSessionInteraction(selectedSession.id),
          onSessionChanged: _upsertSession,
          onOpenSessionId: (sessionId) =>
              unawaited(_openSessionById(sessionId)),
          titleAccessory: relayTitleAccessory,
          gatewaySocket: _detailGatewaySocket,
        ),
      );
    }

    return Scaffold(
      key: _shellScaffoldKey,
      // 用 Builder 延迟构建：抽屉关闭时 Scaffold 不挂载 drawer 子树，
      // 会话分组、分区等计算只在抽屉真正构建时执行，避免每次主页重建都重算。
      drawer: Builder(builder: _buildSessionDrawer),
      onDrawerChanged: _handleSessionDrawerChanged,
      drawerEnableOpenDragGesture: true,
      // 当前主屏内嵌了会话详情 Scaffold，使用更宽的左边缘触发区，
      // 让手机上从左往右滑更容易拉出会话列表，同时不接管整屏横向手势。
      drawerEdgeDragWidth: screenWidth <= 600
          ? (screenWidth * 0.22).clamp(56.0, 96.0)
          : 72,
      body: Stack(
        fit: StackFit.expand,
        children: [
          AppMotionSwitcher(child: conversationContent),
          if (_sessionEdgeEnabled && edgeCandidates.length >= 2)
            SessionEdgeSwitcherOverlay(
              key: ValueKey('session-edge-switcher-${widget.namespaceId}'),
              candidates: edgeCandidates,
              selectedSessionId: _selectedSessionId,
              placement: _sessionEdgePlacement,
              unreadSessionIds: _unreadSessionIds,
              onSelectSession: _openSessionFromEdge,
              onPlacementChanged: _updateSessionEdgePlacement,
            ),
        ],
      ),
    );
  }
}

bool _sameStringSet(Set<String> left, Set<String> right) {
  return left.length == right.length && left.containsAll(right);
}

class _SessionListLoadingView extends StatelessWidget {
  const _SessionListLoadingView();

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    final tokens = context.appThemeTokens;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            color: tokens.surfaceSoft,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Row(
            children: [
              const RunningMascotIndicator(size: 44, showBadge: true),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      context.tr('正在加载任务'),
                      style: textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      context.tr('请稍等。'),
                      style: textTheme.bodyMedium?.copyWith(height: 1.4),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        const _SessionCardSkeleton(),
        const _SessionCardSkeleton(),
        const _SessionCardSkeleton(),
      ],
    );
  }
}

class _SessionCardSkeleton extends StatelessWidget {
  const _SessionCardSkeleton();

  @override
  Widget build(BuildContext context) {
    final surfaceColor = Theme.of(context).colorScheme.surfaceContainerHigh;

    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Padding(
        padding: const EdgeInsets.all(4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Container(
                    height: 18,
                    decoration: BoxDecoration(
                      color: surfaceColor,
                      borderRadius: BorderRadius.circular(999),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Container(
                  width: 74,
                  height: 28,
                  decoration: BoxDecoration(
                    color: surfaceColor,
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Container(
              width: double.infinity,
              height: 14,
              decoration: BoxDecoration(
                color: surfaceColor,
                borderRadius: BorderRadius.circular(999),
              ),
            ),
            const SizedBox(height: 10),
            FractionallySizedBox(
              widthFactor: 0.76,
              child: Container(
                height: 14,
                decoration: BoxDecoration(
                  color: surfaceColor,
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
            ),
            const SizedBox(height: 14),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: List.generate(
                3,
                (index) => Container(
                  width: 72 + (index * 18),
                  height: 30,
                  decoration: BoxDecoration(
                    color: surfaceColor,
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _HiddenSessionSectionHeader extends StatelessWidget {
  const _HiddenSessionSectionHeader({
    required this.count,
    required this.hasMore,
    required this.expanded,
    required this.managementMode,
    required this.selectedCount,
    required this.allSelected,
    required this.canManage,
    required this.onManage,
    required this.onCloseManagement,
    required this.onToggleAll,
    required this.onToggleExpanded,
  });

  final int count;
  final bool hasMore;
  final bool expanded;
  final bool managementMode;
  final int selectedCount;
  final bool allSelected;
  final bool canManage;
  final VoidCallback onManage;
  final VoidCallback onCloseManagement;
  final VoidCallback onToggleAll;
  final VoidCallback onToggleExpanded;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (managementMode)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(
                children: [
                  IconButton(
                    key: const ValueKey('hidden-session-management-close'),
                    tooltip: context.tr('关闭管理'),
                    visualDensity: VisualDensity.compact,
                    onPressed: onCloseManagement,
                    icon: const Icon(Icons.close_rounded),
                  ),
                  const SizedBox(width: 2),
                  Expanded(
                    child: Text(
                      AppText.hiddenSelectedCount(selectedCount),
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  TextButton(
                    key: const ValueKey('hidden-session-management-select-all'),
                    onPressed: canManage ? onToggleAll : null,
                    child: Text(context.tr(allSelected ? '取消全选' : '全选')),
                  ),
                ],
              ),
            )
          else
            Row(
              children: [
                Expanded(
                  child: InkWell(
                    borderRadius: BorderRadius.circular(8),
                    onTap: onToggleExpanded,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            AppText.hiddenTasksLoaded(count, hasMore: hasMore),
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                          const SizedBox(height: 4),
                          Text(
                            context.tr('较久的任务可以先收起；需要时可恢复或彻底删除。'),
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                TextButton(
                  key: const ValueKey('hidden-session-management-open'),
                  onPressed: canManage ? onManage : null,
                  child: Text(context.tr('管理')),
                ),
                IconButton(
                  tooltip: context.tr(expanded ? '收起隐藏任务' : '展开隐藏任务'),
                  visualDensity: VisualDensity.compact,
                  onPressed: onToggleExpanded,
                  icon: Icon(
                    expanded
                        ? Icons.keyboard_arrow_up_rounded
                        : Icons.keyboard_arrow_down_rounded,
                    color: tokens.textMuted,
                  ),
                ),
              ],
            ),
        ],
      ),
    );
  }
}

class _HiddenSessionTypeHeader extends StatelessWidget {
  const _HiddenSessionTypeHeader({required this.icon, required this.title});

  final IconData icon;
  final String title;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        children: [
          Icon(icon, size: 16, color: tokens.textMuted),
          const SizedBox(width: 7),
          Text(
            title,
            style: Theme.of(context).textTheme.labelLarge?.copyWith(
              color: tokens.textMuted,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }
}

class _SessionPageLoadMoreTrigger extends StatefulWidget {
  const _SessionPageLoadMoreTrigger({
    super.key,
    required this.loading,
    required this.hasMore,
    required this.hasError,
    required this.autoLoad,
    required this.onLoadMore,
  });

  final bool loading;
  final bool hasMore;
  final bool hasError;
  final bool autoLoad;
  final VoidCallback onLoadMore;

  @override
  State<_SessionPageLoadMoreTrigger> createState() =>
      _SessionPageLoadMoreTriggerState();
}

class _SessionPageLoadMoreTriggerState
    extends State<_SessionPageLoadMoreTrigger> {
  bool _scheduled = false;

  @override
  void didUpdateWidget(covariant _SessionPageLoadMoreTrigger oldWidget) {
    super.didUpdateWidget(oldWidget);
    _scheduleAutoLoad();
  }

  void _scheduleAutoLoad() {
    if (_scheduled ||
        !widget.autoLoad ||
        !widget.hasMore ||
        widget.loading ||
        widget.hasError) {
      return;
    }
    _scheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _scheduled = false;
      if (mounted &&
          widget.autoLoad &&
          widget.hasMore &&
          !widget.loading &&
          !widget.hasError) {
        widget.onLoadMore();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    _scheduleAutoLoad();
    if (widget.loading) {
      return const Padding(
        padding: EdgeInsets.symmetric(vertical: 10),
        child: Center(
          child: SizedBox.square(
            dimension: 18,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
        ),
      );
    }
    if (!widget.hasMore && !widget.hasError) {
      return const SizedBox.shrink();
    }
    return Align(
      alignment: Alignment.center,
      child: TextButton.icon(
        onPressed: widget.onLoadMore,
        icon: Icon(
          widget.hasError ? Icons.refresh_rounded : Icons.expand_more_rounded,
          size: 18,
        ),
        label: Text(context.tr(widget.hasError ? '重新刷新' : '加载更多')),
      ),
    );
  }
}

class _DrawerEmptySessionsCard extends StatelessWidget {
  const _DrawerEmptySessionsCard({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Text(message, style: Theme.of(context).textTheme.bodyMedium),
    );
  }
}
