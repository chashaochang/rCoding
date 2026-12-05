import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';

/// 统一封装包版本读取逻辑，给 Android 和后续 HarmonyOS 共用。
///
/// HarmonyOS 迁移早期最容易遇到的问题不是业务代码，而是某些平台插件
/// 尚未正确注册。这里做一层兜底，避免诊断页因为版本读取失败直接中断。
class AppPackageInfoService {
  const AppPackageInfoService();

  Future<String> readCurrentVersion({
    String fallbackVersion = '0.0.0',
  }) async {
    try {
      final packageInfo = await PackageInfo.fromPlatform();
      final version = packageInfo.version.trim();
      if (version.isNotEmpty) {
        return version;
      }
    } on MissingPluginException {
      // 鸿蒙接入初期如果平台实现还没注册完成，先回退到编译期常量，
      // 保证“版本与升级”页面仍然能继续显示。
    } catch (_) {
      // 这里故意不把平台异常继续上抛，避免一个辅助信息拖垮整个页面。
    }

    const buildTimeVersion = String.fromEnvironment(
      'RCODING_APP_VERSION',
      defaultValue: String.fromEnvironment('RCODEX_APP_VERSION'),
    );
    return buildTimeVersion.isNotEmpty ? buildTimeVersion : fallbackVersion;
  }
}
