import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';
import 'package:remote_vibecoding_mobile/services/diagnostics_summary.dart';
import 'package:remote_vibecoding_mobile/services/gateway_connection_quality.dart';

void main() {
  test('摘要白名单不包含名称、账号、地址、路径、原始异常与任意错误字符串', () {
    final diagnostics = DiagnosticsInfoModel.fromJson({
      'gatewayName': 'http://private-gateway/secret-key',
      'gatewayVersion': '1.5.10',
      'timestamp': '2026-10-06T10:00:00Z',
      'allowedFilesystemRoots': ['/private/user'],
      'agentProviders': {
        'items': [
          {
            'type': 'openai-compatible',
            'displayName': 'Bearer secret-key /private',
            'configured': true,
            'enabled': true,
            'status': 'ready',
          },
        ],
      },
    });
    final summary = buildDiagnosticsSummary(
      appVersion: '1.5.10+185',
      diagnostics: diagnostics,
      quality: ConnectionQualitySnapshot(
        errors: [
          DiagnosticHttpError(
            at: DateTime.utc(2026),
            code: 'secret-key',
            statusCode: 400,
            requestId: 'http://private-gateway',
          ),
          DiagnosticHttpError(
            at: DateTime.utc(2026),
            code: 'bad_request',
            statusCode: 400,
            requestId: '202610051110099030238458268d9d6QJNvRKLU',
          ),
        ],
      ),
    );
    expect(summary, contains('1.5.10+185'));
    expect(summary, contains('202610051110099030238458268d9d6QJNvRKLU'));
    for (final secret in ['private', 'secret-key', 'Bearer', 'http://']) {
      expect(summary, isNot(contains(secret)));
    }
    expect(utf8.encode(summary).length, lessThanOrEqualTo(8192));
  });
  test('缺少诊断快照仍能生成摘要，超长或恶意版本不回显', () {
    final summary = buildDiagnosticsSummary(
      appVersion: 'sk-secret',
      quality: const ConnectionQualitySnapshot(),
    );
    expect(summary, isNot(contains('sk-secret')));
    expect(summary, contains('未提供'));
  });
}
