import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_edge_settings_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  test('会话快速切换默认开启并可持久化关闭', () async {
    SharedPreferences.setMockInitialValues({});
    final service = SessionEdgeSettingsService();

    expect(await service.loadEnabled(), isTrue);
    await service.saveEnabled(false);

    expect(service.enabled, isFalse);
    expect(await service.loadEnabled(), isFalse);
  });
}
