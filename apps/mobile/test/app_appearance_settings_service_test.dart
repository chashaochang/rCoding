import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/app_appearance_settings_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('新用户默认主题跟随系统', () async {
    SharedPreferences.setMockInitialValues({});

    final preset = await AppAppearanceSettingsService.instance
        .loadThemePreset();

    expect(preset, AppThemePreset.system);
  });

  test('已保存的浅色和深色主题保持原选择', () async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
    });
    final service = AppAppearanceSettingsService.instance;

    expect(await service.loadThemePreset(), AppThemePreset.professionalLight);

    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'developerDark',
    });
    expect(await service.loadThemePreset(), AppThemePreset.developerDark);
  });

  test('旧深色主题值会迁移到开发者深色', () async {
    SharedPreferences.setMockInitialValues({'app_theme_style': 'midnight'});

    final preset = await AppAppearanceSettingsService.instance
        .loadThemePreset();

    expect(preset, AppThemePreset.developerDark);
  });

  test('保存主题后会持久化并通知监听者', () async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
    });
    final service = AppAppearanceSettingsService.instance;
    await service.initialize();
    var notifyCount = 0;
    void listener() {
      notifyCount += 1;
    }

    service.addListener(listener);
    addTearDown(() => service.removeListener(listener));

    await service.saveThemePreset(AppThemePreset.system);

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_theme_preset'), 'system');
    expect(service.themePreset, AppThemePreset.system);
    expect(notifyCount, 1);
  });

  test('默认字体档位是标准', () async {
    SharedPreferences.setMockInitialValues({});

    final preset = await AppAppearanceSettingsService.instance
        .loadTextScalePreset();

    expect(preset, AppTextScalePreset.standard);
  });

  test('未知字体档位会回退到标准', () async {
    SharedPreferences.setMockInitialValues({
      'app_text_scale_preset': 'unexpected',
    });

    final preset = await AppAppearanceSettingsService.instance
        .loadTextScalePreset();

    expect(preset, AppTextScalePreset.standard);
  });

  test('保存字体档位后会持久化并通知监听者', () async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
    });
    final service = AppAppearanceSettingsService.instance;
    await service.initialize();
    var notifyCount = 0;
    void listener() {
      notifyCount += 1;
    }

    service.addListener(listener);
    addTearDown(() => service.removeListener(listener));

    await service.saveTextScalePreset(AppTextScalePreset.large);

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_text_scale_preset'), 'large');
    expect(service.textScalePreset, AppTextScalePreset.large);
    expect(notifyCount, 1);
  });

  test('重复保存相同档位不会重复通知', () async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
      'app_text_scale_preset': 'small',
    });
    final service = AppAppearanceSettingsService.instance;
    await service.initialize();
    var notifyCount = 0;
    void listener() {
      notifyCount += 1;
    }

    service.addListener(listener);
    addTearDown(() => service.removeListener(listener));

    await service.saveTextScalePreset(AppTextScalePreset.small);

    expect(notifyCount, 0);
  });
}
