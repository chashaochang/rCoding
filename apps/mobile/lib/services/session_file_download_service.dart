import 'dart:async';
import 'dart:developer' as developer;
import 'dart:io';
import 'dart:math' as math;

import 'package:http/http.dart' as http;
import 'package:path/path.dart' as path;

import '../l10n/app_text.dart';
import 'relay_e2ee_http_client.dart';

part 'session_file_download_engine.dart';
part 'session_file_download_state.dart';

class SessionFileDownloadCancelled implements Exception {}

class SessionFileDownloadCancellation {
  bool _cancelled = false;
  final _listeners = <void Function()>{};

  bool get isCancelled => _cancelled;

  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    for (final listener in _listeners.toList()) {
      listener();
    }
  }

  void _check() {
    if (_cancelled) throw SessionFileDownloadCancelled();
  }
}

class SessionFileDownloadSource {
  const SessionFileDownloadSource({required this.uri, required this.headers});

  final Uri uri;
  final Map<String, String> headers;
}

class SessionFileDownloadDiagnostics {
  const SessionFileDownloadDiagnostics({
    required this.configuredConnectionLimit,
    required this.workerConnectionCount,
    required this.peakActiveRangeRequests,
    required this.rangeSupported,
    required this.usedSingleConnectionFallback,
    required this.totalBytes,
    required this.elapsed,
  });

  final int configuredConnectionLimit;
  final int workerConnectionCount;
  final int peakActiveRangeRequests;
  final bool rangeSupported;
  final bool usedSingleConnectionFallback;
  final int totalBytes;
  final Duration elapsed;

  double get bytesPerSecond => elapsed.inMicroseconds == 0
      ? 0
      : totalBytes * 1000000 / elapsed.inMicroseconds;
}

class DownloadedSessionFile {
  const DownloadedSessionFile(
    this.file, {
    this.temporaryDirectory,
    this.sourceIndex = 0,
    this.diagnostics,
  });

  final File file;
  final Directory? temporaryDirectory;
  final int sourceIndex;
  final SessionFileDownloadDiagnostics? diagnostics;

  Future<void> dispose() async {
    final directory = temporaryDirectory;
    if (directory != null) {
      if (await directory.exists()) await directory.delete(recursive: true);
    } else if (await file.exists()) {
      await file.delete();
    }
  }
}

class SessionFileDownloadService {
  const SessionFileDownloadService({
    this.idleTimeout = const Duration(seconds: 60),
    this.temporaryDirectory,
    this.maxParallelConnections = 4,
    this.segmentBytes = chunkBytes,
    this.retryDelays = const [
      Duration(milliseconds: 300),
      Duration(seconds: 1),
      Duration(seconds: 2),
    ],
  }) : assert(maxParallelConnections > 0),
       assert(segmentBytes > 0);

  static const chunkBytes = 4 * 1024 * 1024;
  final Duration idleTimeout;
  final Directory? temporaryDirectory;
  final int maxParallelConnections;
  final int segmentBytes;
  final List<Duration> retryDelays;

  Future<DownloadedSessionFile> download({
    required Uri uri,
    required Map<String, String> headers,
    required String fileName,
    required String Function(http.Response) errorMessage,
    List<SessionFileDownloadSource> fallbackSources = const [],
    SessionFileDownloadCancellation? cancellation,
    void Function(int received, int? total)? onProgress,
    void Function(int sourceIndex, Object error)? onSourceFailure,
  }) async {
    final token = cancellation ?? SessionFileDownloadCancellation();
    token._check();
    final sources = [
      SessionFileDownloadSource(uri: uri, headers: headers),
      ...fallbackSources,
    ];
    final directory = await (temporaryDirectory ?? Directory.systemTemp)
        .createTemp('rcoding-download-');
    var safeName = path.basename(fileName.replaceAll('\\', '/'));
    safeName = safeName.replaceAll(RegExp(r'[\\/:*?"<>|\u0000-\u001F]'), '_');
    if (safeName.isEmpty || safeName == '.' || safeName == '..') {
      safeName = 'download';
    }
    final file = File(path.join(directory.path, safeName));
    final requests = _DownloadRequestPool(createRelayE2eeClient);
    final coordinator = _DownloadCoordinator(
      sourceCount: sources.length,
      onProgress: onProgress,
      onSourceFailure: onSourceFailure,
      requests: requests,
      configuredConnectionLimit: maxParallelConnections,
    );
    final stopwatch = Stopwatch()..start();
    void abort() => requests.abort();
    token._listeners.add(abort);
    var succeeded = false;
    try {
      final initial = await _openInitialResponse(
        sources: sources,
        token: token,
        coordinator: coordinator,
        errorMessage: errorMessage,
      );
      if (initial.empty) {
        await file.create();
        onProgress?.call(0, 0);
      } else if (initial.total == null || initial.etag == null) {
        coordinator.markSingleConnectionFallback();
        await _downloadLegacyResponse(
          initial: initial,
          file: file,
          token: token,
          coordinator: coordinator,
        );
      } else {
        await _downloadRanges(
          initial: initial,
          sources: sources,
          file: file,
          token: token,
          coordinator: coordinator,
          errorMessage: errorMessage,
        );
      }
      token._check();
      coordinator.throwIfFailed();
      succeeded = true;
      stopwatch.stop();
      final diagnostics = coordinator.diagnostics(stopwatch.elapsed);
      return DownloadedSessionFile(
        file,
        temporaryDirectory: directory,
        sourceIndex: coordinator.highestSourceIndex,
        diagnostics: diagnostics,
      );
    } catch (_) {
      token._check();
      rethrow;
    } finally {
      if (stopwatch.isRunning) stopwatch.stop();
      final diagnostics = coordinator.diagnostics(stopwatch.elapsed);
      developer.log(
        'outcome=${succeeded
            ? 'completed'
            : token.isCancelled
            ? 'cancelled'
            : 'failed'} '
        'bytes=${diagnostics.totalBytes} '
        'connection_limit=${diagnostics.configuredConnectionLimit} '
        'workers=${diagnostics.workerConnectionCount} '
        'peak_active_ranges=${diagnostics.peakActiveRangeRequests} '
        'range_supported=${diagnostics.rangeSupported} '
        'single_connection_fallback=${diagnostics.usedSingleConnectionFallback} '
        'elapsed_ms=${diagnostics.elapsed.inMilliseconds} '
        'bytes_per_second=${diagnostics.bytesPerSecond.toStringAsFixed(0)}',
        name: 'rcoding.session_file_download',
      );
      token._listeners.remove(abort);
      requests.abort();
      if (!succeeded && await directory.exists()) {
        await directory.delete(recursive: true);
      }
    }
  }
}
