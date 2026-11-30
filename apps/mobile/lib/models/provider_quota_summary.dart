import 'provider_usage.dart';

class ProviderQuotaRateLimitWindow {
  const ProviderQuotaRateLimitWindow({
    required this.id,
    required this.period,
    required this.usedPercent,
    this.name,
    this.windowDurationMins,
    this.resetsAt,
  });

  final String id;
  final String? name;
  final String period;
  final double usedPercent;
  final int? windowDurationMins;
  final DateTime? resetsAt;

  factory ProviderQuotaRateLimitWindow.fromJson(Map<String, dynamic> json) {
    return ProviderQuotaRateLimitWindow(
      id: json['id']?.toString() ?? '',
      name: _optionalString(json['name']),
      period: json['period']?.toString() ?? 'primary',
      usedPercent: _clampPercent(json['usedPercent']),
      windowDurationMins: _positiveInt(json['windowDurationMins']),
      resetsAt: _parseResetDateTime(json['resetsAt']),
    );
  }
}

class ProviderQuotaBalanceSnapshot {
  const ProviderQuotaBalanceSnapshot({
    this.unit,
    this.unitSymbol,
    this.unlimited = false,
    this.limit,
    this.used,
    this.remaining,
  });

  final ProviderUsageUnit? unit;
  final String? unitSymbol;
  final bool unlimited;
  final double? limit;
  final double? used;
  final double? remaining;

  factory ProviderQuotaBalanceSnapshot.fromJson(Map<String, dynamic> json) {
    final unlimited = json['unlimited'] == true;
    return ProviderQuotaBalanceSnapshot(
      unit: _parseUsageUnit(json['unit']),
      unitSymbol: _optionalString(json['unitSymbol']),
      unlimited: unlimited,
      limit: unlimited ? null : _finiteDouble(json['limit']),
      used: _finiteDouble(json['used']),
      remaining: unlimited ? null : _finiteDouble(json['remaining']),
    );
  }
}

class ProviderQuotaAntigravityBucket {
  const ProviderQuotaAntigravityBucket({
    required this.id,
    required this.name,
    required this.window,
    required this.remainingPercent,
    required this.usedPercent,
    this.resetTime,
    this.description,
  });

  final String id;
  final String name;
  final String window;
  final double remainingPercent;
  final double usedPercent;
  final DateTime? resetTime;
  final String? description;

  factory ProviderQuotaAntigravityBucket.fromJson(Map<String, dynamic> json) {
    final remaining = _clampPercent(json['remainingPercent']);
    final hasUsed = json['usedPercent'] is num;
    final used = hasUsed
        ? _clampPercent(json['usedPercent'])
        : (100 - remaining).clamp(0, 100).toDouble();
    return ProviderQuotaAntigravityBucket(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? '',
      window: json['window']?.toString() ?? '',
      remainingPercent: remaining,
      usedPercent: used,
      resetTime: _parseResetDateTime(json['resetTime']),
      description: _optionalString(json['description']),
    );
  }
}

class ProviderQuotaAntigravityGroup {
  const ProviderQuotaAntigravityGroup({
    required this.name,
    this.description,
    this.buckets = const [],
  });

  final String name;
  final String? description;
  final List<ProviderQuotaAntigravityBucket> buckets;

  factory ProviderQuotaAntigravityGroup.fromJson(Map<String, dynamic> json) {
    final rawBuckets = json['buckets'] as List? ?? const [];
    return ProviderQuotaAntigravityGroup(
      name: json['name']?.toString() ?? '',
      description: _optionalString(json['description']),
      buckets: rawBuckets
          .whereType<Map>()
          .map(
            (item) => ProviderQuotaAntigravityBucket.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
    );
  }
}

class ProviderQuotaAntigravitySnapshot {
  const ProviderQuotaAntigravitySnapshot({
    required this.installed,
    this.version,
    this.tierName,
    this.accountLabel,
    this.groups = const [],
    this.note,
  });

  final bool installed;
  final String? version;
  final String? tierName;
  final String? accountLabel;
  final List<ProviderQuotaAntigravityGroup> groups;
  final String? note;

