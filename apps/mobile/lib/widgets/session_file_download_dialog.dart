import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../services/session_file_download_service.dart';
import 'app_dialog.dart';

class SessionFileDownloadResult {
  const SessionFileDownloadResult({this.download, this.error});
  final DownloadedSessionFile? download;
  final Object? error;
}

class SessionFileDownloadDialog extends StatefulWidget {
  const SessionFileDownloadDialog({
    super.key,
    required this.fileName,
    required this.download,
  });

  final String fileName;
  final Future<DownloadedSessionFile> Function(
    SessionFileDownloadCancellation cancellation,
    void Function(int, int?) onProgress,
  )
  download;

  @override
  State<SessionFileDownloadDialog> createState() =>
      _SessionFileDownloadDialogState();
}

class _SessionFileDownloadDialogState extends State<SessionFileDownloadDialog>
    with WidgetsBindingObserver {
  final _cancellation = SessionFileDownloadCancellation();
  final _progressWatch = Stopwatch()..start();
  double? _progress;
  bool _finished = false;
  SessionFileDownloadResult? _pendingResult;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(_run());
  }

  Future<void> _run() async {
    try {
      final file = await widget.download(_cancellation, (received, total) {
        if (!mounted || _finished) return;
        // 网络块可能很密集，进度 UI 每秒至多更新 4 次，结束时立即更新。
        if (_progressWatch.elapsedMilliseconds < 250 && received != total) {
          return;
        }
        _progressWatch.reset();
        setState(() {
          final nextProgress = total != null && total > 0
              ? (received / total).clamp(0.0, 1.0)
              : null;
          // 线路切换或底层重试也不能让用户看到进度倒退。
          _progress = nextProgress == null || _progress == null
              ? nextProgress
              : math.max(_progress!, nextProgress);
        });
      });
      if (!mounted || _finished) {
        await file.dispose();
        return;
      }
      _finish(SessionFileDownloadResult(download: file));
    } on SessionFileDownloadCancelled {
      _finish(null);
    } catch (error) {
      _finish(SessionFileDownloadResult(error: error));
    }
  }

  void _finish(SessionFileDownloadResult? result) {
    if (!mounted || _finished) return;
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    if (result != null &&
        lifecycle != null &&
        lifecycle != AppLifecycleState.resumed) {
      // 后台完成只保留结果；返回前台才交给保存选择器，避免后台启动系统窗口失败。
      _pendingResult = result;
      return;
    }
    final pending = _pendingResult;
    _pendingResult = null;
    if (pending?.download != null && pending != result) {
      unawaited(pending!.download!.dispose());
    }
    _finished = true;
    Navigator.of(context).pop(result);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    // 等前台第一帧再关闭下载弹窗，让调用方安全打开系统保存窗口。
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final pending = _pendingResult;
      if (pending != null) _finish(pending);
    });
  }

  void _cancel() {
    _cancellation.cancel();
    _finish(null);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    final pending = _pendingResult;
    _pendingResult = null;
    if (pending?.download != null) unawaited(pending!.download!.dispose());
    _cancellation.cancel();
    _progressWatch.stop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    onPopInvokedWithResult: (didPop, _) {
      if (!didPop) _cancel();
    },
    child: AppDialog(
      icon: Icons.file_download_outlined,
      title: Text(context.tr('正在下载')),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(widget.fileName, maxLines: 2, overflow: TextOverflow.ellipsis),
          const SizedBox(height: 16),
          LinearProgressIndicator(value: _progress),
        ],
      ),
      actions: [TextButton(onPressed: _cancel, child: Text(context.tr('取消')))],
    ),
  );
}
