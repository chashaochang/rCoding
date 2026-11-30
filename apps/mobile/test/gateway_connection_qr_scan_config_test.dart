import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_zxing/flutter_zxing.dart' as zxing;
import 'package:remote_vibecoding_mobile/screens/gateway_connection_qr_scan_screen.dart';

void main() {
  test('Gateway 登录扫码使用高分辨率和更宽识别区域', () {
    expect(gatewayQrScanResolution, zxing.ResolutionPreset.high);
    expect(gatewayQrScanCropPercent, 0.82);
    expect(gatewayQrScanGuideSize, 260);
    expect(gatewayQrScanShowNativeOverlay, isFalse);
  });
}
