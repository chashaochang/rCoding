import '../models/chat_message.dart';
import '../models/session_attachment.dart';
import '../models/workspace_file_reference.dart';

ChatMessageModel buildPendingUserMessage({
  required String id,
  required String prompt,
  required String timestamp,
  List<SessionAttachmentModel> attachments = const [],
  List<WorkspaceFileReferenceModel> workspaceFileRefs = const [],
}) {
  return ChatMessageModel(
    id: id,
    type: 'user',
    text: prompt,
    timestamp: timestamp,
    isComplete: false,
    attachments: attachments,
    workspaceFileRefs: workspaceFileRefs,
  );
}

List<ChatMessageModel> removeOptimisticMessageById(
  List<ChatMessageModel> messages,
  String? messageId,
) {
  if (messageId == null || messageId.isEmpty) {
    return messages;
  }
  return messages.where((message) => message.id != messageId).toList();
}
