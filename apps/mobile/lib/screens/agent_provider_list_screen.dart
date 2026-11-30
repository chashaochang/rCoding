import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import '../models/auth_config.dart';
import '../services/agent_provider_repository.dart';
import '../services/gateway_api.dart';
import '../services/gateway_api_exception.dart';
import '../widgets/agent_provider_card.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/agent_provider_type_sheet.dart';
import '../widgets/settings_ui.dart';
import 'agent_provider_edit_screen.dart';
import 'codex_provider_import_screen.dart';

class AgentProviderListScreen extends StatefulWidget {
  const AgentProviderListScreen({
    super.key,
    required this.namespaceId,
    required this.config,
    this.gatewayApi = const GatewayApi(),
    this.repository,
  });

  final String namespaceId;
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final AgentProviderRepository? repository;

  @override
  State<AgentProviderListScreen> createState() =>
      _AgentProviderListScreenState();
}

class _AgentProviderListScreenState extends State<AgentProviderListScreen> {
  late final AgentProviderRepository _repository =
      widget.repository ?? AgentProviderRepository(api: widget.gatewayApi);
  List<AgentProviderConfigModel> _providers = const [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load({bool forceRefresh = false}) async {
    if (mounted) {
      setState(() {
        _loading = _providers.isEmpty;
        _error = null;
      });
    }
    try {
      final providers = await _repository.load(
        widget.namespaceId,
        widget.config,
        forceRefresh: forceRefresh,
      );
      if (!mounted) {
        return;
      }
      setState(() {
        _providers = providers;
        _loading = false;
      });
    } on GatewayApiException catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _loading = false;
        _error = error.message;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _loading = false;
        _error = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _openProvider({
    required AgentProviderType type,
    AgentProviderConfigModel? provider,
  }) async {
    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (context) => AgentProviderEditScreen(
          namespaceId: widget.namespaceId,
          config: widget.config,
          repository: _repository,
          type: type,
          provider: provider,
        ),
      ),
    );
    if (!mounted) {
      return;
    }
    final cached = _repository.peek(widget.namespaceId, widget.config);
    if (cached != null) {
      setState(() => _providers = cached);
    } else {
      await _load(forceRefresh: true);
    }
  }

  Future<void> _addProvider() async {
    var importRequested = false;
    final type = await showAgentProviderTypeSheet(
      context,
      onImport: () => importRequested = true,
    );
    if (!mounted) return;
    if (importRequested) {
      final provider = await Navigator.of(context)
          .push<AgentProviderConfigModel>(
            MaterialPageRoute(
              builder: (_) => CodexProviderImportScreen(
                api: widget.gatewayApi,
                config: widget.config,
              ),
            ),
          );
      if (!mounted) return;
      await _load(forceRefresh: true);
      if (mounted && provider != null) {
        await _openProvider(type: provider.type, provider: provider);
      }
      return;
    }
    if (type == null || !mounted) {
      return;
    }
    await _openProvider(type: type);
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(AppText.current('Agent Provider')),
        actions: [
          IconButton(
            key: const ValueKey('add-agent-provider-button'),
            tooltip: AppText.current('新增 Provider'),
            onPressed: _loading ? null : () => unawaited(_addProvider()),
            icon: const Icon(Icons.add_rounded),
          ),
        ],
      ),
      body: _buildBody(),
    );
  }

  Widget _buildBody() {
    if (_loading) {
      return SettingsLoadingState(label: AppText.current('正在加载 Provider...'));
    }
    if (_error != null) {
      return SettingsErrorState(
        title: AppText.current('无法加载 Provider'),
        message: _error,
        onRetry: () => unawaited(_load(forceRefresh: true)),
      );
    }
    return SettingsPageBody(
      onRefresh: () => _load(forceRefresh: true),
      children: [
        SettingsNotice(
          title: AppText.current('会话独立绑定'),
          message: AppText.current('新建研发会话时可以选择具体 Provider，已有会话继续使用原配置。'),
          icon: Icons.link_rounded,
        ),
        const SizedBox(height: 14),
        if (_providers.isEmpty)
          _EmptyProviderState(onAdd: () => unawaited(_addProvider()))
        else
          ListView.separated(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: _providers.length,
            separatorBuilder: (_, _) => const SizedBox(height: 10),
            itemBuilder: (context, index) {
              final provider = _providers[index];
              return AgentProviderCard(
                provider: provider,
                onTap: () => unawaited(
                  _openProvider(type: provider.type, provider: provider),
                ),
              );
            },
          ),
      ],
    );
  }
}

class _EmptyProviderState extends StatelessWidget {
  const _EmptyProviderState({required this.onAdd});

  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 32),
      child: Column(
        children: [
          Icon(Icons.hub_outlined, size: 42, color: colors.primary),
          const SizedBox(height: 12),
          Text(
            AppText.current('还没有 Provider'),
            style: Theme.of(
              context,
            ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          Text(
            AppText.current('添加后即可在新建研发会话时选择。'),
            style: Theme.of(
              context,
            ).textTheme.bodySmall?.copyWith(color: colors.onSurfaceVariant),
          ),
          const SizedBox(height: 16),
          FilledButton.icon(
            onPressed: onAdd,
            icon: const Icon(Icons.add_rounded),
            label: Text(AppText.current('新增 Provider')),
          ),
        ],
      ),
    );
  }
}
