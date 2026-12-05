part of 'session_file_download_service.dart';

class _ContentRange {
  const _ContentRange({
    required this.start,
    required this.end,
    required this.total,
  });

  final int start;
  final int end;
  final int total;
}

class _DownloadSegment {
  _DownloadSegment({required this.start, required this.end});

  final int start;
  final int end;
  int received = 0;

  int get length => end - start + 1;
  bool get complete => received == length;
}

class _InitialDownloadResponse {
  const _InitialDownloadResponse._({
    required this.sourceIndex,
    this.response,
    this.client,
    this.total,
    this.etag,
    this.empty = false,
  });

  factory _InitialDownloadResponse.empty(int sourceIndex) =>
      _InitialDownloadResponse._(sourceIndex: sourceIndex, empty: true);

  factory _InitialDownloadResponse.legacy({
    required http.StreamedResponse response,
    required http.Client client,
    required int sourceIndex,
  }) => _InitialDownloadResponse._(
    response: response,
    client: client,
    sourceIndex: sourceIndex,
  );

  factory _InitialDownloadResponse.ranged({
    required http.StreamedResponse response,
    required http.Client client,
    required int sourceIndex,
    required int total,
    required String etag,
  }) => _InitialDownloadResponse._(
    response: response,
    client: client,
    sourceIndex: sourceIndex,
    total: total,
    etag: etag,
  );

  final http.StreamedResponse? response;
  final http.Client? client;
  final int sourceIndex;
  final int? total;
  final String? etag;
  final bool empty;
}

class _DownloadRequestPool {
  _DownloadRequestPool(this.createClient);

  final http.Client Function() createClient;
  final _clients = <http.Client>{};
  bool _aborted = false;

  http.Client open() {
    if (_aborted) throw SessionFileDownloadCancelled();
    final client = createClient();
    _clients.add(client);
    return client;
  }

  void close(http.Client client) {
    _clients.remove(client);
    client.close();
  }

  void closeAll() {
    for (final client in _clients.toList()) {
      close(client);
    }
  }

  http.Client replace(http.Client client) {
    close(client);
    return open();
  }

  void abort() {
    if (_aborted) return;
    _aborted = true;
    for (final client in _clients.toList()) {
      client.close();
    }
    _clients.clear();
  }
}

class _DownloadWorker {
  _DownloadWorker(this.requests, this.client);

  final _DownloadRequestPool requests;
  http.Client client;

  void reset() {
    client = requests.replace(client);
  }
}

/// 为多个并发 Range 响应提供带偏移的串行写入。
///
/// HTTP 请求仍然并发，只有同一个文件描述符的 setPosition/writeFrom
/// 临界区串行化，避免不同 worker 互相覆盖当前位置。
class _DownloadFileWriter {
  _DownloadFileWriter(this.file);

  final RandomAccessFile file;
  Future<void> _tail = Future<void>.value();

  Future<void> writeAt(int position, List<int> bytes) async {
    final previous = _tail;
    final gate = Completer<void>();
    _tail = gate.future;
    await previous;
    try {
      await file.setPosition(position);
      await file.writeFrom(bytes);
    } finally {
      gate.complete();
    }
  }

  Future<void> flush() async {
    await _tail;
    await file.flush();
  }
}

class _DownloadCoordinator {
  _DownloadCoordinator({
    required this.sourceCount,
    required this.onProgress,
    required this.onSourceFailure,
    required this.requests,
    required this.configuredConnectionLimit,
  });

  final int sourceCount;
  final void Function(int received, int? total)? onProgress;
  final void Function(int sourceIndex, Object error)? onSourceFailure;
  final _DownloadRequestPool requests;
  final int configuredConnectionLimit;
  final _reportedSourceFailures = <int>{};
  int preferredSourceIndex = 0;
  int highestSourceIndex = 0;
  int _received = 0;
  int? _total;
  Object? _failure;
  StackTrace? _failureStackTrace;
  int _workerConnectionCount = 0;
  int _activeRangeRequests = 0;
  int _peakActiveRangeRequests = 0;
  bool _rangeSupported = false;
  bool _usedSingleConnectionFallback = false;

  bool get hasFailed => _failure != null;

  void start(int total, int workerConnectionCount) {
    _total = total;
    _workerConnectionCount = workerConnectionCount;
    onProgress?.call(_received, total);
  }

  void startLegacy(int? total) {
    _total = total;
    _workerConnectionCount = 1;
  }

  void markRangeSupported() {
    _rangeSupported = true;
  }

  void markSingleConnectionFallback() {
    _usedSingleConnectionFallback = true;
    _workerConnectionCount = 1;
  }

  bool get singleConnectionFallbackRequested =>
      _singleConnectionFallbackRequested;

  bool _singleConnectionFallbackRequested = false;

  void requestSingleConnectionFallback() {
    if (_singleConnectionFallbackRequested) return;
    _singleConnectionFallbackRequested = true;
    markSingleConnectionFallback();
    // 关闭当前所有 Range 流；worker 会退出后由单连接从已写入偏移继续。
    requests.closeAll();
  }

  void rangeRequestStarted() {
    _activeRangeRequests += 1;
    if (_activeRangeRequests > _peakActiveRangeRequests) {
      _peakActiveRangeRequests = _activeRangeRequests;
    }
  }

  void rangeRequestFinished() {
    if (_activeRangeRequests > 0) _activeRangeRequests -= 1;
  }

  SessionFileDownloadDiagnostics diagnostics(Duration elapsed) =>
      SessionFileDownloadDiagnostics(
        configuredConnectionLimit: configuredConnectionLimit,
        workerConnectionCount: _workerConnectionCount,
        peakActiveRangeRequests: _peakActiveRangeRequests,
        rangeSupported: _rangeSupported,
        usedSingleConnectionFallback: _usedSingleConnectionFallback,
        totalBytes: _received,
        elapsed: elapsed,
      );

  void addReceived(int count) {
    _received += count;
    onProgress?.call(_received, _total);
  }

  void reportAbsoluteProgress(int received, int? total) {
    if (received > _received) _received = received;
    _total = total ?? _total;
    onProgress?.call(_received, _total);
  }

  void markSourceUsed(int sourceIndex) {
    if (sourceIndex > highestSourceIndex) highestSourceIndex = sourceIndex;
  }

  void reportSourceFailure(int sourceIndex, Object error) {
    if (_reportedSourceFailures.add(sourceIndex)) {
      onSourceFailure?.call(sourceIndex, error);
    }
  }

  bool promoteSourceAfterFailure(int failedSourceIndex) {
    if (failedSourceIndex != preferredSourceIndex ||
        preferredSourceIndex + 1 >= sourceCount) {
      return false;
    }
    preferredSourceIndex += 1;
    return true;
  }

  void fail(Object error, StackTrace stackTrace) {
    if (_failure != null) return;
    _failure = error;
    _failureStackTrace = stackTrace;
    requests.abort();
  }

  void throwIfFailed() {
    final failure = _failure;
    if (failure == null) return;
    Error.throwWithStackTrace(
      failure,
      _failureStackTrace ?? StackTrace.current,
    );
  }
}

class _RetryableDownloadException implements Exception {
  const _RetryableDownloadException(this.message);

  final String message;

  @override
  String toString() => message;
}
