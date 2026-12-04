import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/services/board_discovery_service.dart';

void main() {
  test(
    'discover probes private gateway subnet and parses board response',
    () async {
      final requestedHosts = <String>[];
      final service = BoardDiscoveryService(
        clientFactory: () => MockClient((request) async {
          requestedHosts.add(request.url.host);
          if (request.url.host == '192.168.1.42' &&
              request.url.path == '/pairing-info') {
            return http.Response(
              '{"boardId":"esp32p4-1","boardUrl":"http://192.168.1.42:9876","pairingUri":"rcodex-board://pair?boardId=esp32p4-1&boardUrl=http%3A%2F%2F192.168.1.42%3A9876&name=rCoding%20Board","paired":false}',
              200,
            );
          }
          return http.Response('', 404);
        }),
        maxConcurrency: 16,
      );

      final results = await service.discover(
        const AuthConfig(
          baseUrl: 'https://code.rcodex.org',
          lanBaseUrl: 'http://192.168.1.10:8787',
          username: 'developer',
          token: 'token',
        ),
      );

      expect(results, hasLength(1));
      expect(results.single.payload.boardId, 'esp32p4-1');
      expect(results.single.payload.boardUrl, 'http://192.168.1.42:9876');
      expect(results.single.payload.name, 'rCoding Board');
      expect(requestedHosts, contains('192.168.1.42'));
      expect(requestedHosts, isNot(contains('code.rcodex.org')));
    },
  );
}
