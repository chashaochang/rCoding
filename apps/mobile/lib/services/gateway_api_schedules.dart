part of 'gateway_api.dart';

extension SchedulesGatewayApi on GatewayApi {
  Future<Map<String, dynamic>> scheduleRequest(
    AuthConfig config,
    String path, {
    String method = 'GET',
    Map<String, String>? query,
    Map<String, dynamic>? body,
  }) async {
    final response = await _withResolvedConfig(config, (effective) {
      final uri = GatewayEndpoint.buildHttpUri(
        effective,
        path,
      ).replace(queryParameters: query);
      final headers = _headers(effective);
      return switch (method) {
        'POST' => _gatewayHttpClient.post(
          uri,
          headers: headers,
          body: jsonEncode(body),
        ),
        'PUT' => _gatewayHttpClient.put(
          uri,
          headers: headers,
          body: jsonEncode(body),
        ),
        'DELETE' => _gatewayHttpClient.delete(
          uri,
          headers: headers,
          body: jsonEncode(body),
        ),
        _ => _gatewayHttpClient.get(uri, headers: headers),
      };
    }, retryPrimaryOnFailure: method == 'GET');
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final error = _tryDecodeJsonObject(response.body)?['error']?.toString();
      final message = switch (error) {
        'schedule_version_conflict' => AppText.current(
          '任务已被修改。请返回任务详情刷新，再核对后保存。',
        ),
        'schedule_not_found' => AppText.current('任务已被删除或不在当前空间。'),
        'schedule_run_not_found' => AppText.current('这条执行记录已被清理或不在当前空间。'),
        'schedule_timezone_invalid' => AppText.current(
          '时区无效，请填写 IANA 时区，例如 Asia/Shanghai。',
        ),
        'schedule_cron_expression_invalid' => AppText.current(
          'Cron 规则无效，请检查后重试。',
        ),
        'schedule_once_must_be_future' => AppText.current('执行时间必须晚于当前时间。'),
        'schedule_once_time_invalid' => AppText.current('执行时间无效，请重新选择。'),
        'schedule_interval_too_short' => AppText.current('执行间隔不能少于 5 分钟。'),
        'schedule_interval_too_long' => AppText.current('执行间隔不能超过一年。'),
        'schedule_interval_invalid' => AppText.current('执行间隔无效，请重新填写。'),
        'schedule_expiry_invalid' => AppText.current(
          '截止时间无效，请填写含时区的时间，例如 2027-01-01T09:00:00+08:00。',
        ),
        'schedule_expiry_must_be_future' => AppText.current('截止时间必须晚于当前时间。'),
        'schedule_target_session_not_resumable' => AppText.current(
          '目标会话无法继续，请重新选择可继续的会话。',
        ),
        'schedule_target_session_required' => AppText.current('请选择会话巡检的目标会话。'),
        'schedule_workspace_required' => AppText.current('请填写 Gateway 上的工作目录。'),
        'schedule_heartbeat_provider_fixed' => AppText.current(
          '会话巡检需要沿用目标会话的 Provider，请重新选择目标会话。',
        ),
        'schedule_cron_has_no_future_run' => AppText.current(
          '此规则没有未来的执行时间，请调整规则。',
        ),
        _ => null,
      };
      if (message != null) {
        throw GatewayApiException(
          message: message,
          code: error,
          statusCode: response.statusCode,
        );
      }
      if (response.statusCode == 404 && error == 'not_found') {
        throw GatewayApiException(
          message: AppText.current('当前 Gateway 不支持定时任务管理，请先升级 Gateway。'),
          statusCode: 404,
        );
      }
      throw _responseException(response, AppText.current('定时任务请求失败，请重试。'));
    }
    final data = _tryDecodeJsonObject(response.body);
    if (data == null) {
      throw GatewayApiException(message: AppText.current('网关返回的任务数据无法读取，请重试。'));
    }
    return data;
  }
}
