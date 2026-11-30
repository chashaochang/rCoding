import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/directory_entry.dart';
import 'package:remote_vibecoding_mobile/models/workspace_file_reference.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/workspace_file_reference_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/workspace_file_reference_views.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => AppText.setLocalePreset(AppLocalePreset.zh));

  testWidgets('文件引用短屏大字号与键盘下保留可用列表及完成入口', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetViewInsets);
    final api = _FakeWorkspaceReferenceGatewayApi(manyFiles: true);
    List<WorkspaceFileReferenceModel>? selected;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(2)),
          child: child!,
        ),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              child: const Text('打开'),
              onPressed: () async {
                selected =
                    await showAppModalBottomSheet<
                      List<WorkspaceFileReferenceModel>
                    >(
                      context: context,
                      isScrollControlled: true,
                      builder: (_) => WorkspaceFileReferenceSheet(
                        config: _config,
                        workspacePath: '/workspace',
                        gatewayApi: api,
                        initialSelection: const [
                          WorkspaceFileReferenceModel(
                            name: 'file-1.txt',
                            path: 'file-1.txt',
                            size: 12,
                            modifiedAt: '',
                          ),
                        ],
                      ),
                    );
              },
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    tester.view.viewInsets = const FakeViewPadding(bottom: 280);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.drag(find.byType(NestedScrollView), const Offset(0, -300));
    await tester.pumpAndSettle();
    expect(
      tester.getSize(find.byType(WorkspaceReferenceDirectoryBody)).height,
      greaterThanOrEqualTo(96),
    );
    final item = find.widgetWithText(ListTile, 'file-6.txt');
    await tester.scrollUntilVisible(
      item,
      140,
      scrollable: find
          .descendant(
            of: find.byType(WorkspaceReferenceDirectoryBody),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    await tester.tap(item);
    await tester.pumpAndSettle();
    await tester.tap(find.text('完成 (2)'));
    await tester.pumpAndSettle();
    expect(selected?.map((file) => file.path), ['file-1.txt', 'file-6.txt']);
    expect(api.listedPaths, ['']);
    expect(tester.takeException(), isNull);
  });

  testWidgets('文件引用默认浏览目录并在清空搜索后保留当前目录', (tester) async {
    final gatewayApi = _FakeWorkspaceReferenceGatewayApi();

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: WorkspaceFileReferenceSheet(
            config: _config,
            workspacePath: '/workspace',
            initialSelection: const [],
            gatewayApi: gatewayApi,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(gatewayApi.listedPaths, ['']);
    expect(find.text('./'), findsOneWidget);
    expect(find.text('lib'), findsOneWidget);
    expect(find.text('README.md'), findsOneWidget);

    await tester.tap(find.text('lib'));
    await tester.pumpAndSettle();

    expect(gatewayApi.listedPaths, ['', 'lib']);
    expect(find.text('./lib'), findsOneWidget);
    expect(find.text('app.dart'), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('workspace-reference-search')),
      'config',
    );
    await tester.pump(const Duration(milliseconds: 320));
    await tester.pumpAndSettle();

    expect(gatewayApi.searchQueries, ['config']);
    expect(find.text('config.dart'), findsOneWidget);
    expect(find.textContaining('lib/config.dart'), findsOneWidget);

    await tester.tap(
      find.byKey(const ValueKey('workspace-reference-clear-search')),
    );
    await tester.pumpAndSettle();

    expect(find.text('./lib'), findsOneWidget);
    expect(find.text('app.dart'), findsOneWidget);
    expect(find.text('config.dart'), findsNothing);

    await tester.tap(
      find.byKey(const ValueKey('workspace-reference-up-directory')),
    );
    await tester.pumpAndSettle();

    expect(gatewayApi.listedPaths, ['', 'lib', '']);
    expect(find.text('./'), findsOneWidget);
    expect(find.text('README.md'), findsOneWidget);
  });

  testWidgets('文件引用支持最多选择五个并通过完成返回', (tester) async {
    final gatewayApi = _FakeWorkspaceReferenceGatewayApi(manyFiles: true);
    List<WorkspaceFileReferenceModel>? selected;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => FilledButton(
              onPressed: () async {
                selected =
                    await showModalBottomSheet<
                      List<WorkspaceFileReferenceModel>
                    >(
                      context: context,
                      isScrollControlled: true,
                      builder: (context) => WorkspaceFileReferenceSheet(
                        config: _config,
                        workspacePath: '/workspace',
                        initialSelection: const [],
                        gatewayApi: gatewayApi,
                      ),
                    );
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();

    for (var index = 1; index <= 6; index += 1) {
      final file = find.text('file-$index.txt');
      await tester.ensureVisible(file);
      await tester.tap(file);
      await tester.pump();
    }

    expect(find.text('单轮最多引用 5 个工作区文件。'), findsOneWidget);
    expect(find.text('完成 (5)'), findsOneWidget);

    await tester.tap(find.text('完成 (5)'));
    await tester.pumpAndSettle();

    expect(selected, isNotNull);
    expect(selected, hasLength(5));
    expect(selected!.map((item) => item.path), [
      'file-1.txt',
      'file-2.txt',
      'file-3.txt',
      'file-4.txt',
      'file-5.txt',
    ]);
  });

  testWidgets('目录切换加载期间禁用旧条目避免重复进入', (tester) async {
    final gatewayApi = _DelayedWorkspaceReferenceGatewayApi();

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: WorkspaceFileReferenceSheet(
            config: _config,
            workspacePath: '/workspace',
            initialSelection: const [],
            gatewayApi: gatewayApi,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('lib'));
    await tester.pump();

    final libTile = tester.widget<ListTile>(
      find.ancestor(of: find.text('lib'), matching: find.byType(ListTile)),
    );
    expect(libTile.enabled, isFalse);
    expect(find.byType(LinearProgressIndicator), findsOneWidget);

    gatewayApi.completeLibDirectory();
    await tester.pumpAndSettle();

    expect(find.text('./lib'), findsOneWidget);
    expect(find.text('app.dart'), findsOneWidget);
  });
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

class _FakeWorkspaceReferenceGatewayApi extends GatewayApi {
  _FakeWorkspaceReferenceGatewayApi({this.manyFiles = false});

  final bool manyFiles;
  final List<String> listedPaths = [];
  final List<String> searchQueries = [];

  @override
  Future<({List<DirectoryEntryModel> entries, String? parentPath, String path})>
  listWorkspaceDirectory(
    AuthConfig config, {
    required String workspacePath,
    String path = '',
  }) async {
    listedPaths.add(path);
    if (manyFiles) {
      return (
        path: '',
        parentPath: null,
        entries: List.generate(
          6,
          (index) => DirectoryEntryModel(
            name: 'file-${index + 1}.txt',
            path: 'file-${index + 1}.txt',
            type: 'file',
            size: index + 1,
            modifiedAt: '2026-08-12T00:00:00.000Z',
          ),
        ),
      );
    }
    if (path == 'lib') {
      return (
        path: 'lib',
        parentPath: '',
        entries: const [
          DirectoryEntryModel(
            name: 'app.dart',
            path: 'lib/app.dart',
            type: 'file',
            size: 120,
            modifiedAt: '2026-08-12T00:00:00.000Z',
          ),
        ],
      );
    }
    return (
      path: '',
      parentPath: null,
      entries: const [
        DirectoryEntryModel(
          name: 'lib',
          path: 'lib',
          type: 'directory',
          size: null,
          modifiedAt: '2026-08-12T00:00:00.000Z',
        ),
        DirectoryEntryModel(
          name: 'README.md',
          path: 'README.md',
          type: 'file',
          size: 240,
          modifiedAt: '2026-08-12T00:00:00.000Z',
        ),
      ],
    );
  }

  @override
  Future<List<WorkspaceFileReferenceModel>> searchWorkspaceFiles(
    AuthConfig config, {
    required String workspacePath,
    required String query,
  }) async {
    searchQueries.add(query);
    return const [
      WorkspaceFileReferenceModel(
        name: 'config.dart',
        path: 'lib/config.dart',
        size: 320,
        modifiedAt: '2026-08-12T00:00:00.000Z',
      ),
    ];
  }
}

class _DelayedWorkspaceReferenceGatewayApi extends GatewayApi {
  final Completer<
    ({List<DirectoryEntryModel> entries, String? parentPath, String path})
  >
  _libCompleter = Completer();

  void completeLibDirectory() {
    _libCompleter.complete((
      path: 'lib',
      parentPath: '',
      entries: const [
        DirectoryEntryModel(
          name: 'app.dart',
          path: 'lib/app.dart',
          type: 'file',
          size: 120,
          modifiedAt: '2026-08-12T00:00:00.000Z',
        ),
      ],
    ));
  }

  @override
  Future<({List<DirectoryEntryModel> entries, String? parentPath, String path})>
  listWorkspaceDirectory(
    AuthConfig config, {
    required String workspacePath,
    String path = '',
  }) {
    if (path == 'lib') {
      return _libCompleter.future;
    }
    return Future.value((
      path: '',
      parentPath: null,
      entries: const [
        DirectoryEntryModel(
          name: 'lib',
          path: 'lib',
          type: 'directory',
          size: null,
          modifiedAt: '2026-08-12T00:00:00.000Z',
        ),
      ],
    ));
  }
}
