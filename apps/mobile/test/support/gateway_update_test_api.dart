import 'dart:async';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/diagnostics_info.dart';
import 'package:remote_vibecoding_mobile/models/gateway_update_status.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';

class UpdateTestApi extends GatewayApi {
  GatewayUpdateStatus value = updateStatus('idle');
  final calls = <String>[];
  final configs = <AuthConfig>[];
  Future<GatewayUpdateStatus> Function()? read;
  Future<GatewayUpdateStatus> Function()? download;
  Future<GatewayUpdateStatus> Function()? restart;
  bool hasUpdate = true;
  Object? infoError;

  @override
  Future<GatewayUpdateStatus> fetchGatewayUpdateStatus(
    AuthConfig config,
  ) async {
    calls.add('get');
    configs.add(config);
    return read == null ? value : await read!();
  }

  @override
  Future<GatewayUpdateStatus> downloadGatewayUpdate(AuthConfig config) async {
    calls.add('download');
    configs.add(config);
    return download == null
        ? (value = updateStatus('installing'))
        : await download!();
  }

  @override
  Future<GatewayUpdateStatus> restartGatewayUpdate(AuthConfig config) async {
    calls.add('restart');
    configs.add(config);
    return restart == null
        ? (value = updateStatus('restarting'))
        : await restart!();
  }

  @override
  Future<GatewayUpdateInfoModel> fetchGatewayUpdateInfo(
    AuthConfig config,
  ) async {
    calls.add('diagnostics');
    configs.add(config);
    if (infoError != null) throw infoError!;
    return GatewayUpdateInfoModel.fromJson({
      'latestVersion': '1.5.2',
      'hasUpdate': hasUpdate,
    });
  }
}

GatewayUpdateStatus updateStatus(
  String phase, {
  String currentVersion = '1.5.1',
  String stage = '',
  bool supported = true,
  String errorCode = '',
}) => GatewayUpdateStatus(
  phase: phase,
  currentVersion: currentVersion,
  stage: stage,
  targetVersion: phase == 'idle' ? '' : '1.5.2',
  installedVersion:
      const ['ready', 'restarting'].contains(phase) ||
          errorCode == 'restart_failed'
      ? '1.5.2'
      : '',
  supported: supported,
  errorCode: errorCode,
);

const updateConfig = AuthConfig(
  baseUrl: 'https://selected.example.test',
  username: 'user',
  token: 'selected-token',
);
