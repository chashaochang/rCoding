import Flutter
import UIKit

class SceneDelegate: FlutterSceneDelegate {
  // 高刷由 Info.plist 的 CADisableMinimumFrameDurationOnPhone 交给 Flutter 引擎的
  // CADisplayLink 路径处理；这里保持 SceneDelegate 简洁，避免使用不稳定的 UIKit 运行时 API。
}
