import '../l10n/app_text.dart';
import '../models/agent_timeline_item.dart';
import '../models/chat_message.dart';
import '../models/session_plan_snapshot.dart';
import 'session_generated_image_projection.dart';
import 'session_context_compaction.dart';
import 'session_plan_message.dart';
import 'session_tool_type.dart';

/// 将 Agent Timeline items 转换为 ChatMessageModel 列表。
/// Timeline 提供 Claude Code 等 Provider 的结构化内容。
class AgentTimelineMessageMapper {
  const AgentTimelineMessageMapper();

  /// 两种数据源的到达顺序不固定；已存在的结构化回答也能排除迟到的兼容副本。
  List<ChatMessageModel> removeLegacyAssistantDuplicates(
    List<ChatMessageModel> messages,
    Iterable<AgentTimelineItem> items,
  ) {
    final legacyIds = <String>{};
    void addTurn(String id, String? rawTurnId) {
      final turnId = rawTurnId?.trim() ?? '';
      if (turnId.isEmpty) return;
      final legacyId = 'claude-message-$turnId';
      if (id != legacyId) legacyIds.add(legacyId);
    }

    for (final item in items) {
      if (item.kind == 'assistant-message') addTurn(item.itemId, item.turnId);
    }
    // 消息保存来源标记，Timeline 有界窗口淘汰旧条目后仍不恢复旧格式副本。
    for (final message in messages) {
      if (message.eventType == 'timeline/assistant-message') {
        addTurn(message.id, message.turnId);
      }
    }
    if (legacyIds.isEmpty || !messages.any((m) => legacyIds.contains(m.id))) {
      return messages;
    }
    return messages.where((m) => !legacyIds.contains(m.id)).toList();
  }

  List<ChatMessageModel> mapTimelineItems(List<AgentTimelineItem> items) {
    final messages = <ChatMessageModel>[];
    for (final item in items) {
      final message = _mapItem(item);
      if (message != null) {
        messages.add(message);
      }
    }
    // 每个 turn 只有最后一条已完成的 assistant 才是 final_answer，
    // 其余中间 assistant 标为 commentary，避免 turn grouper 错误提升。
    _demoteIntermediateAssistants(messages);
    return messages;
  }

  /// 将实时 Timeline 更新按 itemId 合并到当前完整消息集合。
  /// 同一条目只保留最新结构，但不再静默裁剪更早消息。
  List<ChatMessageModel> mergeTimelineItems(
    List<ChatMessageModel> existingMessages,
    List<AgentTimelineItem> items,
  ) {
    final timelineMessages = mapTimelineItems(items);
    // Gateway 为兼容旧客户端继续发送 legacy session-output。新版 App 收到
    // 同一轮的结构化 Timeline 回答后，以 Timeline 为准，避免展示两份正文。
    final next = removeLegacyAssistantDuplicates(
      existingMessages,
      items,
    ).toList();
    final indexes = <String, int>{
      for (var index = 0; index < next.length; index++) next[index].id: index,
    };
    for (final message in timelineMessages) {
      final index = indexes[message.id];
      if (index == null) {
        indexes[message.id] = next.length;
        next.add(message);
      } else {
        final current = next[index];
        // 问答已由 Gateway 事件投影成可操作卡片，Timeline 的文字副本不能降级覆盖。
        if (current.isInputRequest) continue;
        if (current.isPlan && message.isPlan) {
          next[index] = mergeInlinePlanMessage(current, message);
          continue;
        }
        if (current.isComplete && !message.isComplete) continue;
        if (!current.isAssistant || !message.isAssistant) {
          next[index] = message;
          continue;
        }
        // Events 和 Timeline 是同一条内容的两个来源；回填不改变既有位置，
        // 更不能将 Codex 明确标注的 commentary 推断成 final_answer。
        final phase = current.eventType?.startsWith('item/') == true
            ? current.assistantPhase ?? message.assistantPhase
            : message.assistantPhase;
        next[index] =
            current.text == message.text &&
                current.isComplete == message.isComplete &&
                current.assistantPhase == phase &&
                current.eventStatus == message.eventStatus &&
                (!message.isTextTruncated ||
                    current.isTextTruncated &&
                        current.contentRef == message.contentRef) &&
                (message.eventType != 'timeline/reasoning' ||
                    current.eventType == message.eventType) &&
                (message.turnId == null || current.turnId == message.turnId) &&
                message.details == null
            ? current
            : current.copyWith(
                text: message.text,
                isComplete: message.isComplete,
                turnId: message.turnId,
                assistantPhase: phase,
                eventStatus: message.eventStatus,
                contentRef: message.contentRef,
                isTextTruncated:
                    current.isTextTruncated || message.isTextTruncated,
                eventType: message.eventType == 'timeline/reasoning'
                    ? message.eventType
                    : null,
                details: message.details,
              );
      }
    }
    next.sort(_compareMessages);
    return normalizeGeneratedImageMessages(next);
  }

