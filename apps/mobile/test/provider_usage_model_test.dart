import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/provider_usage.dart';

void main() {
  test('Provider 有限额度解析单位、余额和到期时间', () {
    final usage = ProviderUsageModel.fromJson({
      'supported': true,
      'source': 'newapi',
      'scope': 'provider_key',
      'providerName': 'NewAPI Main',
      'unit': 'USD',
      'unitSymbol': r'$',
      'unlimited': false,
      'limit': 120.5,
      'used': 20.25,
      'remaining': 100.25,
      'expiresAt': 1800000000,
      'fetchedAt': '2026-08-12T08:00:00.000Z',
    });

    expect(usage.supported, isTrue);
    expect(usage.unit, ProviderUsageUnit.usd);
    expect(usage.limit, 120.5);
    expect(usage.remaining, 100.25);
    expect(usage.expiresAt, isNotNull);
  });

  test('Provider 不限额时丢弃上游占位总额和剩余值', () {
    final usage = ProviderUsageModel.fromJson({
      'supported': true,
      'unit': 'CNY',
      'unlimited': true,
      'limit': 100000000,
      'used': 19041.080288,
      'remaining': 99980958.92,
      'fetchedAt': '2026-08-12T08:00:00.000Z',
    });

    expect(usage.unlimited, isTrue);
    expect(usage.limit, isNull);
    expect(usage.remaining, isNull);
    expect(usage.used, 19041.080288);
  });

  test('Provider 异常字段安全降级', () {
    final usage = ProviderUsageModel.fromJson({
      'supported': false,
      'unit': 'UNKNOWN',
      'limit': '12',
      'expiresAt': -1,
      'fetchedAt': 'invalid',
    });

    expect(usage.supported, isFalse);
    expect(usage.unit, isNull);
    expect(usage.limit, isNull);
    expect(usage.expiresAt, isNull);
  });
}
