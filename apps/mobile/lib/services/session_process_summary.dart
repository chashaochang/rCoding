import '../models/chat_message.dart';
import 'session_event_tone.dart';

enum SessionProcessKind {
  command,
  file,
  search,
  network,
  subagent,
  reasoning,
  approval,
  generic,
}

class SessionProcessSummary {
  const SessionProcessSummary({required this.kinds, required this.itemCount});

  final List<SessionProcessKind> kinds;
  final int itemCount;

  factory SessionProcessSummary.fromMessages(
    Iterable<ChatMessageModel> messages,
  ) {
    final kinds = <SessionProcessKind>[];
    var itemCount = 0;
    for (final message in messages) {
      itemCount += 1;
      final kind = _kindFor(message);
      if (!kinds.contains(kind) && kinds.length < 2) {
        kinds.add(kind);
      }
    }

    return SessionProcessSummary(
      kinds: List.unmodifiable(kinds),
      itemCount: itemCount,
    );
  }

  static SessionProcessKind _kindFor(ChatMessageModel message) {
    final tone = sessionEventTone(message);
    return switch (tone) {
      SessionEventTone.command ||
      SessionEventTone.git => SessionProcessKind.command,
      SessionEventTone.file => SessionProcessKind.file,
      SessionEventTone.search => SessionProcessKind.search,
      SessionEventTone.network => SessionProcessKind.network,
      SessionEventTone.subagent => SessionProcessKind.subagent,
      SessionEventTone.reasoning => SessionProcessKind.reasoning,
      SessionEventTone.approval => SessionProcessKind.approval,
      SessionEventTone.event ||
      SessionEventTone.warning ||
      SessionEventTone.error => SessionProcessKind.generic,
    };
  }
}
