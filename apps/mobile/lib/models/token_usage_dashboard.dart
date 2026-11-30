enum TokenUsagePeriod {
  today('today'),
  sevenDays('7d'),
  all('all');

  const TokenUsagePeriod(this.apiValue);
  final String apiValue;
}

class TokenUsageBreakdownModel {
  const TokenUsageBreakdownModel({
    required this.totalTokens,
    required this.inputTokens,
    required this.cachedInputTokens,
    required this.outputTokens,
    required this.reasoningOutputTokens,
  });

  final int totalTokens;
  final int inputTokens;
  final int cachedInputTokens;
  final int outputTokens;
  final int reasoningOutputTokens;

  factory TokenUsageBreakdownModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageBreakdownModel(
      totalTokens: _readInt(json['totalTokens']),
      inputTokens: _readInt(json['inputTokens']),
      cachedInputTokens: _readInt(json['cachedInputTokens']),
      outputTokens: _readInt(json['outputTokens']),
      reasoningOutputTokens: _readInt(json['reasoningOutputTokens']),
    );
  }
}

class TokenUsageTrendPointModel {
  const TokenUsageTrendPointModel({
    required this.key,
    required this.label,
    required this.tokens,
    this.inputTokens = 0,
    this.cachedInputTokens = 0,
    this.outputTokens = 0,
    this.reasoningOutputTokens = 0,
  });

  final String key;
  final String label;
  final int tokens;
  final int inputTokens;
  final int cachedInputTokens;
  final int outputTokens;
  final int reasoningOutputTokens;

  factory TokenUsageTrendPointModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageTrendPointModel(
      key: json['key']?.toString() ?? '',
      label: json['label']?.toString() ?? '',
      tokens: _readInt(json['tokens']),
      inputTokens: _readInt(json['inputTokens']),
      cachedInputTokens: _readInt(json['cachedInputTokens']),
      outputTokens: _readInt(json['outputTokens']),
      reasoningOutputTokens: _readInt(json['reasoningOutputTokens']),
    );
  }
}

class TokenUsageMetricsModel {
  const TokenUsageMetricsModel({
    required this.activeSessions,
    required this.averageTokensPerSession,
    required this.medianTokensPerSession,
    required this.peakLabel,
    required this.peakTokens,
    required this.effectiveTokens,
    required this.cacheHitRate,
    required this.outputRate,
    required this.topThreeRate,
  });

  final int activeSessions;
  final int averageTokensPerSession;
  final int medianTokensPerSession;
  final String peakLabel;
  final int peakTokens;
  final int effectiveTokens;
  final double cacheHitRate;
  final double outputRate;
  final double topThreeRate;

  factory TokenUsageMetricsModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageMetricsModel(
      activeSessions: _readInt(json['activeSessions']),
      averageTokensPerSession: _readInt(json['averageTokensPerSession']),
      medianTokensPerSession: _readInt(json['medianTokensPerSession']),
      peakLabel: json['peakLabel']?.toString() ?? '--',
      peakTokens: _readInt(json['peakTokens']),
      effectiveTokens: _readInt(json['effectiveTokens']),
      cacheHitRate: _readDouble(json['cacheHitRate']) ?? 0,
      outputRate: _readDouble(json['outputRate']) ?? 0,
      topThreeRate: _readDouble(json['topThreeRate']) ?? 0,
    );
  }
}

class TokenUsageRankingModel {
  const TokenUsageRankingModel({
    required this.id,
    required this.label,
    required this.sublabel,
    required this.count,
    required this.tokens,
    this.sessionId,
  });

  final String id;
  final String label;
  final String sublabel;
  final int count;
  final int tokens;
  final String? sessionId;

  factory TokenUsageRankingModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageRankingModel(
      id: json['id']?.toString() ?? '',
      label: json['label']?.toString() ?? '',
      sublabel: json['sublabel']?.toString() ?? '',
      count: _readInt(json['count']),
      tokens: _readInt(json['tokens']),
      sessionId: json['sessionId']?.toString(),
    );
  }
}

