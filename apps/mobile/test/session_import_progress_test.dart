import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/session_import_job.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

void main() {
  test('导入任务模型限制百分比并解析完成会话', () {
    final job = SessionImportJobModel.fromJson({
      'id': 'job-1',
      'threadId': 'thread-1',
      'provider': 'codex',
      'status': 'completed',
      'bytesRead': 200,
      'totalBytes': 100,
      'progress': 120,
      'parsedLineCount': 8,
      'persistedEventCount': 6,
      'session': _sessionJson(),
    });

    expect(job.progress, 100);
    expect(job.isCompleted, isTrue);
    expect(job.session?.id, 'session-1');
  });

  test('App 使用异步任务导入并持续报告真实进度', () async {
    final requestedPaths = <String>[];
    Map<String, dynamic>? createBody;
    var pollCount = 0;
    final server = await _startServer((request) async {
      requestedPaths.add(request.uri.path);
      if (request.method == 'POST') {
        createBody =
            (jsonDecode(await utf8.decoder.bind(request).join()) as Map)
                .cast<String, dynamic>();
        await _writeJson(request, HttpStatus.accepted, {
          'job': _jobJson(status: 'queued', progress: 0),
        });
        return;
      }

      pollCount += 1;
      if (pollCount == 1) {
        await _writeJson(request, HttpStatus.ok, {
          'job': _jobJson(status: 'reading', progress: 42),
        });
        return;
      }
      if (pollCount == 2) {
        await _writeJson(request, HttpStatus.ok, {
          'job': _jobJson(status: 'persisting', progress: 88),
        });
        return;
      }
      await _writeJson(request, HttpStatus.ok, {
        'job': _jobJson(
          status: 'completed',
          progress: 100,
          session: _sessionJson(),
        ),
      });
    });
    addTearDown(() => server.close(force: true));
    final api = GatewayApi(
      requestTimeout: const Duration(seconds: 1),
      sessionImportPollInterval: Duration.zero,
    );
    final progress = <SessionImportJobModel>[];

    final session = await api.importSession(
      _config(server),
      threadId: 'thread-1',
      onProgress: progress.add,
    );

    expect(createBody, containsPair('async', true));
    expect(requestedPaths.first, '/sessions/import');
    expect(requestedPaths.skip(1), everyElement('/sessions/import/jobs/job-1'));
    expect(progress.map((job) => job.progress), [0, 42, 88, 100]);
    expect(session.id, 'session-1');
  });

  test('失败的导入任务返回 Gateway 错误且不伪造完成', () async {
    final server = await _startServer((request) async {
      if (request.method == 'POST') {
        await _writeJson(request, HttpStatus.accepted, {
          'job': _jobJson(status: 'queued', progress: 0),
        });
        return;
      }
      await _writeJson(request, HttpStatus.ok, {
        'job': {..._jobJson(status: 'failed', progress: 37), 'error': '归档读取失败'},
      });
    });
    addTearDown(() => server.close(force: true));
    final api = GatewayApi(
      requestTimeout: const Duration(seconds: 1),
      sessionImportPollInterval: Duration.zero,
    );

    await expectLater(
      api.importSession(_config(server), threadId: 'thread-1'),
      throwsA(predicate((error) => error.toString().contains('归档读取失败'))),
    );
  });
}

Future<HttpServer> _startServer(
  Future<void> Function(HttpRequest request) handler,
) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
  server.listen(handler);
  return server;
}

Future<void> _writeJson(
  HttpRequest request,
  int statusCode,
  Map<String, dynamic> body,
) async {
  request.response.statusCode = statusCode;
  request.response.headers.contentType = ContentType.json;
  request.response.write(jsonEncode(body));
  await request.response.close();
}

AuthConfig _config(HttpServer server) => AuthConfig(
  baseUrl: 'http://${server.address.address}:${server.port}',
  username: 'tester',
  token: 'token',
  connectionMode: GatewayConnectionMode.primaryOnly,
);

Map<String, dynamic> _jobJson({
  required String status,
  required int progress,
  Map<String, dynamic>? session,
}) {
  final result = <String, dynamic>{
    'id': 'job-1',
    'threadId': 'thread-1',
    'provider': 'codex',
    'status': status,
    'bytesRead': progress,
    'totalBytes': 100,
    'progress': progress,
    'parsedLineCount': progress ~/ 5,
    'persistedEventCount': progress ~/ 10,
    'createdAt': '2026-09-01T00:00:00.000Z',
    'updatedAt': '2026-09-01T00:00:01.000Z',
  };
  if (session != null) {
    result['session'] = session;
  }
  return result;
}

Map<String, dynamic> _sessionJson() {
  return {
    'id': 'session-1',
    'provider': 'codex',
    'providerSessionId': 'thread-1',
    'title': '已导入会话',
    'workspacePath': '/data/project',
    'status': 'completed',
    'command': 'codex app-server',
    'args': ['history/import'],
    'prompt': '第一条需求',
    'createdAt': '2026-09-01T00:00:00.000Z',
    'lastUpdatedAt': '2026-09-01T00:00:01.000Z',
    'canResume': true,
    'resumeStatus': 'resumable',
  };
}