  ChatMessageModel? _mapItem(AgentTimelineItem item) {
    switch (item.kind) {
      case 'user-message':
        // 用户消息已由 legacy events（session-user-input）提供，
        // timeline 的 user-message 不再重复生成，避免 turn grouper
        // 因同一条用户消息出现两次而产生空的重复 turn。
        return null;
      case 'assistant-message':
        return ChatMessageModel(
          id: item.itemId,
          type: 'assistant',
          text: item.text ?? '',
          timestamp: item.createdAt,
          isComplete: item.status == 'completed',
          contentRef: item.textContentRef,
          isTextTruncated: item.textTruncated,
          eventType: 'timeline/assistant-message',
          turnId: item.turnId,
          assistantPhase: item.status == 'completed'
              ? 'final_answer'
              : 'commentary',
        );
      case 'tool-call':
        return _mapToolCall(item);
      case 'reasoning':
        if ((item.text ?? '').trim().isEmpty) return null;
        return ChatMessageModel(
          id: item.itemId,
          type: 'assistant',
          text: AppText.current(
            item.status == 'streaming' ? '正在思考...' : '思考完成',
          ),
          timestamp: item.createdAt,
          isComplete: item.status != 'streaming',
          eventType: 'timeline/reasoning',
          eventStatus: item.status,
          turnId: item.turnId,
          details: (item.text ?? '').trim().isNotEmpty
              ? [
                  ChatMessageDetail(
                    title: AppText.current('思考过程'),
                    body: item.text!,
                  ),
                ]
              : null,
        );
      case 'notification':
        return ChatMessageModel(
          id: item.itemId,
          type: 'system',
          text: item.message ?? '',
          eventType: 'timeline/notification',
          eventStatus: item.status,
          eventLevel: item.level,
          timestamp: item.createdAt,
          isComplete: true,
          turnId: item.turnId,
        );
      case 'error':
        return ChatMessageModel(
          id: item.itemId,
          type: 'system',
          text: item.message ?? AppText.current('执行出错'),
          eventType: 'timeline/error',
          eventStatus: item.status,
          eventLevel: 'error',
          timestamp: item.createdAt,
          isComplete: true,
          turnId: item.turnId,
          tag: 'error',
        );
      case 'compaction':
        return contextCompactionMessage(
          id: item.itemId,
          timestamp: item.createdAt,
          turnId: item.turnId,
          status: item.status ?? 'completed',
          trigger: item.trigger,
          summary: item.summary,
          error: item.error,
        );
      case 'todo':
        final snapshot = SessionPlanSnapshotModel.fromTimelineItem(item);
        if (snapshot == null || snapshot.isEmpty) {
          return null;
        }
        return buildInlinePlanMessage(
          snapshot,
          eventType: 'timeline/todo',
          turnId: item.turnId,
        );
      default:
        return null;
    }
  }

