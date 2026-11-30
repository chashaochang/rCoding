import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import '../models/session_subagent_snapshot.dart';
import '../services/gateway_api.dart';
import '../services/session_event_message_mapper.dart';
import '../services/session_event_window.dart';
import '../models/session_conversation_render_row.dart';
import '../services/session_conversation_turn_grouper.dart';
import '../services/session_conversation_render_projection.dart';
import '../theme/app_theme_tokens.dart';
import 'session_detail/session_thinking_process.dart';
import 'session_floating_panel_chrome.dart';
import 'session_subagent_card_parts.dart';
import 'session_agent_action_icon.dart';

class SessionSubagentDetailSheet extends StatefulWidget {
  const SessionSubagentDetailSheet({
    super.key,
    required this.config,
    required this.sessionId,
    required this.namespaceId,
    required this.agent,
    this.liveEvents,
    this.gatewayApi = const GatewayApi(),
    this.stopStatus,
    this.onStop,
    this.stopListenable,
  });

  final AuthConfig config;
  final String sessionId;
  final String namespaceId;
  final SessionSubagentModel agent;
  final Stream<GatewayEvent>? liveEvents;
  final GatewayApi gatewayApi;
  final String? Function(String? id)? stopStatus;
  final ValueChanged<List<String>>? onStop;
  final Listenable? stopListenable;

  @override
  State<SessionSubagentDetailSheet> createState() =>
      _SessionSubagentDetailSheetState();
}

