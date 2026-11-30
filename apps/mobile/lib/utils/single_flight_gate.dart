class SingleFlightGate {
  bool _running = false;

  bool get isRunning => _running;

  Future<bool> run(Future<void> Function() action) async {
    if (_running) {
      return false;
    }

    // 连续点击会在第一个异步动作结束前再次进入这里。
    // 用单飞闸门只放行第一次，避免导航、弹层、提交类动作重复执行。
    _running = true;
    try {
      await action();
      return true;
    } finally {
      _running = false;
    }
  }
}