  ChatMessageModel _mapToolCall(AgentTimelineItem item) {
    final detail = item.detail ?? const {};
    final toolType = detail['type']?.toString() ?? '';
    final status = item.status ?? '';
    // cancelled 是终态（轮次结束时收尾的工具），不能继续显示为运行中。
    final isComplete =
        status == 'completed' || status == 'failed' || status == 'cancelled';
    String text(String key) => detail[key]?.toString() ?? '';
    ChatMessageDetail section(String title, String body, [int max = 4000]) =>
        ChatMessageDetail(
          title: AppText.current(title),
          body: _truncate(body, max),
        );

    String summary;
    List<ChatMessageDetail>? details;

    switch (toolType) {
      case 'shell':
        final command = text('command');
        final output = text('output');
        final exitCode = text('exitCode');
        summary = AppText.agentTimelineCommand(command);
        details = [
          if (command.isNotEmpty)
            ChatMessageDetail(title: AppText.current('命令'), body: command),
          if (text('cwd').isNotEmpty) section('工作目录', text('cwd')),
          if (output.isNotEmpty) section('输出', output),
          // 退出码 0 是常态，只在异常退出时单独列出。
          if (exitCode.isNotEmpty && exitCode != '0') section('退出码', exitCode),
        ];
      case 'read':
        final path = text('path');
        final range = _lineRange(detail['startLine'], detail['endLine']);
        summary = AppText.agentTimelineReadFile(_fileName(path));
        details = [
          if (path.isNotEmpty)
            ChatMessageDetail(
              title: AppText.current('路径'),
              body: range.isEmpty ? path : '$path  ($range)',
            ),
          if (text('content').isNotEmpty) section('文件内容', text('content')),
        ];
      case 'write':
      case 'edit':
        final path = text('path');
        final diff = text('diff');
        summary = AppText.agentTimelineWriteFile(
          _fileName(path),
          edit: toolType == 'edit',
        );
        details = [
          if (path.isNotEmpty)
            ChatMessageDetail(title: AppText.current('路径'), body: path),
          if (diff.isNotEmpty) section('Diff 详情', diff),
          // 有 diff 时修改前后内容是重复信息，只在缺 diff 时展示。
          if (diff.isEmpty && text('before').isNotEmpty)
            section('修改前', text('before')),
          if (diff.isEmpty && text('after').isNotEmpty)
            section('修改后', text('after')),
          if (toolType == 'write' && text('content').isNotEmpty)
            section('写入内容', text('content')),
          if (text('result').isNotEmpty) section('结果', text('result'), 1000),
        ];
      case 'search':
        final query = text('query').isNotEmpty
            ? text('query')
            : text('pattern');
        final matches = detail['matches'] is List
            ? (detail['matches'] as List).map((e) => e.toString()).toList()
            : const <String>[];
        final output = text('output');
        summary = AppText.agentTimelineSearch(query);
        details = [
          if (query.isNotEmpty)
            ChatMessageDetail(title: AppText.current('搜索'), body: query),
          if (text('path').isNotEmpty) section('路径', text('path')),
          if (output.isNotEmpty)
            section('结果', output)
          else if (matches.isNotEmpty)
            section('结果', matches.join('\n')),
        ];
      case 'fetch':
        final url = text('url');
        final statusCode = text('statusCode');
        summary = url.isEmpty
            ? AppText.current('获取网页')
            : '${AppText.current('获取网页')}: $url';
        details = [
          if (url.isNotEmpty) section('网址', url),
          if (statusCode.isNotEmpty) section('状态码', statusCode),
          if (text('output').isNotEmpty) section('结果', text('output')),
        ];
      case 'subagent':
        final task = text('task');
        final agentType = text('agentType');
        final label = agentType.isEmpty
            ? AppText.current('子代理')
            : '${AppText.current('子代理')} $agentType';
        summary = task.isEmpty ? label : '$label: ${_firstLine(task, 80)}';
        details = [
          if (task.isNotEmpty) section('任务', task),
          if (text('progress').isNotEmpty) section('进度', text('progress')),
          if (text('result').isNotEmpty) section('结果', text('result')),
        ];
      case 'hook':
        final name = text('name');
        final exitCode = text('exitCode');
        summary = name.isEmpty
            ? AppText.current('运行钩子')
            : '${AppText.current('运行钩子')}: $name';
        details = [
          if (text('phase').isNotEmpty) section('阶段', text('phase')),
          if (text('output').isNotEmpty) section('输出', text('output')),
          if (exitCode.isNotEmpty && exitCode != '0') section('退出码', exitCode),
        ];
      case 'plain-text':
        final body = text('text');
        // 内置协作工具（待办、提问等）由 Gateway 生成可读摘要，首行作为卡片标题。
        summary = body.isEmpty ? (item.name ?? 'Tool') : _firstLine(body, 80);
        details = [
          if (body.isNotEmpty)
            ChatMessageDetail(
              title: item.name ?? AppText.current('详情'),
              body: _truncate(body, 4000),
            ),
        ];
      case 'file-change':
        final changes = detail['changes'] is List
            ? (detail['changes'] as List).whereType<Map>().toList()
            : const <Map>[];
        summary = AppText.current('文件变更');
        details = [
          if (changes.isNotEmpty)
            section(
              '变更详情',
              changes
                  .map((change) {
                    final error = change['error']?.toString() ?? '';
                    final line =
                        '${change['status'] ?? ''} ${change['path'] ?? ''}'
                            .trim();
                    return error.isEmpty ? line : '$line ($error)';
                  })
                  .join('\n'),
            ),
        ];
      default:
        summary = item.name ?? 'Tool';
        if (detail.isNotEmpty) {
          details = [
            ChatMessageDetail(
              title: item.name ?? 'Tool',
              body: detail.entries
                  .where(
                    (e) => e.value != null && e.value.toString().isNotEmpty,
                  )
                  .take(5)
                  .map((e) => '${e.key}: ${_truncate(e.value.toString(), 200)}')
                  .join('\n'),
            ),
          ];
        }
    }

    final elapsed = item.elapsedSeconds ?? 0;
    if (!isComplete && elapsed > 0) {
      details = [
        ...?details,
        ChatMessageDetail(
          title: AppText.current('已运行'),
          body: AppText.agentTimelineElapsed(elapsed),
        ),
      ];
    }
    final error = item.error?.trim() ?? '';
    if (error.isNotEmpty) {
      details = [...?details, section('失败原因', error, 2000)];
    }

    return ChatMessageModel(
      id: item.itemId,
      type: 'command',
      text: summary,
      timestamp: item.createdAt,
      isComplete: isComplete,
      turnId: item.turnId,
      eventType: 'tool-call',
      // itemId 是投影身份，定位父发起只能使用原生 callId。
      callId: item.callId,
      agentLaunch:
          item.agentLaunch ||
          const {
            'task',
            'agent',
            'subagent',
            'spawnagent',
          }.contains(item.name?.trim().toLowerCase()) ||
          const {
            'task',
            'agent',
            'subagent',
            'spawnagent',
          }.contains(toolType.trim().toLowerCase()),
      toolType: normalizeSessionToolType(
        toolType.isEmpty ? item.name : toolType,
      ),
      eventStatus: item.status,
      permissionDenied: item.permissionDenied,
      command: detail['command'] is String ? detail['command'] as String : null,
      // 非零退出码不是通用 Error；保留原值交由过程分类规则判定。
      exitCode: detail['exitCode'] is int ? detail['exitCode'] as int : null,
      // failed可能只是搜索无匹配；工具标签不伪装成显式Error覆盖退出码规则。
      tag: item.name,
      details: details?.where((d) => d.body.isNotEmpty).toList(),
    );
  }

