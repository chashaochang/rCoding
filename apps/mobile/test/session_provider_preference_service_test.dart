import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/services/session_provider_preference_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('会话 Provider 偏好按 namespace 和 Gateway 地址隔离', () async {
    SharedPreferences.setMockInitialValues({});
    final service = SessionProviderPreferenceService(
      storageService: LocalStorageService(),
    );
    const first = AuthConfig(
      baseUrl: 'https://first.example.com/',
      username: 'tester',
      token: 'token',
    );
    const second = AuthConfig(
      baseUrl: 'https://second.example.com',
      username: 'tester',
      token: 'token',
    );

    await service.save('space-a', first, 'provider-a');

    expect(await service.load('space-a', first), 'provider-a');
    expect(await service.load('space-b', first), isNull);
    expect(await service.load('space-a', second), isNull);

    await service.save('space-a', first, null);
    expect(await service.load('space-a', first), isNull);
  });
}
