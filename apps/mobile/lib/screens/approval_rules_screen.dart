import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/approval_rule.dart';
import '../models/auth_config.dart';
import '../services/gateway_api.dart';
import '../widgets/app_toast.dart';
import '../widgets/approval_rule_console_widgets.dart';
import '../widgets/settings_ui.dart';

class ApprovalRulesScreen extends StatefulWidget {
  const ApprovalRulesScreen({super.key, required this.config});

  final AuthConfig config;

  @override
  State<ApprovalRulesScreen> createState() => _ApprovalRulesScreenState();
}

class _ApprovalRulesScreenState extends State<ApprovalRulesScreen> {
  final GatewayApi _gatewayApi = GatewayApi();
  static const String _allWorkspaceKey = '__all_workspaces__';

  bool _loading = true;
  bool _deleting = false;
  String? _errorMessage;
  List<ApprovalRuleModel> _rules = const [];
  final Set<String> _expandedRuleIds = <String>{};
  String _selectedWorkspace = _allWorkspaceKey;

  @override
  void initState() {
    super.initState();
    _loadRules();
  }

  Future<void> _loadRules() async {
    setState(() {
      _loading = true;
      _errorMessage = null;
    });

    try {
      final rules = await _gatewayApi.fetchApprovalRules(widget.config);
      if (!mounted) {
        return;
      }
      setState(() {
        _rules = rules;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
        });
      }
    }
  }

  Future<void> _deleteRule(ApprovalRuleModel rule) async {
    final shouldDelete = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('删除自动授权规则'),
      message: AppText.deleteApprovalRuleMessage(rule.workspacePath),
      confirmLabel: context.tr('删除'),
      destructive: true,
      icon: Icons.delete_outline_rounded,
    );

    if (!shouldDelete || !mounted) {
      return;
    }

    setState(() {
      _deleting = true;
    });

    try {
      await _gatewayApi.deleteApprovalRule(widget.config, rule.id);
      if (!mounted) {
        return;
      }

      setState(() {
        _rules = _rules.where((item) => item.id != rule.id).toList();
        _expandedRuleIds.remove(rule.id);
      });

      AppToast.showSuccess(context, context.tr('自动授权规则已删除。'));
    } catch (error) {
      if (!mounted) {
        return;
      }

      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    } finally {
      if (mounted) {
        setState(() {
          _deleting = false;
        });
      }
    }
  }

  String _workspaceLabel(String workspace) {
    if (workspace == _allWorkspaceKey) {
      return AppText.current('全部项目');
    }

    final parts = workspace
        .split('/')
        .where((item) => item.isNotEmpty)
        .toList();
    if (parts.length < 2) {
      return parts.isEmpty ? workspace : parts.first;
    }

    return '${parts[parts.length - 2]}/${parts.last}';
  }

  String _formatTimeLabel(String value) {
    final dateTime = DateTime.tryParse(value);
    if (dateTime == null) {
      return AppText.current('时间未知');
    }

    final local = dateTime.toLocal();
    return '${local.year}-${local.month.toString().padLeft(2, '0')}-'
        '${local.day.toString().padLeft(2, '0')} '
        '${local.hour.toString().padLeft(2, '0')}:'
        '${local.minute.toString().padLeft(2, '0')}';
  }

  Widget _buildRuleCard(ApprovalRuleModel rule) {
    final isExpanded = _expandedRuleIds.contains(rule.id);
    return ApprovalRuleConsoleCard(
      rule: rule,
      workspaceLabel: _workspaceLabel(rule.workspacePath),
      createdAtLabel: _formatTimeLabel(rule.createdAt),
      expanded: isExpanded,
      deleting: _deleting,
      onToggleExpanded: () {
        setState(() {
          if (isExpanded) {
            _expandedRuleIds.remove(rule.id);
          } else {
            _expandedRuleIds.add(rule.id);
          }
        });
      },
      onDelete: () => _deleteRule(rule),
    );
  }

  Widget _buildBody() {
    if (_loading && _rules.isEmpty && _errorMessage == null) {
      return SettingsLoadingState(label: context.tr('正在读取授权规则'));
    }
    if (_errorMessage != null && _rules.isEmpty) {
      return SettingsErrorState(
        title: context.tr('无法读取自动授权规则'),
        message: _errorMessage,
        onRetry: _loadRules,
        icon: Icons.verified_user_outlined,
      );
    }

    final workspaceOptions = <String>{
      _allWorkspaceKey,
      ..._rules.map((rule) => rule.workspacePath),
    }.toList();
    final filteredRules = _selectedWorkspace == _allWorkspaceKey
        ? _rules
        : _rules
              .where((rule) => rule.workspacePath == _selectedWorkspace)
              .toList();
    final groupedRules = <String, List<ApprovalRuleModel>>{};
    for (final rule in filteredRules) {
      groupedRules
          .putIfAbsent(rule.workspacePath, () => <ApprovalRuleModel>[])
          .add(rule);
    }
    final projectCount = _rules
        .map((rule) => rule.workspacePath)
        .toSet()
        .length;
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return SettingsPageBody(
      onRefresh: _loadRules,
      children: [
        ApprovalRulesSummaryStrip(
          totalRules: _rules.length,
          projectCount: projectCount,
        ),
        const SizedBox(height: 14),
        if (_errorMessage != null) ...[
          SettingsNotice(
            title: context.tr('无法读取自动授权规则'),
            message: _errorMessage!,
            tone: SettingsNoticeTone.danger,
          ),
        ] else if (_rules.isEmpty)
          const ApprovalRulesEmptyPanel()
        else ...[
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: workspaceOptions.map((workspace) {
                final isSelected = workspace == _selectedWorkspace;
                return Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: Text(_workspaceLabel(workspace)),
                    selected: isSelected,
                    showCheckmark: false,
                    visualDensity: VisualDensity.compact,
                    labelStyle: textTheme.bodySmall?.copyWith(
                      color: isSelected
                          ? colorScheme.primary
                          : colorScheme.onSurfaceVariant,
                      fontWeight: FontWeight.w700,
                    ),
                    selectedColor: colorScheme.primary.withValues(alpha: 0.12),
                    backgroundColor: colorScheme.surfaceContainerHighest
                        .withValues(alpha: 0.28),
                    shape: StadiumBorder(
                      side: BorderSide(
                        color: isSelected
                            ? colorScheme.primary.withValues(alpha: 0.22)
                            : colorScheme.outlineVariant.withValues(
                                alpha: 0.38,
                              ),
                      ),
                    ),
                    onSelected: (_) {
                      setState(() {
                        _selectedWorkspace = workspace;
                      });
                    },
                  ),
                );
              }).toList(),
            ),
          ),
          const SizedBox(height: 14),
          if (filteredRules.isEmpty)
            const ApprovalRulesEmptyPanel(filtered: true)
          else
            ...groupedRules.entries.map((entry) {
              return Padding(
                padding: const EdgeInsets.only(bottom: 14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SettingsSectionLabel(_workspaceLabel(entry.key)),
                    ...entry.value.indexed.map((indexedRule) {
                      final (index, rule) = indexedRule;
                      return Padding(
                        padding: EdgeInsets.only(
                          bottom: index == entry.value.length - 1 ? 0 : 12,
                        ),
                        child: _buildRuleCard(rule),
                      );
                    }),
                  ],
                ),
              );
            }),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.trCompact('自动授权规则')),
        actions: [
          IconButton(
            tooltip: context.trCompact('刷新'),
            onPressed: _loading ? null : _loadRules,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _buildBody(),
    );
  }
}