  int _compareMessages(ChatMessageModel left, ChatMessageModel right) {
    final leftTime = DateTime.tryParse(left.timestamp) ?? DateTime(2000);
    final rightTime = DateTime.tryParse(right.timestamp) ?? DateTime(2000);
    final timeComparison = leftTime.compareTo(rightTime);
    if (timeComparison != 0) {
      return timeComparison;
    }
    if (left.isUser != right.isUser) {
      return left.isUser ? -1 : 1;
    }
    return left.id.compareTo(right.id);
  }

  String _truncate(String value, int maxLength) {
    if (value.length <= maxLength) return value;
    return '${value.substring(0, maxLength)}...';
  }

  String _firstLine(String value, int maxLength) {
    final line = value.trimLeft().split('\n').first.trim();
    return _truncate(line, maxLength);
  }

  /// 读取范围以“第 a-b 行”的形式附在路径后。
  String _lineRange(Object? start, Object? end) {
    final startLine = start is num ? start.toInt() : null;
    final endLine = end is num ? end.toInt() : null;
    if (startLine == null) return '';
    return AppText.agentTimelineLineRange(startLine, endLine);
  }

  String _fileName(String path) {
    final index = path.lastIndexOf('/');
    return index >= 0 ? path.substring(index + 1) : path;
  }

  /// 每个 turn 内只保留最后一条 final_answer，其余 assistant 降级为 commentary。
  /// CC provider 的 timeline 会把所有 completed assistant-message 标为 final_answer，
  /// 但 turn grouper 期望一个 turn 内只有最后一条是 final_answer，中间的是 commentary，
  /// 否则 finalAnswer 提取后其余过程 stage 被错误覆盖导致 tool-call 不可见。
  void _demoteIntermediateAssistants(List<ChatMessageModel> messages) {
    // 按 turnId 分组，找到每个 turn 的最后一条 final_answer
    final lastFinalByTurn = <String, int>{};
    for (var i = 0; i < messages.length; i++) {
      final msg = messages[i];
      if (msg.isAssistant && msg.isFinalAnswer) {
        lastFinalByTurn[msg.turnId ?? ''] = i;
      }
    }
    // 将非最后一条的 final_answer 降级为 commentary
    for (var i = 0; i < messages.length; i++) {
      final msg = messages[i];
      if (msg.isAssistant &&
          msg.isFinalAnswer &&
          lastFinalByTurn[msg.turnId ?? ''] != i) {
        messages[i] = msg.copyWith(assistantPhase: 'commentary');
      }
    }
  }
}
