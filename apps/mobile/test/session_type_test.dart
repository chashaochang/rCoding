import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_type.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('会话类型兼容旧值并拒绝非法偏好', () {
    expect(normalizeSessionType(null), SessionType.development);
    expect(normalizeSessionType('development'), SessionType.development);
    expect(normalizeSessionType('assistant'), SessionType.assistant);
    expect(normalizeSessionType('invalid'), SessionType.development);
  });

  test('本地偏好首次使用研发会话并保存合法选择', () async {
    SharedPreferences.setMockInitialValues({});
    final storage = LocalStorageService();

    expect(await storage.loadLastSessionType(), SessionType.development);

    await storage.saveLastSessionType(SessionType.assistant);
    expect(await storage.loadLastSessionType(), SessionType.assistant);
  });

  test('损坏的会话类型偏好回退研发会话', () async {
    SharedPreferences.setMockInitialValues({
      'session_create_type_v1': 'unexpected',
    });

    expect(
      await LocalStorageService().loadLastSessionType(),
      SessionType.development,
    );
  });
}
