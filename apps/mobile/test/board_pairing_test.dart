import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/board_pairing.dart';
import 'package:remote_vibecoding_mobile/models/board_preferences.dart';

void main() {
  test('BoardPairingPayload parses custom scheme QR value', () {
    final payload = BoardPairingPayload.parse(
      'rcodex-board://pair?boardId=board-1&boardUrl=http%3A%2F%2F192.168.1.50%3A9876&name=Desk',
    );

    expect(payload.boardId, 'board-1');
    expect(payload.boardUrl, 'http://192.168.1.50:9876');
    expect(payload.name, 'Desk');
  });

  test('BoardPairingPayload parses json QR value', () {
    final payload = BoardPairingPayload.parse(
      '{"boardId":"board-2","boardUrl":"http://board.local:9876/","name":"小看板"}',
    );

    expect(payload.boardId, 'board-2');
    expect(payload.boardUrl, 'http://board.local:9876');
    expect(payload.name, '小看板');
  });

  test('BoardPairingPayload parses pairing info response', () {
    final payload = BoardPairingPayload.fromPairingInfo({
      'boardId': 'board-3',
      'boardUrl': 'http://192.168.1.42:9876',
      'pairingUri':
          'rcodex-board://pair?boardId=board-3&boardUrl=http%3A%2F%2F192.168.1.42%3A9876&name=rCoding%20Board',
      'paired': false,
    });

    expect(payload.boardId, 'board-3');
    expect(payload.boardUrl, 'http://192.168.1.42:9876');
    expect(payload.name, 'rCoding Board');
  });

  test('BoardPreferencesModel parses weather preference', () {
    final preferences = BoardPreferencesModel.fromJson({
      'weather': {
        'configured': true,
        'city': '杭州',
        'displayName': '杭州市 · 浙江省 · 中国',
        'latitude': 30.25,
        'longitude': 120.16,
        'timezone': 'Asia/Shanghai',
      },
    });

    expect(preferences.weather.configured, isTrue);
    expect(preferences.weather.city, '杭州');
    expect(preferences.weather.timezone, 'Asia/Shanghai');
    expect(preferences.weather.latitude, 30.25);
  });
}
