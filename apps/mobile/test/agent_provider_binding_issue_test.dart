import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_binding_issue.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api_exception.dart';

void main() {
  test('按 HTTP 状态区分登录、接口和服务端问题', () {
    expect(
      classifyAgentProviderBindingIssue(
        const GatewayApiException(message: 'unauthorized', statusCode: 401),
      ),
      AgentProviderBindingIssue.unauthorized,
    );
    expect(
      classifyAgentProviderBindingIssue(
        const GatewayApiException(message: 'not found', statusCode: 404),
      ),
      AgentProviderBindingIssue.incompatible,
    );
    expect(
      classifyAgentProviderBindingIssue(
        const GatewayApiException(message: 'server error', statusCode: 503),
      ),
      AgentProviderBindingIssue.server,
    );
  });

  test('区分连接失败和 Provider 数据格式错误', () {
    expect(
      classifyAgentProviderBindingIssue(const SocketException('refused')),
      AgentProviderBindingIssue.network,
    );
    expect(
      classifyAgentProviderBindingIssue(
        const GatewayProviderCatalogException(message: 'invalid provider data'),
      ),
      AgentProviderBindingIssue.invalidData,
    );
  });
}
