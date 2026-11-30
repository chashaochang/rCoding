import 'dart:async';

import 'package:flutter/material.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../theme/app_layout_tokens.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/codex_extension.dart';
import '../models/extension_center.dart';
import '../services/gateway_api.dart';
import '../widgets/app_toast.dart';
import '../widgets/codex_extension_center/app_list_view.dart';
import '../widgets/codex_extension_center/extension_category_bar.dart';
import '../widgets/codex_extension_center/extension_list_states.dart';
import '../widgets/codex_extension_center/extension_source_selector.dart';
import '../widgets/codex_extension_center/hook_list_view.dart';
import '../widgets/codex_extension_center/mcp_list_view.dart';
import '../widgets/codex_extension_center/plugin_list_view.dart';
import '../widgets/codex_extension_center/runtime_extension_list_view.dart';
import '../widgets/codex_extension_center/skill_list_view.dart';
import '../widgets/settings_ui.dart';

class CodexExtensionsScreen extends StatefulWidget {
  const CodexExtensionsScreen({
    super.key,
    required this.config,
    required this.workspacePath,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final String workspacePath;
  final GatewayApi gatewayApi;

  @override
  State<CodexExtensionsScreen> createState() => _CodexExtensionsScreenState();
}

class _CodexExtensionsScreenState extends State<CodexExtensionsScreen> {
  GatewayApi get _api =>
      widget.gatewayApi.forProvider(_selectedSource?.providerId);
  int _codexGeneration = 0;
  Timer? _searchDebounce;
  List<ExtensionSourceModel> _sources = const [];
  String? _selectedSourceId;
  final Map<String, String> _selectedCategoryIds = {};
  bool _sourcesLoading = false;
  String? _sourcesError;

  final Set<String> _codexLoaded = {};
  final Set<String> _codexLoading = {};
  final Map<String, String> _codexErrors = {};
  final Set<String> _runtimeLoaded = {};
  final Set<String> _runtimeLoading = {};
  final Map<String, String> _runtimeErrors = {};
  final Map<String, RuntimeExtensionListModel> _runtimeResults = {};
  final Set<String> _updatingSkillIds = {};
  final Set<String> _updatingPluginIds = {};
  final Set<String> _connectingMcpNames = {};

  List<CodexSkillModel> _skills = const [];
  List<CodexPluginModel> _plugins = const [];
  List<CodexAppModel> _apps = const [];
  bool _appsSupported = true;
  String? _appsAccountType;
  String? _appsEmptyReason;
  List<CodexMcpServerModel> _mcpServers = const [];
  List<CodexHookModel> _hooks = const [];
  String _query = '';

  bool get _workspaceReady => widget.workspacePath.trim().isNotEmpty;

  ExtensionSourceModel? get _selectedSource {
    final selectedSourceId = _selectedSourceId;
    if (selectedSourceId == null) return null;
    for (final source in _sources) {
      if (source.sourceId == selectedSourceId) return source;
    }
    return null;
  }

  ExtensionCategoryModel? get _selectedCategory {
    final source = _selectedSource;
    if (source == null) return null;
    final categoryId = _selectedCategoryIds[source.sourceId];
    for (final category in source.categories) {
      if (category.id == categoryId) return category;
    }
    return null;
  }

  @override
  void initState() {
    super.initState();
    unawaited(_loadSources());
  }

  @override
  void didUpdateWidget(covariant CodexExtensionsScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.workspacePath != widget.workspacePath) {
      _codexLoaded.removeWhere(_codexCategoryRequiresWorkspace);
      unawaited(_loadSelectedCategory());
    }
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    super.dispose();
  }

  Future<void> _loadSources({bool refresh = false}) async {
    if (_sourcesLoading) return;
    setState(() {
      _sourcesLoading = true;
      _sourcesError = null;
    });
    try {
      final sources = await widget.gatewayApi.fetchExtensionSources(
        widget.config,
      );
      if (!mounted) return;
      final previousSourceId = _selectedSourceId;
      final selected = _selectValidSource(sources, previousSourceId);
      setState(() {
        _sources = sources;
        if (previousSourceId != selected?.sourceId) {
          _codexGeneration++;
          _codexLoaded.clear();
          _codexLoading.clear();
          _codexErrors.clear();
          _skills = const [];
          _plugins = const [];
          _apps = const [];
          _mcpServers = const [];
          _hooks = const [];
        }
        _selectedSourceId = selected?.sourceId;
        if (selected == null) {
          _sourcesError = context.tr('当前没有可用的扩展来源');
          return;
        }
        _selectedCategoryIds[selected.sourceId] = _selectValidCategoryId(
          selected,
          _selectedCategoryIds[selected.sourceId],
        );
      });
      if (selected != null) {
        await _loadSelectedCategory(refresh: refresh);
      }
    } catch (error) {
      if (mounted) setState(() => _sourcesError = _cleanError(error));
    } finally {
      if (mounted) setState(() => _sourcesLoading = false);
    }
  }

  Future<void> _refresh() => _loadSources(refresh: true);

  Future<void> _loadSelectedCategory({bool refresh = false}) async {
    final source = _selectedSource;
    final category = _selectedCategory;
    if (source == null || category == null) return;
    if (source.isCodex) {
      await _loadCodexCategory(category.id, refresh: refresh);
      return;
    }
    await _loadRuntimeCategory(source, category, refresh: refresh);
  }

  Future<void> _loadCodexCategory(
    String category, {
    bool refresh = false,
  }) async {
    if (_codexLoading.contains(category) ||
        (!refresh && _codexLoaded.contains(category))) {
      return;
    }
    if (!_workspaceReady && _codexCategoryRequiresWorkspace(category)) {
      setState(() {
        _codexErrors[category] = context.tr('请先选择工作目录');
        _codexLoaded.add(category);
      });
      return;
    }
    final generation = _codexGeneration;
    final api = _api;
    setState(() {
      _codexLoading.add(category);
      _codexErrors.remove(category);
    });
    try {
      switch (category) {
        case 'skills':
          final result = await api.fetchCodexSkills(
            widget.config,
            workspacePath: widget.workspacePath,
            refresh: refresh,
          );
          if (!mounted || generation != _codexGeneration) return;
          setState(() {
            _skills = result.items;
            _recordListMessage(category, result);
          });
        case 'plugins':
          final result = await api.fetchCodexPlugins(
            widget.config,
            workspacePath: widget.workspacePath,
            refresh: refresh,
          );
          if (!mounted || generation != _codexGeneration) return;
          setState(() {
            _plugins = result.items;
            _recordListMessage(category, result);
          });
        case 'apps':
          final result = await api.fetchCodexApps(
            widget.config,
            refresh: refresh,
          );
          if (!mounted || generation != _codexGeneration) return;
          setState(() {
            _apps = result.items;
            _appsSupported = result.supported;
            _appsAccountType = result.accountType;
            _appsEmptyReason = result.emptyReason;
            _recordListMessage(category, result);
          });
        case 'mcp':
          final result = refresh
              ? await api.refreshCodexMcpServers(widget.config)
              : await api.fetchCodexMcpServers(widget.config);
          if (!mounted || generation != _codexGeneration) return;
          setState(() {
            _mcpServers = result.items;
            _recordListMessage(category, result);
          });
        case 'hooks':
          final result = await api.fetchCodexHooks(
            widget.config,
            workspacePath: widget.workspacePath,
            refresh: refresh,
          );
          if (!mounted || generation != _codexGeneration) return;
          setState(() {
            _hooks = result.items;
            _recordListMessage(category, result);
          });
        default:
          throw Exception(context.tr('当前运行时不支持这个扩展分类'));
      }
      if (mounted && generation == _codexGeneration) {
        setState(() => _codexLoaded.add(category));
      }
    } catch (error) {
      if (!mounted || generation != _codexGeneration) return;
      setState(() => _codexErrors[category] = _cleanError(error));
    } finally {
      if (mounted && generation == _codexGeneration) {
        setState(() => _codexLoading.remove(category));
      }
    }
  }

  Future<void> _loadRuntimeCategory(
    ExtensionSourceModel source,
    ExtensionCategoryModel category, {
    bool refresh = false,
  }) async {
    final key = _runtimeCacheKey(source.sourceId, category.id);
    if (_runtimeLoading.contains(key) ||
        (!refresh && _runtimeLoaded.contains(key))) {
      return;
    }
    if (!_workspaceReady &&
        category.requiresWorkspace &&
        category.mode != ExtensionCategoryMode.unavailable) {
      setState(() {
        _runtimeErrors[key] = context.tr('请先选择工作目录');
        _runtimeLoaded.add(key);
      });
      return;
    }
    setState(() {
      _runtimeLoading.add(key);
      _runtimeErrors.remove(key);
    });
    try {
      final result = await widget.gatewayApi.fetchRuntimeExtensions(
        widget.config,
        sourceId: source.sourceId,
        category: category.id,
        workspacePath: widget.workspacePath,
        refresh: refresh,
      );
      if (!mounted) return;
      setState(() {
        _runtimeResults[key] = result;
        if (result.errors.isNotEmpty) {
          _runtimeErrors[key] = result.errors.first.message;
        } else if (result.truncated) {
          _runtimeErrors[key] = context.tr('列表较长，仅显示部分结果');
        } else {
          _runtimeErrors.remove(key);
        }
        _runtimeLoaded.add(key);
      });
    } catch (error) {
      if (mounted) {
        setState(() => _runtimeErrors[key] = _cleanError(error));
      }
    } finally {
      if (mounted) setState(() => _runtimeLoading.remove(key));
    }
  }

  void _recordListMessage<T>(
    String category,
    CodexExtensionListModel<T> result,
  ) {
    if (result.errors.isNotEmpty) {
      _codexErrors[category] = result.errors.first.message;
    } else if (result.truncated) {
      _codexErrors[category] = context.tr('列表较长，仅显示前 500 项');
    } else {
      _codexErrors.remove(category);
    }
  }

  void _selectSource(String sourceId) {
    if (_selectedSourceId == sourceId) return;
    final source = _sources
        .where((item) => item.sourceId == sourceId)
        .firstOrNull;
    if (source == null) return;
    setState(() {
      _codexGeneration++;
      _codexLoaded.clear();
      _codexLoading.clear();
      _codexErrors.clear();
      _skills = const [];
      _plugins = const [];
      _apps = const [];
      _mcpServers = const [];
      _hooks = const [];
      _selectedSourceId = sourceId;
      _selectedCategoryIds[sourceId] = _selectValidCategoryId(
        source,
        _selectedCategoryIds[sourceId],
      );
    });
    unawaited(_loadSelectedCategory());
  }

  void _selectCategory(String categoryId) {
    final source = _selectedSource;
    if (source == null || _selectedCategoryIds[source.sourceId] == categoryId) {
      return;
    }
    setState(() => _selectedCategoryIds[source.sourceId] = categoryId);
    unawaited(_loadSelectedCategory());
  }

  void _setQuery(String value) {
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 180), () {
      if (mounted) setState(() => _query = value.trim().toLowerCase());
    });
  }

  Future<void> _setSkillEnabled(CodexSkillModel skill, bool enabled) async {
    setState(() => _updatingSkillIds.add(skill.id));
    try {
      final updated = await _api.setCodexSkillEnabled(
        widget.config,
        skillId: skill.id,
        workspacePath: widget.workspacePath,
        enabled: enabled,
      );
      if (!mounted) return;
      setState(() {
        _skills = _skills
            .map((item) => item.id == updated.id ? updated : item)
            .toList(growable: false);
      });
    } catch (error) {
      if (mounted) AppToast.showError(context, _cleanError(error));
    } finally {
      if (mounted) setState(() => _updatingSkillIds.remove(skill.id));
    }
  }

  Future<void> _togglePlugin(CodexPluginModel plugin) async {
    if (_updatingPluginIds.contains(plugin.id)) return;
    if (plugin.installed) {
      final confirmed = await showSettingsConfirmDialog(
        context: context,
        title: context.tr('卸载插件'),
        message: AppText.confirmPluginUninstall(plugin.displayName),
        confirmLabel: context.tr('卸载'),
        destructive: true,
        icon: Icons.delete_outline_rounded,
      );
      if (!confirmed || !mounted) return;
    }
    setState(() => _updatingPluginIds.add(plugin.id));
    try {
      if (plugin.installed) {
        await _api.uninstallCodexPlugin(
          widget.config,
          pluginId: plugin.id,
          confirmation: plugin.name,
        );
      } else {
        await _api.installCodexPlugin(widget.config, plugin.id);
      }
      if (!mounted) return;
      AppToast.showSuccess(
        context,
        plugin.installed ? context.tr('插件已卸载') : context.tr('插件已安装'),
      );
      await _loadCodexCategory('plugins', refresh: true);
    } catch (error) {
      if (mounted) AppToast.showError(context, _cleanError(error));
    } finally {
      if (mounted) setState(() => _updatingPluginIds.remove(plugin.id));
    }
  }

  Future<void> _openAppConnection(CodexAppModel app) async {
    final uri = Uri.tryParse(app.installUrl ?? '');
    if (uri == null) {
      AppToast.showError(context, context.tr('此 App 没有可用的连接地址'));
      return;
    }
    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!mounted) return;
    if (!opened) {
      AppToast.showError(context, context.tr('打开连接页面失败'));
      return;
    }
    AppToast.show(context, context.tr('连接页面已打开，完成后请返回刷新'));
  }

  Future<void> _connectMcp(CodexMcpServerModel server) async {
    if (_connectingMcpNames.contains(server.name)) return;
    setState(() => _connectingMcpNames.add(server.name));
    try {
      final url = await _api.startCodexMcpOauth(widget.config, server.name);
      final uri = Uri.tryParse(url);
      final opened =
          uri != null &&
          await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!mounted) return;
      if (!opened) {
        AppToast.showError(context, context.tr('打开授权页面失败'));
      } else {
        AppToast.show(context, context.tr('授权页面已打开，完成后请返回刷新'));
      }
    } catch (error) {
      if (mounted) AppToast.showError(context, _cleanError(error));
    } finally {
      if (mounted) setState(() => _connectingMcpNames.remove(server.name));
    }
  }

  @override
  Widget build(BuildContext context) {
    final compact = MediaQuery.sizeOf(context).width <= 380;
    const horizontalPadding = AppLayoutTokens.spaceLg;
    final categoryError = _currentCategoryError();

    return SettingsScaffold(
      appBar: AppFloatingAppBar(
        title: Text(context.tr('扩展')),
        actions: [
          IconButton(
            tooltip: context.tr('刷新'),
            onPressed: _sourcesLoading || _currentCategoryLoading()
                ? null
                : () => unawaited(_refresh()),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _buildBody(
        compact: compact,
        horizontalPadding: horizontalPadding,
        categoryError: categoryError,
      ),
    );
  }

  Widget _buildBody({
    required bool compact,
    required double horizontalPadding,
    required String? categoryError,
  }) {
    if (_sourcesLoading && _sources.isEmpty) {
      return const ExtensionListLoading();
    }
    if (_sourcesError != null && _sources.isEmpty) {
      return ExtensionListFailure(
        message: _sourcesError!,
        onRetry: () => unawaited(_loadSources(refresh: true)),
      );
    }
    final source = _selectedSource;
    final category = _selectedCategory;
    if (source == null || category == null) {
      return ExtensionListEmpty(
        title: context.tr('当前没有可用的扩展来源'),
        icon: Icons.extension_off_outlined,
      );
    }

    return SafeArea(
      child: NestedScrollView(
        headerSliverBuilder: (context, innerBoxIsScrolled) => [
          SliverList.list(
            children: [
              Padding(
                padding: EdgeInsets.fromLTRB(
                  horizontalPadding,
                  compact ? 12 : 18,
                  horizontalPadding,
                  10,
                ),
                child: ExtensionSourceSelector(
                  sources: _sources,
                  selectedSourceId: source.sourceId,
                  onSelected: _selectSource,
                ),
              ),
              if (_sourcesError != null)
                Padding(
                  padding: EdgeInsets.fromLTRB(
                    horizontalPadding,
                    0,
                    horizontalPadding,
                    10,
                  ),
                  child: SettingsNotice(
                    message: _sourcesError!,
                    tone: SettingsNoticeTone.warning,
                  ),
                ),
              if (source.statusMessage != null)
                Padding(
                  padding: EdgeInsets.fromLTRB(
                    horizontalPadding,
                    0,
                    horizontalPadding,
                    10,
                  ),
                  child: SettingsNotice(
                    message: source.statusMessage!,
                    tone:
                        source.availability ==
                            ExtensionSourceAvailability.available
                        ? SettingsNoticeTone.info
                        : SettingsNoticeTone.warning,
                  ),
                ),
              Padding(
                padding: EdgeInsets.fromLTRB(
                  horizontalPadding,
                  0,
                  horizontalPadding,
                  10,
                ),
                child: ExtensionCategoryBar(
                  categories: source.categories,
                  selected: category.id,
                  onSelected: _selectCategory,
                ),
              ),
              Padding(
                padding: EdgeInsets.fromLTRB(
                  horizontalPadding,
                  0,
                  horizontalPadding,
                  10,
                ),
                child: TextField(
                  onChanged: _setQuery,
                  decoration: InputDecoration(
                    hintText: context.tr('搜索扩展'),
                    prefixIcon: const Icon(Icons.search_rounded),
                    isDense: true,
                  ),
                ),
              ),
              if (categoryError != null && _hasCurrentItems())
                Padding(
                  padding: EdgeInsets.fromLTRB(
                    horizontalPadding,
                    0,
                    horizontalPadding,
                    10,
                  ),
                  child: SettingsNotice(
                    message: categoryError,
                    tone: SettingsNoticeTone.warning,
                  ),
                ),
            ],
          ),
        ],
        body: Padding(
          padding: EdgeInsets.fromLTRB(
            horizontalPadding,
            0,
            horizontalPadding,
            24,
          ),
          child: _buildCategoryBody(categoryError),
        ),
      ),
    );
  }

  Widget _buildCategoryBody(String? categoryError) {
    final source = _selectedSource;
    final category = _selectedCategory;
    if (source == null || category == null) {
      return ExtensionListEmpty(
        title: context.tr('当前没有可用的扩展来源'),
        icon: Icons.extension_off_outlined,
      );
    }
    if (_currentCategoryLoading() && !_hasCurrentItems()) {
      return const ExtensionListLoading();
    }
    if (categoryError != null && !_hasCurrentItems()) {
      return ExtensionListFailure(
        message: categoryError,
        onRetry: () => unawaited(_loadSelectedCategory(refresh: true)),
      );
    }
    if (!source.isCodex) {
      final result =
          _runtimeResults[_runtimeCacheKey(source.sourceId, category.id)];
      if (result == null) {
        return const ExtensionListLoading();
      }
      return RuntimeExtensionListView(
        items: result.items,
        query: _query,
        category: category,
        statusMessage:
            result.statusMessage ?? category.reason ?? source.statusMessage,
      );
    }
    return switch (category.id) {
      'skills' => SkillListView(
        items: _skills,
        query: _query,
        updatingIds: _updatingSkillIds,
        onChanged: (skill, enabled) =>
            unawaited(_setSkillEnabled(skill, enabled)),
      ),
      'plugins' => PluginListView(
        items: _plugins,
        query: _query,
        updatingIds: _updatingPluginIds,
        onToggleInstalled: (plugin) => unawaited(_togglePlugin(plugin)),
      ),
      'apps' => AppListView(
        items: _apps,
        query: _query,
        supported: _appsSupported,
        accountType: _appsAccountType,
        emptyReason: _appsEmptyReason,
        onOpenConnection: (app) => unawaited(_openAppConnection(app)),
      ),
      'mcp' => McpListView(
        items: _mcpServers,
        query: _query,
        connectingNames: _connectingMcpNames,
        onConnect: (server) => unawaited(_connectMcp(server)),
      ),
      'hooks' => HookListView(items: _hooks, query: _query),
      _ => ExtensionListEmpty(
        title: context.tr('当前运行时不支持这个扩展分类'),
        icon: extensionCategoryIcon(category.id),
      ),
    };
  }

  bool _hasCurrentItems() {
    final source = _selectedSource;
    final category = _selectedCategory;
    if (source == null || category == null) return false;
    if (!source.isCodex) {
      return _runtimeResults[_runtimeCacheKey(source.sourceId, category.id)]
              ?.items
              .isNotEmpty ==
          true;
    }
    return switch (category.id) {
      'skills' => _skills.isNotEmpty,
      'plugins' => _plugins.isNotEmpty,
      'apps' => _apps.isNotEmpty,
      'mcp' => _mcpServers.isNotEmpty,
      'hooks' => _hooks.isNotEmpty,
      _ => false,
    };
  }

  bool _currentCategoryLoading() {
    final source = _selectedSource;
    final category = _selectedCategory;
    if (source == null || category == null) return false;
    if (source.isCodex) return _codexLoading.contains(category.id);
    return _runtimeLoading.contains(
      _runtimeCacheKey(source.sourceId, category.id),
    );
  }

  String? _currentCategoryError() {
    final source = _selectedSource;
    final category = _selectedCategory;
    if (source == null || category == null) return null;
    if (source.isCodex) return _codexErrors[category.id];
    return _runtimeErrors[_runtimeCacheKey(source.sourceId, category.id)];
  }

  String _runtimeCacheKey(String sourceId, String categoryId) {
    return '$sourceId\u0000$categoryId\u0000${widget.workspacePath.trim()}';
  }
}

ExtensionSourceModel? _selectValidSource(
  List<ExtensionSourceModel> sources,
  String? previousSourceId,
) {
  if (sources.isEmpty) return null;
  for (final source in sources) {
    if (source.sourceId == previousSourceId) return source;
  }
  for (final source in sources) {
    if (source.isCodex &&
        source.availability == ExtensionSourceAvailability.available) {
      return source;
    }
  }
  return sources.first;
}

String _selectValidCategoryId(
  ExtensionSourceModel source,
  String? previousCategoryId,
) {
  for (final category in source.categories) {
    if (category.id == previousCategoryId) return category.id;
  }
  // Codex 延续移动端原先默认进入 Skills 的使用习惯。
  if (source.isCodex && source.categories.any((item) => item.id == 'skills')) {
    return 'skills';
  }
  return source.categories.firstOrNull?.id ?? '';
}

bool _codexCategoryRequiresWorkspace(String category) {
  return category == 'skills' || category == 'hooks';
}

String _cleanError(Object error) {
  return error.toString().replaceFirst('Exception: ', '');
}
