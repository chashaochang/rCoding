String compactModelLabel(String value) {
  final normalized = value.trim();
  if (normalized.isEmpty) {
    return normalized;
  }

  final claudeMatch = RegExp(
    r'^claude-([a-z]+)-(\d+)(?:-(\d+))?$',
    caseSensitive: false,
  ).firstMatch(normalized);
  if (claudeMatch != null) {
    final family = claudeMatch.group(1) ?? '';
    final major = claudeMatch.group(2) ?? '';
    final minor = claudeMatch.group(3);
    final familyLabel = family.isEmpty
        ? 'Claude'
        : '${family[0].toUpperCase()}${family.substring(1).toLowerCase()}';
    return minor == null ? '$familyLabel $major' : '$familyLabel $major.$minor';
  }

  final gptMatch = RegExp(
    r'^gpt-(\d+(?:\.\d+)?)(?:-(.+))?$',
    caseSensitive: false,
  ).firstMatch(normalized);
  if (gptMatch != null) {
    final version = gptMatch.group(1) ?? '';
    final suffix = gptMatch.group(2);
    if (suffix == null || suffix.isEmpty) {
      return 'GPT $version';
    }
    return 'GPT $version ${suffix.replaceAll('-', ' ')}';
  }

  if (normalized.length <= 22) {
    return normalized;
  }

  return '${normalized.substring(0, 10)}...${normalized.substring(normalized.length - 8)}';
}
