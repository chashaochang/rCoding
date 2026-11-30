import 'assistant_content_block.dart';
import 'input_request.dart';
import 'session_attachment.dart';
import 'generated_chat_image.dart';
import 'memory_citation.dart';
import 'schedule_draft.dart';
import 'schedule_run_result.dart';
import 'session_plan_snapshot.dart';
import 'workspace_file_reference.dart';

class ChatMessageDetail {
  const ChatMessageDetail({
    required this.title,
    required this.body,
    this.isExpandedByDefault = false,
    this.isDiff = false,
    this.filePath = '',
    this.diffContentRef,
    this.contentRef,
    this.isMarkdown = false,
  });

  final String title;
  final String body;
  final bool isExpandedByDefault;
  final bool isDiff;
  final String filePath;
  final String? diffContentRef;
  final String? contentRef;
  final bool isMarkdown;
}

class ChatMessageModel {
  const ChatMessageModel({
    required this.id,
    required this.type,
    required this.text,
    required this.timestamp,
    required this.isComplete,
    this.isPendingSteering = false,
    this.tag,
    this.eventType,
    this.toolType,
    this.eventStatus,
    this.eventLevel,
    this.permissionDenied,
    this.command,
    this.exitCode,
    this.turnId,
    this.callId,
    this.agentLaunch = false,
    this.assistantPhase,
    this.contentRef,
    this.isTextTruncated = false,
    this.details,
    this.attachments = const [],
    this.generatedImages = const [],
    this.workspaceFileRefs = const [],
    this.contentBlocks = const [],
    this.memoryCitation,
    this.scheduleDraft,
    this.scheduleRunResult,
    this.inputRequest,
    this.planSnapshot,
  });

  final String id;
  final String type;
  final String text;
  final String timestamp;
  final bool isComplete;
  final bool isPendingSteering;
  final String? tag;
  final String? eventType;
  // 过程分类只消费协议元数据，不从长正文或本地化详情反推工具和执行状态。
  final String? toolType;
  final String? eventStatus;
  final String? eventLevel;
  final Map<String, dynamic>? permissionDenied;
  final String? command;
  final int? exitCode;
  final String? turnId;
  final String? callId;
  final bool agentLaunch;
  final String? assistantPhase;
  final String? contentRef;
  final bool isTextTruncated;
  final List<ChatMessageDetail>? details;
  final List<SessionAttachmentModel> attachments;
  final List<GeneratedChatImageModel> generatedImages;
  final List<WorkspaceFileReferenceModel> workspaceFileRefs;
  final List<AssistantContentBlockModel> contentBlocks;
  final MemoryCitationModel? memoryCitation;
  final ScheduleDraftModel? scheduleDraft;
  final ScheduleRunResultModel? scheduleRunResult;
  final InputRequestModel? inputRequest;
  final SessionPlanSnapshotModel? planSnapshot;

  bool get isUser => type == 'user';
  bool get isAssistant => type == 'assistant';
  bool get isSystem => type == 'system';
  bool get isCommand => type == 'command';
  bool get isFinalAnswer => assistantPhase == 'final_answer';
  bool get isCommentary => assistantPhase == 'commentary';
  bool get isScheduleDraft => scheduleDraft != null;
  bool get isScheduleRunResult => scheduleRunResult != null;
  bool get isInputRequest => inputRequest != null;
  bool get isPlan => planSnapshot != null;

  ChatMessageModel copyWith({
    String? id,
    String? timestamp,
    String? text,
    bool? isComplete,
    String? turnId,
    String? callId,
    bool? agentLaunch,
    String? assistantPhase,
    String? eventType,
    String? toolType,
    String? eventStatus,
    String? eventLevel,
    Map<String, dynamic>? permissionDenied,
    String? command,
    int? exitCode,
    // 完整快照用替换语义清除缺失字段，普通增量默认保留已有元数据。
    bool replaceEventMetadata = false,
    String? contentRef,
    bool? isTextTruncated,
    List<ChatMessageDetail>? details,
    List<SessionAttachmentModel>? attachments,
    List<GeneratedChatImageModel>? generatedImages,
    List<WorkspaceFileReferenceModel>? workspaceFileRefs,
    List<AssistantContentBlockModel>? contentBlocks,
    MemoryCitationModel? memoryCitation,
    ScheduleDraftModel? scheduleDraft,
    ScheduleRunResultModel? scheduleRunResult,
    InputRequestModel? inputRequest,
    SessionPlanSnapshotModel? planSnapshot,
  }) {
    return ChatMessageModel(
      id: id ?? this.id,
      type: type,
      text: text ?? this.text,
      timestamp: timestamp ?? this.timestamp,
      isComplete: isComplete ?? this.isComplete,
      isPendingSteering: isPendingSteering,
      tag: tag,
      eventType: eventType ?? this.eventType,
      toolType: replaceEventMetadata ? toolType : toolType ?? this.toolType,
      eventStatus: replaceEventMetadata
          ? eventStatus
          : eventStatus ?? this.eventStatus,
      eventLevel: replaceEventMetadata
          ? eventLevel
          : eventLevel ?? this.eventLevel,
      permissionDenied: replaceEventMetadata
          ? permissionDenied
          : permissionDenied ?? this.permissionDenied,
      command: replaceEventMetadata ? command : command ?? this.command,
      exitCode: replaceEventMetadata ? exitCode : exitCode ?? this.exitCode,
      turnId: turnId ?? this.turnId,
      callId: replaceEventMetadata ? callId : callId ?? this.callId,
      agentLaunch: replaceEventMetadata
          ? agentLaunch ?? false
          : agentLaunch ?? this.agentLaunch,
      assistantPhase: assistantPhase ?? this.assistantPhase,
      contentRef: contentRef ?? this.contentRef,
      isTextTruncated: isTextTruncated ?? this.isTextTruncated,
      details: details ?? this.details,
      attachments: attachments ?? this.attachments,
      generatedImages: generatedImages ?? this.generatedImages,
      workspaceFileRefs: workspaceFileRefs ?? this.workspaceFileRefs,
      contentBlocks: contentBlocks ?? this.contentBlocks,
      memoryCitation: memoryCitation ?? this.memoryCitation,
      scheduleDraft: scheduleDraft ?? this.scheduleDraft,
      scheduleRunResult: scheduleRunResult ?? this.scheduleRunResult,
      inputRequest: inputRequest ?? this.inputRequest,
      planSnapshot: planSnapshot ?? this.planSnapshot,
    );
  }
}