  factory ProviderQuotaAntigravitySnapshot.fromJson(Map<String, dynamic> json) {
    final rawGroups = json['groups'] as List? ?? const [];
    return ProviderQuotaAntigravitySnapshot(
      installed: json['installed'] == true,
      version: _optionalString(json['version']),
      tierName: _optionalString(json['tierName']),
      accountLabel: _optionalString(json['accountLabel']),
      groups: rawGroups
          .whereType<Map>()
          .map(
            (item) => ProviderQuotaAntigravityGroup.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      note: _optionalString(json['note']),
    );
  }
}

class ProviderQuotaSummaryItem {
  const ProviderQuotaSummaryItem({
    required this.providerId,
    required this.providerName,
    required this.providerType,
    required this.kind,
    this.email,
    this.planType,
    this.windows = const [],
    this.balance,
    this.antigravity,
    this.error,
  });

  final String providerId;
  final String providerName;
  final String providerType;
  final String kind;
  final String? email;
  final String? planType;
  final List<ProviderQuotaRateLimitWindow> windows;
  final ProviderQuotaBalanceSnapshot? balance;
  final ProviderQuotaAntigravitySnapshot? antigravity;
  final String? error;

  factory ProviderQuotaSummaryItem.fromJson(Map<String, dynamic> json) {
    final kind = json['kind']?.toString() ?? 'unsupported';
    final snapshot = json['snapshot'] is Map
        ? (json['snapshot'] as Map).cast<String, dynamic>()
        : const <String, dynamic>{};
    final rawWindows = snapshot['windows'] as List? ?? const [];
    final antigravityJson = json['antigravity'] is Map
        ? (json['antigravity'] as Map).cast<String, dynamic>()
        : null;
    return ProviderQuotaSummaryItem(
      providerId: json['providerId']?.toString() ?? '',
      providerName: json['providerName']?.toString() ?? '',
      providerType: json['providerType']?.toString() ?? '',
      kind: kind,
      email: _optionalString(snapshot['email']),
      planType: _optionalString(snapshot['planType']),
      windows: kind == 'rate-limits'
          ? rawWindows
                .whereType<Map>()
                .map(
                  (item) => ProviderQuotaRateLimitWindow.fromJson(
                    item.cast<String, dynamic>(),
                  ),
                )
                .toList(growable: false)
          : const [],
      balance: kind == 'balance' && snapshot.isNotEmpty
          ? ProviderQuotaBalanceSnapshot.fromJson(snapshot)
          : null,
      antigravity: antigravityJson != null
          ? ProviderQuotaAntigravitySnapshot.fromJson(antigravityJson)
          : null,
      error: _optionalString(json['error']),
    );
  }
}

class ProviderQuotaSummaryModel {
  const ProviderQuotaSummaryModel({
    required this.items,
    required this.fetchedAt,
  });

  final List<ProviderQuotaSummaryItem> items;
  final String fetchedAt;

  factory ProviderQuotaSummaryModel.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'] as List? ?? const [];
    return ProviderQuotaSummaryModel(
      items: rawItems
          .whereType<Map>()
          .map(
            (item) => ProviderQuotaSummaryItem.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      fetchedAt: json['fetchedAt']?.toString() ?? '',
    );
  }
}

ProviderUsageUnit? _parseUsageUnit(Object? value) {
  return switch (value?.toString().trim().toUpperCase()) {
    'USD' => ProviderUsageUnit.usd,
    'CNY' => ProviderUsageUnit.cny,
    'TOKENS' => ProviderUsageUnit.tokens,
    'CUSTOM' => ProviderUsageUnit.custom,
    _ => null,
  };
}

double _clampPercent(Object? value) {
  if (value is! num || !value.isFinite) return 0;
  return value.toDouble().clamp(0, 100);
}

double? _finiteDouble(Object? value) {
  if (value is! num || !value.isFinite) return null;
  return value.toDouble();
}

int? _positiveInt(Object? value) {
  if (value is! num || !value.isFinite) return null;
  final rounded = value.round();
  return rounded > 0 ? rounded : null;
}

DateTime? _parseResetDateTime(Object? value) {
  if (value is String) {
    final trimmed = value.trim();
    if (trimmed.isEmpty) return null;
    final parsed = DateTime.tryParse(trimmed);
    if (parsed == null || parsed.millisecondsSinceEpoch <= 86400000) {
      return null;
    }
    return parsed.toLocal();
  }
  if (value is num && value.isFinite) {
    final raw = value.toDouble();
    final ms = raw > 1e12 ? raw.round() : (raw * 1000).round();
    if (ms <= 86400000) return null;
    return DateTime.fromMillisecondsSinceEpoch(ms, isUtc: true).toLocal();
  }
  return null;
}

String? _optionalString(Object? value) {
  final text = value?.toString().trim() ?? '';
  return text.isEmpty ? null : text;
}
