import 'dart:async';
import 'dart:io';

import 'gateway_api_exception.dart';

enum AgentProviderBindingIssue {
  unknown,
  network,
  unauthorized,
  forbidden,
  incompatible,
  server,
  invalidData,
}

AgentProviderBindingIssue classifyAgentProviderBindingIssue(Object error) {
  if (error is GatewayProviderCatalogException) {
    return AgentProviderBindingIssue.invalidData;
  }

  if (error is GatewayApiException) {
    final statusCode = error.statusCode;
    if (statusCode == 401 || error.code == 'unauthorized') {
      return AgentProviderBindingIssue.unauthorized;
    }
    if (statusCode == 403 || error.code == 'forbidden') {
      return AgentProviderBindingIssue.forbidden;
    }
    if (statusCode == 404 || error.code == 'not_found') {
      return AgentProviderBindingIssue.incompatible;
    }
    if (statusCode != null && statusCode >= 500 && statusCode <= 599) {
      return AgentProviderBindingIssue.server;
    }
  }

  if (error is SocketException || error is TimeoutException) {
    return AgentProviderBindingIssue.network;
  }

  final message = error.toString().toLowerCase();
  if (message.contains('超时') ||
      message.contains('timeout') ||
      message.contains('socket') ||
      message.contains('connection') ||
      message.contains('network') ||
      message.contains('网络') ||
      message.contains('暂时不可用')) {
    return AgentProviderBindingIssue.network;
  }
  if (message.contains('无法识别') ||
      message.contains('unsupported provider') ||
      message.contains('provider id is required')) {
    return AgentProviderBindingIssue.invalidData;
  }
  return AgentProviderBindingIssue.unknown;
}