class TokenUsageSessionRankModel {
  const TokenUsageSessionRankModel({
    required this.sessionId,
    required this.title,
    required this.workspacePath,
    required this.tokens,
  });

  final String sessionId;
  final String title;
  final String workspacePath;
  final int tokens;

  factory TokenUsageSessionRankModel.fromJson(Map<String, dynamic> json) {
    return TokenUsageSessionRankModel(
      sessionId: json['sessionId']?.toString() ?? '',
      title: json['title']?.toString() ?? '',
      workspacePath: json['workspacePath']?.toString() ?? '',
      tokens: _readInt(json['tokens']),
    );
  }
}

class TokenUsageDashboardModel {
  const TokenUsageDashboardModel({
    required this.period,
    required this.generatedAt,
    required this.totalTokens,
    required this.comparisonPercent,
    required this.breakdownAvailable,
    required this.breakdown,
    required this.metrics,
    required this.trend,
    required this.topSessions,
    required this.sessionRankings,
    required this.workspaceRankings,
    required this.modelRankings,
  });

  final TokenUsagePeriod period;
  final DateTime? generatedAt;
  final int totalTokens;
  final double? comparisonPercent;
  final bool breakdownAvailable;
  final TokenUsageBreakdownModel breakdown;
  final TokenUsageMetricsModel metrics;
  final List<TokenUsageTrendPointModel> trend;
  final List<TokenUsageSessionRankModel> topSessions;
  final List<TokenUsageRankingModel> sessionRankings;
  final List<TokenUsageRankingModel> workspaceRankings;
  final List<TokenUsageRankingModel> modelRankings;

  factory TokenUsageDashboardModel.fromJson(Map<String, dynamic> json) {
    final periodValue = json['period']?.toString();
    final period = TokenUsagePeriod.values.firstWhere(
      (item) => item.apiValue == periodValue,
      orElse: () => TokenUsagePeriod.today,
    );
    return TokenUsageDashboardModel(
      period: period,
      generatedAt: DateTime.tryParse(json['generatedAt']?.toString() ?? ''),
      totalTokens: _readInt(json['totalTokens']),
      comparisonPercent: _readDouble(json['comparisonPercent']),
      breakdownAvailable: json['breakdownAvailable'] != false,
      breakdown: TokenUsageBreakdownModel.fromJson(
        ((json['breakdown'] as Map?) ?? const {}).cast<String, dynamic>(),
      ),
      metrics: TokenUsageMetricsModel.fromJson(
        ((json['metrics'] as Map?) ?? const {}).cast<String, dynamic>(),
      ),
      trend: ((json['trend'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => TokenUsageTrendPointModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      topSessions: ((json['topSessions'] as List?) ?? const [])
          .whereType<Map>()
          .map(
            (item) => TokenUsageSessionRankModel.fromJson(
              item.cast<String, dynamic>(),
            ),
          )
          .toList(growable: false),
      sessionRankings: _parseRankings(json, 'sessions'),
      workspaceRankings: _parseRankings(json, 'workspaces'),
      modelRankings: _parseRankings(json, 'models'),
    );
  }
}

List<TokenUsageRankingModel> _parseRankings(
  Map<String, dynamic> json,
  String key,
) {
  final rankings = ((json['rankings'] as Map?) ?? const {});
  return ((rankings[key] as List?) ?? const [])
      .whereType<Map>()
      .map(
        (item) => TokenUsageRankingModel.fromJson(item.cast<String, dynamic>()),
      )
      .toList(growable: false);
}

int _readInt(Object? value) {
  if (value is num) return value.toInt().clamp(0, 1 << 62);
  return int.tryParse(value?.toString() ?? '')?.clamp(0, 1 << 62) ?? 0;
}

double? _readDouble(Object? value) {
  if (value == null) return null;
  if (value is num) return value.toDouble();
  return double.tryParse(value.toString());
}
