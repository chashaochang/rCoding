import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_history.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_status.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/workspace_git_panel.dart';
import 'support/workspace_git_fixtures.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(() async {
    // 加载App自带字体，预览直接来自Flutter真实布局，不用测试默认方块字体。
    final font = FontLoader('AlibabaPuHuiTi');
    for (final weight in [
      '55-Regular',
      '65-Medium',
      '75-SemiBold',
      '85-Bold',
    ]) {
      font.addFont(
        rootBundle.load(
          'assets/fonts/alibaba-puhuiti-2/AlibabaPuHuiTi-2-$weight.ttf',
        ),
      );
    }
    await font.load();
    final mono = FontLoader('monospace')
      ..addFont(
        rootBundle.load(
          'assets/fonts/jetbrains-mono/JetBrainsMono-Regular.ttf',
        ),
      );
    await mono.load();
    final icons = FontLoader('MaterialIcons')
      ..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'));
    await icons.load();
  });

  for (final mode in [
    (name: 'light', dark: false, width: 390.0, scale: 1.0, english: false),
    (name: 'dark', dark: true, width: 390.0, scale: 1.0, english: false),
    (
      name: 'narrow-large',
      dark: false,
      width: 320.0,
      scale: 2.0,
      english: false,
    ),
    (name: 'narrow-dark', dark: true, width: 320.0, scale: 2.0, english: false),
    (
      name: 'english-large',
      dark: false,
      width: 320.0,
      scale: 2.0,
      english: true,
    ),
  ]) {
    for (final files in [false, true]) {
      testWidgets('Git ${mode.name} ${files ? 'files' : 'commits'}排版无溢出', (
        tester,
      ) async {
        tester.view.physicalSize = Size(mode.width, 844);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        AppText.setLocalePreset(
          mode.english ? AppLocalePreset.en : AppLocalePreset.zh,
        );
        addTearDown(() => AppText.setLocalePreset(AppLocalePreset.system));
        final api = _VisualGitApi();
        final boundaryKey = GlobalKey();
        await tester.pumpWidget(
          MaterialApp(
            theme: mode.dark
                ? AppThemeFactory.developerDark()
                : AppThemeFactory.professionalLight(),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(
                context,
              ).copyWith(textScaler: TextScaler.linear(mode.scale)),
              child: child!,
            ),
            home: RepaintBoundary(
              key: boundaryKey,
              child: DefaultTabController(
                length: 3,
                initialIndex: 2,
                child: Scaffold(
                  appBar: AppBar(
                    title: Text(AppText.current('文件')),
                    bottom: TabBar(
                      tabs: [
                        Tab(text: AppText.current('改动')),
                        Tab(text: AppText.current('文件')),
                        const Tab(text: 'Git'),
                      ],
                    ),
                    actions: [
                      IconButton(
                        onPressed: () {},
                        icon: const Icon(Icons.refresh_rounded),
                        tooltip: AppText.current('刷新'),
                      ),
                    ],
                  ),
                  body: SafeArea(
                    child: WorkspaceGitPanel(
                      config: gitTestConfig,
                      workspacePath: '/workspace/remote_vibecoding_app',
                      active: true,
                      gatewayApi: api,
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        if (files) {
          await tester.tap(find.text(AppText.current('文件变更')));
          await tester.pumpAndSettle();
        }
        expect(tester.takeException(), isNull);
        expect(api.historyCalls, hasLength(1));
        expect(api.offsets, [0]);
        final previewDir = Platform.environment['RCODING_GIT_PREVIEW_DIR'];
        if (previewDir != null) {
          final boundary = tester.renderObject<RenderRepaintBoundary>(
            find.byKey(boundaryKey),
          );
          await tester.runAsync(() async {
            final image = await boundary.toImage(pixelRatio: 2);
            final data = await image.toByteData(format: ui.ImageByteFormat.png);
            await Directory(previewDir).create(recursive: true);
            await File(
              '$previewDir/git-${mode.name}-${files ? 'files' : 'commits'}.png',
            ).writeAsBytes(data!.buffer.asUint8List());
            image.dispose();
          });
        }
        await tester.drag(find.byType(ListView).first, const Offset(0, -350));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      });
    }
  }
}

class _VisualGitApi extends GitTestApi {
  static const subjects = [
    '优化 Provider 模型列表与高级设置',
    '新增 Git 状态与工作区文件查看',
    '修复会话恢复时的重复消息',
    '统一模型推理能力与 Fast 模式',
    '完善网关资源和连接诊断',
    '支持应用内查看更新说明',
    '改善文件列表与长路径展示',
    '完善会话历史加载',
    '新增在线客户端查看',
    '优化移动端连接体验',
  ];
  @override
  Future<WorkspaceGitHistoryPage> fetchWorkspaceGitHistory(
    AuthConfig config, {
    required String workspacePath,
    String? cursor,
    int limit = 10,
  }) async {
    historyCalls.add((cursor: cursor, limit: limit));
    final json = gitTestHistory(cursor: null);
    json['entries'] = [
      for (var i = 0; i < subjects.length; i++)
        {
          'hash': '${(0xf7a39c2 + i).toRadixString(16)}${'0' * 33}',
          'shortHash': (0xf7a39c2 + i).toRadixString(16),
          'subject': subjects[i],
          'author': 'developer',
          'committedAt': DateTime.utc(
            2026,
            10,
            7,
            1,
            25 - i * 2,
          ).toIso8601String(),
        },
    ];
    return WorkspaceGitHistoryPage.fromJson(json);
  }

  @override
  Future<WorkspaceGitStatusModel> fetchWorkspaceGitStatus(
    AuthConfig config, {
    required String workspacePath,
    int offset = 0,
    int limit = 50,
  }) async {
    offsets.add(offset);
    return WorkspaceGitStatusModel.fromJson({
      ...gitTestFiles(more: false),
      'repositoryRoot': '/workspace/remote_vibecoding_app',
      'entries': [
        {
          'path': 'lib/screens/provider_editor_screen.dart',
          'worktreeStatus': 'M',
        },
        {'path': 'lib/models/workspace_git_history.dart', 'indexStatus': 'A'},
        {
          'path': 'test/workspace_git_panel_test.dart',
          'indexStatus': '?',
          'worktreeStatus': '?',
        },
        {'path': 'lib/widgets/workspace_git_panel.dart', 'worktreeStatus': 'M'},
        {
          'path': 'lib/theme/app_theme.dart',
          'indexStatus': 'R',
          'originalPath': 'lib/app_theme.dart',
        },
        {
          'path': 'lib/services/gateway_api.dart',
          'indexStatus': 'U',
          'worktreeStatus': 'U',
        },
      ],
    });
  }
}
