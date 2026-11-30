import 'dart:async';
import 'package:flutter/material.dart';

/// 只在当前路由和前台刷新；完成后再计时，慢请求不会堆叠。
class ScheduleAutoRefresh extends StatefulWidget {
  const ScheduleAutoRefresh({
    super.key,
    required this.onRefresh,
    required this.child,
    this.enabled = true,
    this.interval = const Duration(seconds: 20),
  });
  final Future<void> Function() onRefresh;
  final Widget child;
  final bool enabled;
  final Duration interval;
  @override
  State<ScheduleAutoRefresh> createState() => _ScheduleAutoRefreshState();
}

class _ScheduleAutoRefreshState extends State<ScheduleAutoRefresh>
    with WidgetsBindingObserver {
  Timer? _timer;
  bool _busy = false;
  bool _current = false;
  bool _foreground = true;
  @override
  void initState() {
    super.initState();
    _foreground =
        WidgetsBinding.instance.lifecycleState == null ||
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed;
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _current = ModalRoute.isCurrentOf(context) ?? true;
    _schedule();
  }

  @override
  void didUpdateWidget(covariant ScheduleAutoRefresh oldWidget) {
    super.didUpdateWidget(oldWidget);
    _schedule();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    _schedule();
  }

  void _schedule() {
    _timer?.cancel();
    if (!mounted || !widget.enabled || !_current || !_foreground || _busy) {
      return;
    }
    _timer = Timer(widget.interval, () async {
      _busy = true;
      try {
        await widget.onRefresh();
      } finally {
        _busy = false;
        if (mounted) _schedule();
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
