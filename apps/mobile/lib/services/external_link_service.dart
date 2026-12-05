import 'package:url_launcher/url_launcher.dart';

/// 统一封装外链打开策略，减少页面直接依赖平台细节。
///
/// Android 侧继续优先走系统外部应用；HarmonyOS 如果该模式暂时不支持，
/// 就自动退回平台默认模式，避免“更新说明打不开”这种体验断点。
class ExternalLinkService {
  const ExternalLinkService();

  Future<bool> openUrl(String rawUrl) async {
    final uri = Uri.tryParse(rawUrl.trim());
    if (uri == null) {
      return false;
    }

    return openUri(uri);
  }

  Future<bool> openUri(Uri uri) async {
    try {
      final openedExternally = await launchUrl(
        uri,
        mode: LaunchMode.externalApplication,
      );
      if (openedExternally) {
        return true;
      }

      return launchUrl(uri);
    } catch (_) {
      return false;
    }
  }
}
