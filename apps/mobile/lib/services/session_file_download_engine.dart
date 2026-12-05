part of 'session_file_download_service.dart';

extension _SessionFileDownloadEngine on SessionFileDownloadService {
  Future<_InitialDownloadResponse> _openInitialResponse({
    required List<SessionFileDownloadSource> sources,
    required SessionFileDownloadCancellation token,
    required _DownloadCoordinator coordinator,
    required String Function(http.Response) errorMessage,
  }) async {
    var retryIndex = 0;
    while (true) {
      token._check();
      coordinator.throwIfFailed();
      final sourceIndex = coordinator.preferredSourceIndex;
      final source = sources[sourceIndex];
      final client = coordinator.requests.open();
      try {
        final request = http.Request('GET', source.uri);
        request.headers.addAll({
          ...source.headers,
          'Range': 'bytes=0-${segmentBytes - 1}',
          'Accept-Encoding': 'identity',
        });
        final response = await client.send(request).timeout(idleTimeout);
        token._check();
        if (response.statusCode == 416 &&
            response.headers['content-range'] == 'bytes */0') {
          coordinator.markSourceUsed(sourceIndex);
          coordinator.requests.close(client);
          return _InitialDownloadResponse.empty(sourceIndex);
        }
        if (response.statusCode == 200) {
          coordinator.markSourceUsed(sourceIndex);
          coordinator.markSingleConnectionFallback();
          return _InitialDownloadResponse.legacy(
            response: response,
            client: client,
            sourceIndex: sourceIndex,
          );
        }
        if (response.statusCode != 206) {
          throw await _responseException(response, errorMessage);
        }
        final range = _parseContentRange(response.headers['content-range']);
        final etag = response.headers['etag'];
        final expectedEnd = range == null
            ? -1
            : math.min(segmentBytes, range.total) - 1;
        if (range == null ||
            range.start != 0 ||
            range.end != expectedEnd ||
            range.total <= range.end ||
            etag == null ||
            etag.isEmpty) {
          throw Exception(AppText.current('文件已变化或下载响应无效，请重新下载。'));
        }
        coordinator.markSourceUsed(sourceIndex);
        coordinator.markRangeSupported();
        return _InitialDownloadResponse.ranged(
          response: response,
          client: client,
          sourceIndex: sourceIndex,
          total: range.total,
          etag: etag,
        );
      } catch (error) {
        coordinator.requests.close(client);
        token._check();
        if (!_isRetryable(error)) rethrow;
        coordinator.reportSourceFailure(sourceIndex, error);
        if (coordinator.promoteSourceAfterFailure(sourceIndex)) {
          retryIndex = 0;
          continue;
        }
        if (retryIndex >= retryDelays.length) rethrow;
        await Future<void>.delayed(retryDelays[retryIndex++]);
      }
    }
  }

  Future<void> _downloadLegacyResponse({
    required _InitialDownloadResponse initial,
    required File file,
    required SessionFileDownloadCancellation token,
    required _DownloadCoordinator coordinator,
  }) async {
    final response = initial.response!;
    final expectedLength = response.contentLength;
    RandomAccessFile? output;
    var received = 0;
    try {
      output = await file.open(mode: FileMode.write);
      await for (final chunk in response.stream.timeout(idleTimeout)) {
        token._check();
        coordinator.throwIfFailed();
        received += chunk.length;
        if (expectedLength != null && received > expectedLength) {
          throw Exception(AppText.current('文件下载不完整，请重试。'));
        }
        await output.writeFrom(chunk);
        coordinator.reportAbsoluteProgress(received, expectedLength);
      }
      if (expectedLength != null && received != expectedLength) {
        throw _RetryableDownloadException(AppText.current('文件下载不完整，请重试。'));
      }
      await output.flush();
      coordinator.reportAbsoluteProgress(received, received);
    } finally {
      coordinator.requests.close(initial.client!);
      await output?.close();
    }
  }

