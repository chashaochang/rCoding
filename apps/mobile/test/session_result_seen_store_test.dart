import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/services/session_result_seen_store.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  test('首次加载把已有结果作为已读，后续新结果才标记未读', () async {
    SharedPreferences.setMockInitialValues({});
    final store = SessionResultSeenStore();

    await store.initializeNamespace('space-a', const {'s1': 'completed:1'});

    expect(await store.isUnread('space-a', 's1', 'completed:1'), isFalse);
    expect(await store.isUnread('space-a', 's1', 'completed:2'), isTrue);
    await store.markSeen('space-a', 's1', 'completed:2');
    expect(await store.isUnread('space-a', 's1', 'completed:2'), isFalse);
  });

  test('已读结果按空间隔离并限制为二十四项', () async {
    SharedPreferences.setMockInitialValues({});
    final store = SessionResultSeenStore();
    await store.initializeNamespace('space-a', const {});
    await store.initializeNamespace('space-b', const {});

    for (var index = 0; index < 30; index += 1) {
      await store.markSeen('space-a', 'session-$index', 'completed:$index');
    }
    await store.markSeen('space-b', 'session-29', 'failed:29');

    expect(
      await store.isUnread('space-a', 'session-29', 'completed:29'),
      isFalse,
    );
    expect(
      await store.isUnread('space-b', 'session-29', 'completed:29'),
      isTrue,
    );

    final preferences = await SharedPreferences.getInstance();
    final encoded = preferences.getString('session_result_seen_v1:space-a');
    final decoded = jsonDecode(encoded!) as Map<String, dynamic>;
    expect(decoded, hasLength(24));
    expect(decoded.containsKey('session-0'), isFalse);
    expect(decoded.containsKey('session-29'), isTrue);
  });
}
