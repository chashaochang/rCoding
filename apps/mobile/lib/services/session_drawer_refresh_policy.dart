const sessionDrawerRefreshInterval = Duration(seconds: 3);

bool shouldRefreshSessionDrawer({
  required DateTime? lastRefreshAt,
  required DateTime now,
  Duration minimumInterval = sessionDrawerRefreshInterval,
}) {
  if (lastRefreshAt == null) return true;

  final elapsed = now.difference(lastRefreshAt);
  // 设备时间回拨时立即重建节流基线，避免侧栏刷新被长时间锁住。
  return elapsed.isNegative || elapsed >= minimumInterval;
}
