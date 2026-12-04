import 'dart:convert';

import '../l10n/app_text.dart';
import '../models/diagnostics_info.dart';
import 'gateway_connection_path_tracker.dart';
import 'gateway_connection_quality.dart';

String _version(String? value) =>
    value != null &&
        value.length <= 48 &&
        RegExp(r'^\d{1,5}\.\d{1,5}\.\d{1,5}(?:\+\d{1,8})?$').hasMatch(value)
    ? value
    : AppText.current('未提供');

/// 摘要从允许字段重新构建，不对原始日志做字符串替换后复制。
String buildDiagnosticsSummary({
  String? appVersion,
  DiagnosticsInfoModel? diagnostics,
  required ConnectionQualitySnapshot quality,
  GatewayConnectionPathKind pathKind = GatewayConnectionPathKind.unknown,
}) {
  final lines = <String>[
    'rCoding ${AppText.current('诊断摘要')}',
    'App: ${_version(appVersion)}',
    'Gateway: ${_version(diagnostics?.gatewayVersion)}',
    '${AppText.current('连接方式')}: ${AppText.current(switch (pathKind) {
      GatewayConnectionPathKind.lanDirect => '局域网直连',
      GatewayConnectionPathKind.primaryDirect => '直接连接',
      GatewayConnectionPathKind.relay => '中继连接',
      GatewayConnectionPathKind.unknown => '未提供',
    })}',
    '${AppText.current('最近网络状态')}: ${AppText.current(switch (quality.reachable) {
      true => '可达',
      false => '最近请求失败',
      null => '尚无记录',
    })}',
    '${AppText.current('最近成功请求')}: ${quality.lastSuccessAt?.toUtc().toIso8601String() ?? AppText.current('未提供')}',
    '${AppText.current('异常断线 / 自动重连')}: ${quality.disconnects} / ${quality.reconnects}',
  ];
  const types = {
    'codex': 'Codex 官方',
    'openai-compatible': 'OpenAI 兼容',
    'claude-code': 'Claude Code',
    'pi-agent': 'PI Agent',
    'deepseek-harness': 'DeepSeek Harness',
  };
  final providers = diagnostics?.agentProviders.items.take(65).toList() ?? [];
  for (var i = 0; i < providers.length; i++) {
    final provider = providers[i];
    final type = provider.type.length > 64 ? null : types[provider.type];
    lines.add(
      'Provider ${i + 1} (${AppText.current(type ?? '其他类型')}): ${AppText.current(!provider.enabled
          ? '未启用'
          : provider.configured
          ? '配置完整'
          : '需要配置')}',
    );
  }
  for (final error in quality.errors.take(10)) {
    final status = error.statusCode;
    final id = safeDiagnosticRequestId(error.requestId);
    lines.add(
      '${error.at.toUtc().toIso8601String()} ${safeDiagnosticErrorCode(error.code)}${status != null && status >= 100 && status <= 599 ? ' HTTP $status' : ''}${id == null ? '' : ' requestId=$id'}',
    );
  }
  final buffer = StringBuffer();
  var bytes = 0;
  for (final line in lines) {
    final size = utf8.encode(line).length + 1;
    if (bytes + size > 8192 - 100) {
      buffer.writeln(AppText.current('摘要已截断'));
      break;
    }
    bytes += size;
    buffer.writeln(line);
  }
  return buffer.toString();
}
