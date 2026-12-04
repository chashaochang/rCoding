import Flutter
import AudioToolbox
import UIKit
import UserNotifications

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private let soundChannelName = "rcoding/sound_cue"
  private let notificationCenter = UNUserNotificationCenter.current()
  private var soundChannel: FlutterMethodChannel?
  private var imageGallerySaver: ImageGallerySaver?
  private var sessionFileSaver: SessionFileSaver?

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    notificationCenter.delegate = self
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let messenger = engineBridge.applicationRegistrar.messenger()
    registerSoundCueChannel(binaryMessenger: messenger)
    imageGallerySaver = ImageGallerySaver(binaryMessenger: messenger)
    sessionFileSaver = SessionFileSaver(binaryMessenger: messenger)
  }

  private func registerSoundCueChannel(binaryMessenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(
      name: soundChannelName,
      binaryMessenger: binaryMessenger
    )
    soundChannel = channel

    // iOS 与 Android 复用同一个 MethodChannel，Dart 侧不用关心平台差异。
    channel.setMethodCallHandler { [weak self] call, result in
      guard let self = self else {
        result(FlutterError(code: "ios_channel_released", message: "iOS sound channel released", details: nil))
        return
      }

      switch call.method {
      case "playCue":
        let cueType = self.stringArgument(call, key: "type") ?? "approvalRequested"
        self.playCue(cueType: cueType)
        result(true)
      case "showCueNotification":
        let cueType = self.stringArgument(call, key: "type") ?? "approvalRequested"
        let title = self.stringArgument(call, key: "title") ?? self.defaultNotificationTitle(cueType: cueType)
        let body = self.stringArgument(call, key: "body") ?? self.defaultNotificationBody(cueType: cueType)
        let notificationKey = self.stringArgument(call, key: "notificationKey")
        self.showCueNotification(cueType: cueType, title: title, body: body, notificationKey: notificationKey, result: result)
      case "cancelCueNotification":
        let cueType = self.stringArgument(call, key: "type") ?? "approvalRequested"
        let notificationKey = self.stringArgument(call, key: "notificationKey")
        self.cancelCueNotification(cueType: cueType, notificationKey: notificationKey)
        result(true)
      case "ensureNotificationPermission":
        self.ensureNotificationPermission(result: result)
      case "getNotificationPermissionStatus":
        self.getNotificationPermissionStatus(result: result)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }

  private func ensureNotificationPermission(result: @escaping FlutterResult) {
    notificationCenter.getNotificationSettings { [weak self] settings in
      guard let self = self else {
        result(["required": true, "granted": false])
        return
      }

      if settings.authorizationStatus == .notDetermined {
        self.notificationCenter.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in
          self.getNotificationPermissionStatus(result: result)
        }
        return
      }

      result(self.notificationPermissionStatus(settings: settings))
    }
  }

  private func getNotificationPermissionStatus(result: @escaping FlutterResult) {
    notificationCenter.getNotificationSettings { [weak self] settings in
      guard let self = self else {
        result(["required": true, "granted": false])
        return
      }
      result(self.notificationPermissionStatus(settings: settings))
    }
  }

  private func showCueNotification(
    cueType: String,
    title: String,
    body: String,
    notificationKey: String?,
    result: @escaping FlutterResult
  ) {
    notificationCenter.getNotificationSettings { [weak self] settings in
      guard let self = self else {
        result(false)
        return
      }

      if settings.authorizationStatus == .notDetermined {
        self.notificationCenter.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
          if granted {
            self.postCueNotification(cueType: cueType, title: title, body: body, notificationKey: notificationKey, result: result)
          } else {
            self.playCue(cueType: cueType)
            result(false)
          }
        }
        return
      }

      if self.isNotificationSoundAuthorized(settings: settings) {
        self.postCueNotification(cueType: cueType, title: title, body: body, notificationKey: notificationKey, result: result)
        return
      }

      // 用户未授权通知时，前台仍给一次系统短音兜底，避免关键状态完全无声。
      self.playCue(cueType: cueType)
      result(false)
    }
  }

  private func postCueNotification(
    cueType: String,
    title: String,
    body: String,
    notificationKey: String?,
    result: @escaping FlutterResult
  ) {
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = .default
    content.badge = NSNumber(value: 1)
    content.userInfo = ["cueType": cueType]

    let request = UNNotificationRequest(
      identifier: cueNotificationIdentifier(cueType: cueType, notificationKey: notificationKey),
      content: content,
      trigger: nil
    )
    notificationCenter.add(request) { error in
      if error == nil {
        result(true)
      } else {
        self.playCue(cueType: cueType)
        result(false)
      }
    }
  }

  private func cancelCueNotification(cueType: String, notificationKey: String?) {
    let identifier = cueNotificationIdentifier(cueType: cueType, notificationKey: notificationKey)
    let legacyIdentifier = "rcodex.status.\(cueType)"
    let identifiers = identifier == legacyIdentifier
      ? [identifier]
      : [identifier, legacyIdentifier]
    notificationCenter.removePendingNotificationRequests(withIdentifiers: identifiers)
    notificationCenter.removeDeliveredNotifications(withIdentifiers: identifiers)
  }

  private func cueNotificationIdentifier(cueType: String, notificationKey: String?) -> String {
    guard let key = notificationKey, !key.isEmpty else {
      return "rcodex.status.\(cueType)"
    }
    let encoded = Data(key.utf8).base64EncodedString()
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "=", with: "")
    return "rcodex.status.\(cueType).\(encoded)"
  }

  private func playCue(cueType: String) {
    // 使用系统短提示音作为前台试听和无通知权限时的兜底；正式事件优先由本地通知播放系统通知音。
    let soundIds: [SystemSoundID]
    switch cueType {
    case "sessionCompleted":
      soundIds = [1007]
    case "sessionFailed":
      soundIds = [1006, 1006]
    default:
      soundIds = [1007, 1007]
    }

    for (index, soundId) in soundIds.enumerated() {
      DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(index * 140)) {
        AudioServicesPlaySystemSound(soundId)
      }
    }
    playHaptic(cueType: cueType)
  }

  private func playHaptic(cueType: String) {
    DispatchQueue.main.async {
      // iOS 不需要单独申请震动权限，是否真正震动由系统静音/触感设置和设备能力决定。
      switch cueType {
      case "sessionCompleted":
        let generator = UINotificationFeedbackGenerator()
        generator.prepare()
        generator.notificationOccurred(.success)
      case "sessionFailed":
        let generator = UINotificationFeedbackGenerator()
        generator.prepare()
        generator.notificationOccurred(.error)
      default:
        let generator = UINotificationFeedbackGenerator()
        generator.prepare()
        generator.notificationOccurred(.warning)
      }
      AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
    }
  }

  private func notificationPermissionStatus(settings: UNNotificationSettings) -> [String: Bool] {
    [
      "required": true,
      "granted": isNotificationSoundAuthorized(settings: settings),
    ]
  }

  private func isNotificationSoundAuthorized(settings: UNNotificationSettings) -> Bool {
    if settings.authorizationStatus == .authorized {
      return settings.soundSetting == .enabled
    }

    if #available(iOS 14.0, *), settings.authorizationStatus == .ephemeral {
      return settings.soundSetting == .enabled
    }

    return false
  }

  private func stringArgument(_ call: FlutterMethodCall, key: String) -> String? {
    guard let arguments = call.arguments as? [String: Any] else {
      return nil
    }
    return arguments[key] as? String
  }

  private func defaultNotificationTitle(cueType: String) -> String {
    switch cueType {
    case "sessionCompleted":
      return "rCoding 已完成"
    case "sessionFailed":
      return "rCoding 执行失败"
    default:
      return "rCoding 需要授权"
    }
  }

  private func defaultNotificationBody(cueType: String) -> String {
    switch cueType {
    case "sessionCompleted":
      return "当前会话已经处理完成"
    case "sessionFailed":
      return "当前会话执行失败，请打开 App 查看"
    default:
      return "有新的授权请求等待处理"
    }
  }

  override func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    // 前台收到 rCoding 本地通知时也播放系统通知音，避免 iOS 默认静默展示。
    if notification.request.identifier.hasPrefix("rcodex.status.") {
      let cueType = notification.request.content.userInfo["cueType"] as? String ?? "approvalRequested"
      playHaptic(cueType: cueType)
      if #available(iOS 14.0, *) {
        completionHandler([.banner, .list, .sound])
      } else {
        completionHandler([.alert, .sound])
      }
      return
    }

    super.userNotificationCenter(
      center,
      willPresent: notification,
      withCompletionHandler: completionHandler
    )
  }
}