  Future<void> _downloadRanges({
    required _InitialDownloadResponse initial,
    required List<SessionFileDownloadSource> sources,
    required File file,
    required SessionFileDownloadCancellation token,
    required _DownloadCoordinator coordinator,
    required String Function(http.Response) errorMessage,
  }) async {
    final total = initial.total!;
    final etag = initial.etag!;
    // 所有 worker 共用一个文件描述符。每个 worker 单独以 writeOnly 打开会
    // 触发 O_TRUNC，把其他连接已经写入的数据清空。
    final output = await file.open(mode: FileMode.writeOnly);
    try {
      await output.truncate(total);
      final writer = _DownloadFileWriter(output);

      final segments = <_DownloadSegment>[];
      for (var start = 0; start < total; start += segmentBytes) {
        segments.add(
          _DownloadSegment(
            start: start,
            end: math.min(total - 1, start + segmentBytes - 1),
          ),
        );
      }
      final connectionCount = math.min(maxParallelConnections, segments.length);
      coordinator.start(total, connectionCount);
      var nextSegment = 1;
      _DownloadSegment? takeNextSegment() {
        if (coordinator.hasFailed || nextSegment >= segments.length) {
          return null;
        }
        return segments[nextSegment++];
      }

      Future<void> runWorker(
        _DownloadWorker worker, {
        _InitialDownloadResponse? firstResponse,
      }) async {
        try {
          if (firstResponse != null) {
            await _downloadSegment(
              worker: worker,
              segment: segments.first,
              initialResponse: firstResponse,
              sources: sources,
              total: total,
              etag: etag,
              output: writer,
              token: token,
              coordinator: coordinator,
              errorMessage: errorMessage,
              allowSingleConnectionFallbackSignal: true,
            );
          }
          while (true) {
            token._check();
            coordinator.throwIfFailed();
            final segment = takeNextSegment();
            if (segment == null) break;
            await _downloadSegment(
              worker: worker,
              segment: segment,
              sources: sources,
              total: total,
              etag: etag,
              output: writer,
              token: token,
              coordinator: coordinator,
              errorMessage: errorMessage,
              allowSingleConnectionFallbackSignal: true,
            );
          }
        } catch (error, stackTrace) {
          if (error is! SessionFileDownloadCancelled && !token.isCancelled) {
            if (error is _SingleConnectionFallbackSignal) return;
            if (_isRetryable(error)) {
              coordinator.requestSingleConnectionFallback();
            } else {
              coordinator.fail(error, stackTrace);
            }
          }
        }
      }

      final workers = <_DownloadWorker>[
        _DownloadWorker(coordinator.requests, initial.client!),
        for (var index = 1; index < connectionCount; index++)
          _DownloadWorker(coordinator.requests, coordinator.requests.open()),
      ];
      await Future.wait([
        runWorker(workers.first, firstResponse: initial),
        for (final worker in workers.skip(1)) runWorker(worker),
      ]);
      token._check();
      coordinator.throwIfFailed();
      if (coordinator.singleConnectionFallbackRequested) {
        final worker = _DownloadWorker(
          coordinator.requests,
          coordinator.requests.open(),
        );
        try {
          // 多路连续失败后收拢为一个 worker，只补齐尚未落盘的字节范围。
          for (final segment in segments) {
            if (segment.complete) continue;
            token._check();
            coordinator.throwIfFailed();
            await _downloadSegment(
              worker: worker,
              segment: segment,
              sources: sources,
              total: total,
              etag: etag,
              output: writer,
              token: token,
              coordinator: coordinator,
              errorMessage: errorMessage,
              // 已经处于单连接补齐阶段，失败时按普通重试策略处理，
              // 不再重复抛出“切换单连接”信号。
              allowSingleConnectionFallbackSignal: false,
            );
          }
        } finally {
          coordinator.requests.close(worker.client);
        }
      }
      await writer.flush();
      coordinator.reportAbsoluteProgress(total, total);
    } finally {
      await output.close();
    }
  }

  Future<void> _downloadSegment({
    required _DownloadWorker worker,
    required _DownloadSegment segment,
    required List<SessionFileDownloadSource> sources,
    required int total,
    required String etag,
    required _DownloadFileWriter output,
    required SessionFileDownloadCancellation token,
    required _DownloadCoordinator coordinator,
    required String Function(http.Response) errorMessage,
    required bool allowSingleConnectionFallbackSignal,
    _InitialDownloadResponse? initialResponse,
  }) async {
    var pendingInitial = initialResponse;
    var retryIndex = 0;
    while (!segment.complete) {
      token._check();
      coordinator.throwIfFailed();
      final sourceIndex =
          pendingInitial?.sourceIndex ?? coordinator.preferredSourceIndex;
      final source = sources[sourceIndex];
      http.StreamedResponse response;
      var activeRequestTracked = false;
      try {
        if (pendingInitial != null) {
          response = pendingInitial.response!;
          pendingInitial = null;
          coordinator.rangeRequestStarted();
          activeRequestTracked = true;
        } else {
          final client = worker.client;
          final requestStart = segment.start + segment.received;
          final request = http.Request('GET', source.uri);
          request.headers.addAll({
            ...source.headers,
            'Range': 'bytes=$requestStart-${segment.end}',
            'If-Match': etag,
            'Accept-Encoding': 'identity',
          });
          coordinator.rangeRequestStarted();
          activeRequestTracked = true;
          response = await client.send(request).timeout(idleTimeout);
        }
        await _consumeRangeResponse(
          response: response,
          sourceIndex: sourceIndex,
          segment: segment,
          total: total,
          etag: etag,
          output: output,
          token: token,
          coordinator: coordinator,
          errorMessage: errorMessage,
        );
        coordinator.rangeRequestFinished();
        activeRequestTracked = false;
        retryIndex = 0;
      } catch (error) {
        if (activeRequestTracked) coordinator.rangeRequestFinished();
        token._check();
        coordinator.throwIfFailed();
        if (allowSingleConnectionFallbackSignal &&
            coordinator.singleConnectionFallbackRequested &&
            _isRetryable(error)) {
          throw const _SingleConnectionFallbackSignal();
        }
        if (!_isRetryable(error)) rethrow;
        coordinator.reportSourceFailure(sourceIndex, error);
        // 失败连接不再复用；成功连接由同一个 worker 顺序复用，减少后续 Range 的握手开销。
        worker.reset();
        if (sourceIndex < coordinator.preferredSourceIndex ||
            coordinator.promoteSourceAfterFailure(sourceIndex)) {
          retryIndex = 0;
          continue;
        }
        if (retryIndex >= retryDelays.length) rethrow;
        await Future<void>.delayed(retryDelays[retryIndex++]);
      }
    }
  }

