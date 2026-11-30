import 'dart:collection';

import '../models/agent_timeline_item.dart';
import '../models/chat_message.dart';
import '../models/gateway_event.dart';
import 'agent_timeline_message_mapper.dart';
import 'agent_timeline_window.dart';
import 'session_event_message_mapper.dart';

/// 一次主动历史加载使用的轻量可读性探测器。
///
/// 每页只投影该页 Events，并且只保留新增的用户/助手消息 ID。命令输出、Diff 和
/// 大段详情不会跨页常驻；Timeline 仍按正式窗口规则合并，以便最终一次性提交。
class SessionConversationOlderBatchProbe {
  SessionConversationOlderBatchProbe({
    required Set<String> baselineReadableMessageIds,
    required AgentTimelinePage initialTimeline,
    this.maxTimelineItems = AgentTimelineWindow.maxItems,
    this.maxTimelineBytes = AgentTimelineWindow.maxBytes,
  }) : _baselineReadableMessageIds = {...baselineReadableMessageIds},
       _timelineBatch = AgentTimelineWindow.mergeLatestPage(
         AgentTimelinePage.empty,
         initialTimeline,
         maxItems: maxTimelineItems,
         maxBytes: maxTimelineBytes,
       );

  final int maxTimelineItems;
  final int maxTimelineBytes;
  final Set<String> _baselineReadableMessageIds;
  final Set<String> _newReadableMessageIds = {};
  final SessionEventMessageMapper _eventMessageMapper =
      const SessionEventMessageMapper();
  final AgentTimelineMessageMapper _timelineMessageMapper =
      const AgentTimelineMessageMapper();
  AgentTimelinePage _timelineBatch;

  bool get hasReadablePrepend => _newReadableMessageIds.isNotEmpty;

  Set<String> get newReadableMessageIds =>
      UnmodifiableSetView(_newReadableMessageIds);

  AgentTimelinePage get timelineBatch => _timelineBatch;

  void consumeEvents(Iterable<GatewayEvent> events) {
    consume(events: events);
  }

  void consume({
    Iterable<GatewayEvent> events = const [],
    AgentTimelinePage? incomingTimeline,
    bool includeTimeline = true,
  }) {
    final eventPage = events.toList(growable: false);
    if (eventPage.isNotEmpty) {
      // 页内从空集合投影即可得到稳定消息 ID；不把正文和命令详情带到下一页，
      // 从而避免历史扫描期间再次积累一份会话内容。
      _recordReadableMessages(
        _eventMessageMapper.applyEvents(
          currentMessages: const [],
          events: _orderedEvents(eventPage),
        ),
      );
    }

    if (!includeTimeline || incomingTimeline == null) {
      return;
    }
    _timelineBatch = AgentTimelineWindow.prependOlderPage(
      _timelineBatch,
      incomingTimeline,
      maxItems: maxTimelineItems,
      maxBytes: maxTimelineBytes,
    );
    _recordReadableMessages(
      _timelineMessageMapper.mapTimelineItems(incomingTimeline.items),
    );
  }

  void _recordReadableMessages(Iterable<ChatMessageModel> messages) {
    for (final message in messages) {
      if ((!message.isUser && !message.isAssistant) ||
          _baselineReadableMessageIds.contains(message.id)) {
        continue;
      }
      _newReadableMessageIds.add(message.id);
    }
  }
}

List<GatewayEvent> _orderedEvents(Iterable<GatewayEvent> events) {
  final indexed =
      events.indexed
          .map(
            (entry) => (
              index: entry.$1,
              event: entry.$2,
              timestamp: DateTime.tryParse(
                entry.$2.timestamp,
              )?.microsecondsSinceEpoch,
            ),
          )
          .toList(growable: false)
        ..sort((left, right) {
          final leftTimestamp = left.timestamp;
          final rightTimestamp = right.timestamp;
          if (leftTimestamp != null && rightTimestamp != null) {
            final comparison = leftTimestamp.compareTo(rightTimestamp);
            if (comparison != 0) {
              return comparison;
            }
          } else if (leftTimestamp != null) {
            return -1;
          } else if (rightTimestamp != null) {
            return 1;
          }
          return left.index.compareTo(right.index);
        });
  return indexed.map((entry) => entry.event).toList(growable: false);
}
