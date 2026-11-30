String formatInteractionTime(String timestamp, {DateTime? now}) {
  final raw = timestamp.trim();
  if (raw.isEmpty) {
    return '';
  }

  final parsed = DateTime.tryParse(raw);
  if (parsed == null) {
    return '';
  }

  final localTime = parsed.toLocal();
  final current = now ?? DateTime.now();
  final isSameDay =
      localTime.year == current.year &&
      localTime.month == current.month &&
      localTime.day == current.day;
  final time = '${_twoDigits(localTime.hour)}:${_twoDigits(localTime.minute)}';

  if (isSameDay) {
    return time;
  }

  return '${_twoDigits(localTime.month)}-${_twoDigits(localTime.day)} $time';
}

String _twoDigits(int value) => value.toString().padLeft(2, '0');