  Future<void> _consumeRangeResponse({
    required http.StreamedResponse response,
    required int sourceIndex,
    required _DownloadSegment segment,
    required int total,
    required String etag,
    required _DownloadFileWriter output,
    required SessionFileDownloadCancellation token,
    required _DownloadCoordinator coordinator,
    required String Function(http.Response) errorMessage,
  }) async {
    if (response.statusCode != 206) {
      throw await _responseException(response, errorMessage);
    }
    final range = _parseContentRange(response.headers['content-range']);
    final requestStart = segment.start + segment.received;
    final responseEtag = response.headers['etag'];
    final expectedLength = segment.end - requestStart + 1;
    if (range == null ||
        range.start != requestStart ||
        range.end != segment.end ||
        range.total != total ||
        responseEtag != etag ||
        (response.contentLength != null &&
            response.contentLength != expectedLength)) {
      throw Exception(AppText.current('文件已变化或下载响应无效，请重新下载。'));
    }
    coordinator.markSourceUsed(sourceIndex);
    var responseReceived = 0;
    await for (final chunk in response.stream.timeout(idleTimeout)) {
      token._check();
      coordinator.throwIfFailed();
      if (responseReceived + chunk.length > expectedLength) {
        throw Exception(AppText.current('文件下载不完整，请重试。'));
      }
      await output.writeAt(requestStart + responseReceived, chunk);
      responseReceived += chunk.length;
      segment.received += chunk.length;
      coordinator.addReceived(chunk.length);
    }
    if (responseReceived != expectedLength) {
      throw _RetryableDownloadException(AppText.current('文件下载不完整，请重试。'));
    }
  }

  Future<Exception> _responseException(
    http.StreamedResponse response,
    String Function(http.Response) errorMessage,
  ) async {
    final body = <int>[];
    try {
      await for (final chunk in response.stream.timeout(idleTimeout)) {
        if (body.length + chunk.length > 64 * 1024) {
          return Exception(AppText.current('下载文件失败'));
        }
        body.addAll(chunk);
      }
    } catch (error) {
      return _RetryableDownloadException(error.toString());
    }
    final message = errorMessage(
      http.Response.bytes(body, response.statusCode, headers: response.headers),
    );
    if (response.statusCode == 408 ||
        response.statusCode == 429 ||
        response.statusCode >= 500) {
      return _RetryableDownloadException(message);
    }
    return Exception(message);
  }

  _ContentRange? _parseContentRange(String? value) {
    final match = RegExp(r'^bytes (\d+)-(\d+)/(\d+)$').firstMatch(value ?? '');
    final start = int.tryParse(match?.group(1) ?? '');
    final end = int.tryParse(match?.group(2) ?? '');
    final total = int.tryParse(match?.group(3) ?? '');
    if (start == null ||
        end == null ||
        total == null ||
        start < 0 ||
        start > end ||
        total <= end) {
      return null;
    }
    return _ContentRange(start: start, end: end, total: total);
  }

  bool _isRetryable(Object error) =>
      error is _RetryableDownloadException ||
      error is TimeoutException ||
      error is SocketException ||
      error is HttpException ||
      error is http.ClientException;
}

class _SingleConnectionFallbackSignal implements Exception {
  const _SingleConnectionFallbackSignal();
}
