import Flutter
import UIKit

final class SessionFileSaver: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
  private let channel: FlutterMethodChannel
  private var pendingResult: FlutterResult?

  init(binaryMessenger: FlutterBinaryMessenger) {
    channel = FlutterMethodChannel(name: "rcoding/session_file", binaryMessenger: binaryMessenger)
    super.init()
    channel.setMethodCallHandler { [weak self] call, result in
      guard let self = self, call.method == "saveFile" else {
        result(FlutterMethodNotImplemented)
        return
      }
      self.save(call, result: result)
    }
  }

  private func save(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard pendingResult == nil else {
      result(FlutterError(code: "save_busy", message: "请先完成当前文件保存。", details: nil))
      return
    }
    guard let arguments = call.arguments as? [String: Any], let filePath = arguments["path"] as? String else {
      result(FlutterError(code: "invalid_path", message: "下载文件不可用。", details: nil))
      return
    }
    let source = URL(fileURLWithPath: filePath).resolvingSymlinksInPath().standardizedFileURL
    let roots = [FileManager.default.temporaryDirectory] + FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)
    var isDirectory: ObjCBool = false
    guard roots.contains(where: { source.path.hasPrefix($0.resolvingSymlinksInPath().standardizedFileURL.path + "/") }),
          FileManager.default.fileExists(atPath: source.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
      result(FlutterError(code: "invalid_path", message: "下载文件不可用。", details: nil))
      return
    }
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard var presenter = scenes.flatMap({ $0.windows }).first(where: { $0.isKeyWindow })?.rootViewController else {
      result(FlutterError(code: "save_failed", message: "无法打开保存位置。", details: nil))
      return
    }
    while let presented = presenter.presentedViewController { presenter = presented }
    // 系统直接从文件 URL 导出，避免大文件经过 Data 或 Flutter 字节通道。
    let picker: UIDocumentPickerViewController
    if #available(iOS 14.0, *) {
      picker = UIDocumentPickerViewController(forExporting: [source], asCopy: true)
    } else {
      // iOS 13 使用兼容导出接口，同样交给系统从文件 URL 复制到目标位置。
      picker = UIDocumentPickerViewController(urls: [source], in: .exportToService)
    }
    picker.delegate = self
    pendingResult = result
    presenter.present(picker, animated: true)
    picker.presentationController?.delegate = self
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(!urls.isEmpty)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finish(false) }
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { finish(false) }

  private func finish(_ saved: Bool) {
    let result = pendingResult
    pendingResult = nil
    result?(saved)
  }
}
