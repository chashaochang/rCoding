import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/token_usage_dashboard.dart';
import 'package:remote_vibecoding_mobile/screens/token_usage_dashboard_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/token_usage_dashboard_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'support/settings_review.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  tearDown(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('Token 顶部使用单一紧凑汇总卡并内联周期对比', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: TokenUsageDashboardScreen(
          namespaceId: 'space-a',
          config: const AuthConfig(
            baseUrl: 'https://one.example.com',
            username: 'alice',
            token: 'token-a',
          ),
          service: TokenUsageDashboardService(api: _FakeGatewayApi()),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));

    expect(
      find.byKey(const ValueKey('token-usage-summary-card')),
      findsOneWidget,
    );
    expect(find.text('12.3K'), findsOneWidget);
    expect(find.text('今日消耗'), findsOneWidget);
    expect(find.text('较上一周期 +12.5%'), findsOneWidget);
    expect(find.text('当前周期'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Token 用量页面英文模式不混入固定中文', (tester) async {
    AppText.setLocalePreset(AppLocalePreset.en);
    await tester.pumpWidget(
      MaterialApp(
        home: TokenUsageDashboardScreen(
          namespaceId: 'space-a',
          config: const AuthConfig(
            baseUrl: 'https://one.example.com',
            username: 'alice',
            token: 'token-a',
          ),
          service: TokenUsageDashboardService(api: _FakeGatewayApi()),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));

    expect(find.text('Token usage'), findsOneWidget);
    expect(find.text("Today's usage"), findsOneWidget);
    expect(find.text('+12.5% vs previous period'), findsOneWidget);
    expect(find.text('Usage trend'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Token breakdown'),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text('Token breakdown'), findsOneWidget);
    expect(find.text('消耗趋势'), findsNothing);
    expect(tester.takeException(), isNull);
  });
  for (final dark in [false, true]) {
    for (final scale in [1.0, 2.0]) {
      testWidgets('Token 320dp ${dark ? "深色" : "浅色"} 字号 $scale 全分区可读可操作', (
        tester,
      ) async {
        tester.view.physicalSize = const Size(320, 844);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final key = GlobalKey();
        await tester.pumpWidget(
          MaterialApp(
            theme: dark
                ? AppThemeFactory.developerDark()
                : AppThemeFactory.professionalLight(),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context).copyWith(
                textScaler: TextScaler.linear(scale),
                padding: const EdgeInsets.only(top: 24, bottom: 24),
              ),
              child: child!,
            ),
            home: RepaintBoundary(
              key: key,
              child: TokenUsageDashboardScreen(
                namespaceId: 'review',
                config: const AuthConfig(
                  baseUrl: 'https://example.com',
                  username: 'review',
                  token: 'test',
                ),
                service: TokenUsageDashboardService(api: _FakeGatewayApi()),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await captureSettingsReview(
          tester,
          key,
          'token-${dark ? "dark" : "light"}-$scale',
        );
        await tester.tap(find.text('近 7 天'));
        await tester.pumpAndSettle();
        expect(find.text('近 7 天消耗'), findsOneWidget);
        for (final label in [
          '消耗趋势',
          '输入 / 输出',
          'Token 构成',
          '消耗排行',
          '模型',
          '效率观察',
        ]) {
          await tester.scrollUntilVisible(
            find.text(label),
            240,
            scrollable: find.byType(Scrollable).first,
            maxScrolls: 60,
          );
          await tester.pumpAndSettle();
          expect(find.text(label).hitTestable(), findsOneWidget);
          if (label == '输入 / 输出' || label == '模型') {
            await tester.tap(find.text(label));
            await tester.pumpAndSettle();
          }
          if (label == 'Token 构成' && scale == 1) {
            await captureSettingsReview(
              tester,
              key,
              'token-breakdown-${dark ? "dark" : "light"}',
            );
          }
          expect(tester.takeException(), isNull);
        }
      });
    }
  }
}

class _FakeGatewayApi extends GatewayApi {
  @override
  Future<TokenUsageDashboardModel> fetchTokenUsageDashboard(
    AuthConfig config,
    TokenUsagePeriod period,
  ) async {
    return TokenUsageDashboardModel(
      period: period,
      generatedAt: null,
      totalTokens: 12300,
      comparisonPercent: 12.5,
      breakdownAvailable: true,
      breakdown: const TokenUsageBreakdownModel(
        totalTokens: 12300,
        inputTokens: 6000,
        cachedInputTokens: 3000,
        outputTokens: 2300,
        reasoningOutputTokens: 1000,
      ),
      metrics: const TokenUsageMetricsModel(
        activeSessions: 3,
        averageTokensPerSession: 4100,
        medianTokensPerSession: 3800,
        peakLabel: '16:00',
        peakTokens: 5000,
        effectiveTokens: 9300,
        cacheHitRate: 33.3,
        outputRate: 18.7,
        topThreeRate: 100,
      ),
      trend: const [],
      topSessions: const [],
      sessionRankings: const [],
      workspaceRankings: const [],
      modelRankings: const [],
    );
  }
}
