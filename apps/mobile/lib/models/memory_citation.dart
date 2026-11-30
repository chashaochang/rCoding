class MemoryCitationEntryModel {
  const MemoryCitationEntryModel({
    required this.note,
    required this.sourceLabel,
  });

  final String note;
  final String sourceLabel;
}

class MemoryCitationModel {
  const MemoryCitationModel({
    required this.entries,
    required this.sourceThreadCount,
    this.turnId,
    this.itemId,
  });

  final List<MemoryCitationEntryModel> entries;
  final int sourceThreadCount;
  final String? turnId;
  final String? itemId;

  factory MemoryCitationModel.fromPayload(Map<String, dynamic> payload) {
    final entries = ((payload['entries'] as List?) ?? const [])
        .take(8)
        .whereType<Map>()
        .map((entry) {
          final note = entry['note']?.toString().trim() ?? '';
          final label = entry['sourceLabel']?.toString().trim() ?? '';
          return MemoryCitationEntryModel(
            note: note,
            sourceLabel: label.isEmpty ? '历史记忆' : label,
          );
        })
        .where((entry) => entry.note.isNotEmpty)
        .toList(growable: false);
    final sourceCount = payload['sourceThreadCount'];
    return MemoryCitationModel(
      entries: entries,
      sourceThreadCount: sourceCount is num
          ? sourceCount.toInt().clamp(0, 20)
          : 0,
      turnId: payload['turnId']?.toString(),
      itemId: payload['itemId']?.toString(),
    );
  }
}
