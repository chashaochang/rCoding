import '../models/chat_message.dart';

enum SessionEventTone {
  event,
  command,
  git,
  network,
  file,
  search,
  reasoning,
  subagent,
  approval,
  warning,
  error,
}

class SessionEventStatus {
  const SessionEventStatus(this.tone, this.exitCode);

  final SessionEventTone tone;
  final int? exitCode;
}

// 与 Console 的 console-session-event-tone.js 保持相同语义；不读取输出或详情。
SessionEventStatus? sessionEventStatus(ChatMessageModel message) {
  final code = message.exitCode;
  if (message.tag == 'error' || message.eventLevel == 'error') {
    return SessionEventStatus(SessionEventTone.error, code);
  }
  if (const [
    'cancelled',
    'canceled',
    'interrupted',
  ].contains(message.eventStatus)) {
    return SessionEventStatus(SessionEventTone.warning, code);
  }
  if (code != null && code != 0) {
    return SessionEventStatus(
      _expectedNonzeroExit(message)
          ? SessionEventTone.warning
          : SessionEventTone.error,
      code,
    );
  }
  if (message.eventStatus == 'failed') {
    return SessionEventStatus(SessionEventTone.error, code);
  }
  if (message.eventLevel == 'warning') {
    return SessionEventStatus(SessionEventTone.warning, code);
  }
  return null;
}

final _compoundCommand = RegExp(r'[;&|<>`$\n\r]');
final _searchOrDiff = RegExp(r'^(?:rg|grep|diff)(?:\s|$)');
final _gitDiff = RegExp(r'^git\s+diff\s');
final _diffExitFlag = RegExp(r'(?:^|\s)--(?:exit-code|quiet)(?:\s|$)');
final _wrappedCommand = RegExp(
  r'''^(?:/bin/)?(?:bash|sh) -lc (['"])([\s\S]*)\1$''',
);
final _gitCommand = RegExp(r'^git(?:\s|$)');
final _networkCommand = RegExp(r'^(?:curl|wget)(?:\s|$)');

bool _expectedNonzeroExit(ChatMessageModel message) {
  if (message.exitCode != 1 || message.toolType != 'shell') return false;
  final raw = message.command ?? '';
  // 先限定长度再 trim/正则，不让大输出或异常大命令进入关键路径。
  if (raw.length > 4096) return false;
  final command = raw.trim();
  if (command.isEmpty || _compoundCommand.hasMatch(command)) return false;
  return _searchOrDiff.hasMatch(command) ||
      (_gitDiff.hasMatch(command) && _diffExitFlag.hasMatch(command));
}

bool isSessionReasoningEvent(ChatMessageModel message) =>
    message.eventType == 'reasoning' ||
    message.eventType == 'timeline/reasoning' ||
    message.eventType?.startsWith('item/reasoning/') == true;

SessionEventTone sessionEventTone(ChatMessageModel message) {
  final status = sessionEventStatus(message);
  if (status != null) return status.tone;
  if (message.eventType?.startsWith('approval-') == true) {
    return SessionEventTone.approval;
  }
  if (isSessionReasoningEvent(message)) return SessionEventTone.reasoning;
  switch (message.toolType) {
    case 'shell':
      final raw = message.command ?? '';
      if (raw.length > 4096) return SessionEventTone.command;
      var command = raw.trim();
      command =
          _wrappedCommand.firstMatch(command)?.group(2)?.trim() ?? command;
      if (_gitCommand.hasMatch(command)) return SessionEventTone.git;
      if (_networkCommand.hasMatch(command)) return SessionEventTone.network;
      return SessionEventTone.command;
    case 'read':
    case 'write':
    case 'edit':
    case 'file-change':
      return SessionEventTone.file;
    case 'search':
      return SessionEventTone.search;
    case 'fetch':
      return SessionEventTone.network;
    case 'subagent':
      return SessionEventTone.subagent;
    case 'hook':
      return SessionEventTone.command;
  }
  // 仅兼容稳定旧标签，未知工具名/正文里的 error 不作为状态证据。
  if (message.tag == 'Git') return SessionEventTone.git;
  if (message.tag == 'Curl') return SessionEventTone.network;
  if (message.tag == '代码变更' ||
      message.tag == 'Code changes' ||
      message.eventType?.startsWith('item/fileChange/') == true) {
    return SessionEventTone.file;
  }
  return message.isCommand ? SessionEventTone.command : SessionEventTone.event;
}