class _SessionSubagentDetailSheetState
    extends State<SessionSubagentDetailSheet> {
  static const int _pageLimit = 120;
  static const int _maxEvents = 500;
  static const int _maxEventBytes = 2 * 1024 * 1024;

  final ScrollController _scrollController = ScrollController();
  final SessionEventMessageMapper _messageMapper =
      const SessionEventMessageMapper();
  StreamSubscription<GatewayEvent>? _liveSubscription;
  List<GatewayEvent> _events = const [];
  final List<GatewayEvent> _pendingLiveEvents = [];
  int _pendingLiveEventBytes = 0;
  bool _loading = true;
  bool _loadingOlder = false;
  bool _hasMore = false;
  bool _atLatest = true;
  String? _nextBefore;
  String? _errorMessage;
  late SessionSubagentModel _agent;
  final Set<String> _collapsedStages = {};
  int _requestId = 0;

  @override
  void initState() {
    super.initState();
    _agent = widget.agent;
    widget.stopListenable?.addListener(_handleStopChanged);
    _scrollController.addListener(_handleScroll);
    _liveSubscription = widget.liveEvents?.listen(_handleLiveEvent);
    unawaited(_loadLatest());
  }

  void _handleStopChanged() {
    if (mounted) setState(() {});
  }

  @override
  void didUpdateWidget(covariant SessionSubagentDetailSheet oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.stopListenable != widget.stopListenable) {
      oldWidget.stopListenable?.removeListener(_handleStopChanged);
      widget.stopListenable?.addListener(_handleStopChanged);
    }
  }

  @override
  void dispose() {
    widget.stopListenable?.removeListener(_handleStopChanged);
    _liveSubscription?.cancel();
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _loadLatest() async {
    final requestId = ++_requestId;
    _loadingOlder = false;
    if (mounted) {
      setState(() {
        _loading = true;
        _errorMessage = null;
      });
    }
    try {
      final page = await widget.gatewayApi.fetchSessionSubagentEventPage(
        widget.config,
        sessionId: widget.sessionId,
        threadId: widget.agent.threadId!,
        limit: _pageLimit,
      );
      if (!mounted || requestId != _requestId) {
        return;
      }
      final merged = _mergeStable(page.events, _pendingLiveEvents);
      _pendingLiveEvents.clear();
      _pendingLiveEventBytes = 0;
      setState(() {
        _agent = _agent.merge(page.agent);
        _replaceEvents(merged, keepLatest: true);
        _hasMore = page.hasMore;
        _nextBefore = page.nextBefore;
        _atLatest = true;
        _loading = false;
      });
      _scrollToBottom();
    } catch (error) {
      if (!mounted || requestId != _requestId) {
        return;
      }
      setState(() {
        _loading = false;
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _loadOlder() async {
    final cursor = _nextBefore?.trim() ?? '';
    if (_loading || _loadingOlder || !_hasMore || cursor.isEmpty) {
      return;
    }
    final requestId = ++_requestId;
    final previousExtent = _scrollController.hasClients
        ? _scrollController.position.maxScrollExtent
        : 0.0;
    setState(() => _loadingOlder = true);
    try {
      final page = await widget.gatewayApi.fetchSessionSubagentEventPage(
        widget.config,
        sessionId: widget.sessionId,
        threadId: widget.agent.threadId!,
        limit: _pageLimit,
        before: cursor,
      );
      if (!mounted || requestId != _requestId) {
        return;
      }
      setState(() {
        _agent = _agent.merge(page.agent);
        _replaceEvents(
          _mergeStable(page.events, _events, keepLatest: false),
          keepLatest: false,
        );
        _hasMore = page.hasMore;
        _nextBefore = page.nextBefore;
        _atLatest = false;
        _loadingOlder = false;
      });
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!_scrollController.hasClients) {
          return;
        }
        final addedExtent =
            _scrollController.position.maxScrollExtent - previousExtent;
        _scrollController.jumpTo(
          (_scrollController.position.pixels + addedExtent).clamp(
            0.0,
            _scrollController.position.maxScrollExtent,
          ),
        );
      });
    } catch (error) {
      if (!mounted || requestId != _requestId) {
        return;
      }
      setState(() {
        _loadingOlder = false;
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  void _handleLiveEvent(GatewayEvent event) {
    if (event.sessionId != widget.sessionId) return;
    final snapshot = SessionSubagentSnapshotModel.fromEvent(event);
    if (snapshot != null) {
      for (final agent in snapshot.agents) {
        if (agent.id == _agent.id && agent.threadId == _agent.threadId) {
          setState(() => _agent = _agent.merge(agent));
          break;
        }
      }
      return;
    }
    if (event.type != 'session-subagent-output' ||
        event.sessionId != widget.sessionId ||
        event.payload?['threadId']?.toString() != widget.agent.threadId) {
      return;
    }
    if (_loading || !_atLatest) {
      if (!_containsEvent(_pendingLiveEvents, event)) {
        _appendPendingLiveEvent(event);
      }
      if (mounted && !_loading) {
        setState(() {});
      }
      return;
    }
    if (_containsEvent(_events, event)) {
      return;
    }
    final wasNearBottom =
        !_scrollController.hasClients ||
        _scrollController.position.maxScrollExtent -
                _scrollController.position.pixels <
            80;
    setState(() {
      final next = [..._events, event];
      _replaceEvents(next, keepLatest: true);
    });
    if (wasNearBottom) {
      _scrollToBottom();
    }
  }

  void _appendPendingLiveEvent(GatewayEvent event) {
    _pendingLiveEvents.add(event);
    _pendingLiveEventBytes += _estimateEventBytes(event);
    // 查看旧记录时只暂存一个有界实时窗口，避免长任务持续推高详情页内存。
    while (_pendingLiveEvents.isNotEmpty &&
        (_pendingLiveEvents.length > _maxEvents ||
            _pendingLiveEventBytes > _maxEventBytes)) {
      _pendingLiveEventBytes -= _estimateEventBytes(
        _pendingLiveEvents.removeAt(0),
      );
    }
  }

  void _handleScroll() {
    if (_scrollController.hasClients &&
        _scrollController.position.pixels <= 72) {
      unawaited(_loadOlder());
    }
  }

  List<GatewayEvent> _mergeStable(
    List<GatewayEvent> earlier,
    List<GatewayEvent> later, {
    bool keepLatest = true,
  }) {
    return mergeSessionEventWindow(
      earlier,
      later,
      maxEvents: _maxEvents,
      // 旧页必须从合并入口就保留 earliest，否则游标前进但旧记录先被裁掉。
      retention: keepLatest
          ? SessionEventWindowRetention.latest
          : SessionEventWindowRetention.earliest,
    );
  }

  void _replaceEvents(List<GatewayEvent> source, {required bool keepLatest}) {
    var next = source;
    if (next.length > _maxEvents) {
      next = keepLatest
          ? next.sublist(next.length - _maxEvents)
          : next.sublist(0, _maxEvents);
    }
    final sizes = next.map(_estimateEventBytes).toList(growable: false);
    var totalBytes = sizes.fold<int>(0, (sum, size) => sum + size);
    var start = 0;
    var end = next.length;
    while (end - start > 1 && totalBytes > _maxEventBytes) {
      if (keepLatest) {
        totalBytes -= sizes[start];
        start += 1;
      } else {
        end -= 1;
        totalBytes -= sizes[end];
      }
    }
    _events = next.sublist(start, end);
  }

  int _estimateEventBytes(GatewayEvent event) {
    try {
      return utf8.encode(jsonEncode(event.toJson())).length;
    } catch (_) {
      return 256;
    }
  }

  bool _containsEvent(List<GatewayEvent> events, GatewayEvent target) {
    final identity = sessionEventIdentity(target);
    return events.any((event) => sessionEventIdentity(event) == identity);
  }

  List<ChatMessageModel> _messages() {
    var messages = <ChatMessageModel>[];
    for (final event in _events) {
      messages = _messageMapper.applyEvent(
        currentMessages: messages,
        event: _normalizeSubagentEvent(event),
      );
    }
    return messages;
  }

  GatewayEvent _normalizeSubagentEvent(GatewayEvent event) {
    if (event.type != 'session-subagent-output') {
      return event;
    }
    return GatewayEvent(
      type: 'session-output',
      timestamp: event.timestamp,
      sessionId: event.sessionId,
      payload: event.payload,
    );
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scrollController.hasClients) {
        return;
      }
      _scrollController.animateTo(
        _scrollController.position.maxScrollExtent,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOutCubic,
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final messages = _messages();
    final stopStatus = widget.stopStatus?.call(_agent.threadId);
    final canShowStop =
        widget.onStop != null &&
        stopStatus != null &&
        _agent.threadId?.trim().isNotEmpty == true &&
        !_agent.isCompleted &&
        !_agent.isFailed &&
        !_agent.isInterrupted;
    // 隐藏的任务起点用于复用主会话阶段分组，不重复显示任务描述。
    final anchor = ChatMessageModel(
      id: 'subagent-task-anchor',
      isComplete: true,
      type: 'user',
      text: _agent.task ?? '',
      timestamp: messages.firstOrNull?.timestamp ?? _agent.updatedAt,
      turnId: messages.firstOrNull?.turnId,
    );
    final rows = const SessionConversationRenderProjection().project(
      entries: const SessionConversationTurnGrouper().group(
        messages: [anchor, ...messages],
        events: const [],
        hiddenMessageIds: {anchor.id},
        sessionStatus: _agent.status,
        activeTurnId: _agent.isRunning ? anchor.turnId : null,
        now: DateTime.now(),
      ),
      isStageProcessExpanded: (stage) => !_collapsedStages.contains(stage.id),
    );
    return SafeArea(
      top: false,
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.92,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 8, 8),
              child: Row(
                children: [
                  SessionPixelSeedAvatar(
                    seed: '${_agent.id}:${_agent.name}',
                    size: 30,
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _agent.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.titleMedium
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        SessionSubagentStatusLabel(agent: _agent),
                        Tooltip(
                          message: _agent.task ?? '',
                          child: Text(
                            _agent.task?.trim().isNotEmpty == true
                                ? _agent.task!
                                : _agent.activitySummary ?? '',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodySmall
                                ?.copyWith(color: tokens.textSecondary),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (canShowStop)
                    SessionSubagentActionButton(
                      tooltip: stopStatus == 'ready' ? '停止' : '正在停止',
                      pixelIcon: SessionAgentActionIconKind.stop,
                      destructive: true,
                      // 能力来自主会话的同一个控制器，详情不自行探测或放宽权限。
                      onPressed: stopStatus == 'ready'
                          ? () => widget.onStop!([_agent.threadId!])
                          : null,
                    ),
                  SessionSubagentActionButton(
                    tooltip: '关闭',
                    onPressed: () => Navigator.of(context).pop(),
                    icon: Icons.close_rounded,
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Expanded(
              child: Stack(
                children: [
                  if (_loading)
                    const Center(child: CircularProgressIndicator())
                  else if (_errorMessage != null && _events.isEmpty)
                    Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              _errorMessage!,
                              textAlign: TextAlign.center,
                              style: TextStyle(color: tokens.textSecondary),
                            ),
                            const SizedBox(height: 12),
                            FilledButton.icon(
                              onPressed: _loadLatest,
                              icon: const Icon(Icons.refresh_rounded),
                              label: Text(context.tr('重试')),
                            ),
                          ],
                        ),
                      ),
                    )
                  else if (messages.isEmpty)
                    Center(
                      child: Text(
                        _agent.error ??
                            _agent.result ??
                            _agent.activitySummary ??
                            context.tr('暂无执行记录'),
                        style: TextStyle(color: tokens.textSecondary),
                      ),
                    )
                  else
                    ListView.builder(
                      controller: _scrollController,
                      padding: const EdgeInsets.fromLTRB(16, 12, 12, 80),
                      itemCount: rows.length + (_loadingOlder ? 1 : 0),
                      itemBuilder: (context, index) {
                        if (_loadingOlder && index == 0) {
                          return const Padding(
                            padding: EdgeInsets.all(12),
                            child: Center(
                              child: SizedBox.square(
                                dimension: 18,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              ),
                            ),
                          );
                        }
                        final row = rows[index - (_loadingOlder ? 1 : 0)];
                        return switch (row) {
                          SessionConversationMessageRow(:final message) =>
                            SessionConversationMessageView(
                              message: message,
                              gatewayConfig: widget.config,
                              namespaceId: widget.namespaceId,
                              sessionId: widget.sessionId,
                            ),
                          SessionConversationProcessHeaderRow() =>
                            SessionThinkingProcessHeader(
                              expanded: row.expanded,
                              elapsed: row.stage.elapsed,
                              status: row.status,
                              onToggle: () => setState(() {
                                if (!_collapsedStages.remove(row.stage.id)) {
                                  _collapsedStages.add(row.stage.id);
                                }
                              }),
                            ),
                          SessionConversationProcessMessageRow() =>
                            SessionThinkingProcessMessageView(
                              message: row.message,
                              isFirst: row.isFirst,
                              isLast: row.isLast,
                              gatewayConfig: widget.config,
                              namespaceId: widget.namespaceId,
                              sessionId: widget.sessionId,
                            ),
                          SessionConversationTurnFilesRow() =>
                            const SizedBox.shrink(),
                        };
                      },
                    ),
                  if ((!_atLatest || _pendingLiveEvents.isNotEmpty) &&
                      !_loading)
                    Positioned(
                      right: 16,
                      bottom: 14,
                      child: FilledButton.icon(
                        onPressed: _loadLatest,
                        icon: const Icon(Icons.arrow_downward_rounded),
                        label: Text(context.tr('回到最新')),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
