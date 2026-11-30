import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../services/agent_provider_repository.dart';
import '../services/gateway_api_exception.dart';
import 'settings_ui.dart';

class AntigravityAccountPanel extends StatefulWidget {
  const AntigravityAccountPanel({
    super.key,
    required this.config,
    required this.providerId,
    required this.repository,
    this.providerEnabled = true,
    this.pendingEnableSave = false,
  });

  final AuthConfig config;
  final String providerId;
  final AgentProviderRepository repository;
  final bool providerEnabled;
  final bool pendingEnableSave;

  @override
  State<AntigravityAccountPanel> createState() =>
      _AntigravityAccountPanelState();
}

class _AntigravityAccountPanelState extends State<AntigravityAccountPanel> {
  final TextEditingController _codeController = TextEditingController();
  final TextEditingController _labelController = TextEditingController();
  Map<String, dynamic>? _account;
  Map<String, dynamic>? _pendingLogin;
  bool _busy = false;
  bool _reading = false;
  String? _error;
  String? _notice;

  @override
  void initState() {
    super.initState();
    if (widget.providerEnabled) {
      unawaited(_refresh(forceRefresh: false));
    }
  }

  @override
  void didUpdateWidget(covariant AntigravityAccountPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.providerId != widget.providerId ||
        (!oldWidget.providerEnabled && widget.providerEnabled)) {
      _error = null;
      if (widget.providerEnabled) {
        unawaited(_refresh(forceRefresh: false));
      }
    } else if (oldWidget.providerEnabled && !widget.providerEnabled) {
      _pendingLogin = null;
      _codeController.clear();
      _error = null;
    }
  }

  @override
  void dispose() {
    _codeController.dispose();
    _labelController.dispose();
    super.dispose();
  }

  String _errorMessage(Object error, String fallback) {
    if (error is GatewayApiException && error.message.trim().isNotEmpty) {
      return AppText.current(error.message.trim());
    }
    final raw = error
        .toString()
        .replaceFirst(RegExp(r'^Exception:\s*'), '')
        .trim();
    if (raw.isNotEmpty && raw != 'Exception') {
      return AppText.current(raw);
    }
    return AppText.current(fallback);
  }

  Map<String, dynamic>? _validatePendingLogin(Object? raw) {
    if (raw is! Map) return null;
    final map = raw.cast<String, dynamic>();
    final loginId = map['loginId']?.toString().trim() ?? '';
    final verificationUrl = map['verificationUrl']?.toString().trim() ?? '';
    final uri = Uri.tryParse(verificationUrl);
    if (loginId.isEmpty ||
        uri == null ||
        uri.scheme != 'https' ||
        uri.host != 'accounts.google.com') {
      return null;
    }
    return {
      'loginId': loginId,
      'verificationUrl': uri.toString(),
      if (map['expiresAt'] != null) 'expiresAt': map['expiresAt'].toString(),
    };
  }

  Future<void> _refresh({bool forceRefresh = true}) async {
    if (_reading || !widget.providerEnabled) return;
    _reading = true;
    try {
      final account = await widget.repository.antigravityAccount(
        widget.config,
        widget.providerId,
        forceRefresh: forceRefresh,
      );
      if (!mounted) return;
      final pending = _validatePendingLogin(account['pendingLogin']);
      setState(() {
        _account = account;
        _pendingLogin = pending;
        _labelController.text = account['accountLabel']?.toString() ?? '';
        if (pending == null) _codeController.clear();
        _error = null;
        _notice = null;
      });
    } catch (error) {
      if (mounted) {
        setState(() => _error = _errorMessage(error, '暂时无法读取账号状态，请重试。'));
      }
    } finally {
      _reading = false;
    }
  }

  Future<void> _startLogin() async {
    if (!widget.providerEnabled) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final raw = await widget.repository.startAntigravityLogin(
        widget.config,
        widget.providerId,
      );
      final pending = _validatePendingLogin(raw);
      if (pending == null) {
        throw Exception('Antigravity 授权失败，请重试。');
      }
      if (!mounted) return;
      setState(() {
        _pendingLogin = pending;
        _codeController.clear();
      });
    } catch (error) {
      if (mounted) {
        setState(
          () => _error = _errorMessage(error, '无法发起授权登录，请确认没有正在执行的任务后重试。'),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submitCode() async {
    final loginId = _pendingLogin?['loginId']?.toString();
    final code = _codeController.text.trim();
    if (loginId == null || loginId.isEmpty) return;
    if (code.isEmpty) {
      setState(() => _error = AppText.current('请粘贴完整的授权码或授权落地页链接。'));
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.repository.submitAntigravityLoginCode(
        widget.config,
        widget.providerId,
        loginId,
        code,
      );
      if (!mounted) return;
      setState(() {
        _pendingLogin = null;
        _codeController.clear();
      });
      await _refresh(forceRefresh: true);
    } catch (error) {
      if (mounted) {
        setState(() {
          _pendingLogin = null;
          _codeController.clear();
          _error = _errorMessage(error, '授权验证失败，请重新发起授权。');
        });
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancelLogin() async {
    final loginId = _pendingLogin?['loginId']?.toString();
    if (loginId == null) return;
    setState(() => _busy = true);
    try {
      await widget.repository.cancelAntigravityLogin(
        widget.config,
        widget.providerId,
        loginId: loginId,
      );
      if (mounted) {
        setState(() {
          _pendingLogin = null;
          _codeController.clear();
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) {
        setState(() => _error = _errorMessage(error, '取消授权失败，请稍后重试。'));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _logout() async {
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: AppText.current('退出账号'),
      message: AppText.current('退出后，Antigravity CLI 需要重新登录才能使用。'),
      confirmLabel: AppText.current('退出'),
      icon: Icons.logout_rounded,
    );
    if (!confirmed || !mounted) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.repository.logoutAntigravityAccount(
        widget.config,
        widget.providerId,
      );
      await _refresh(forceRefresh: true);
    } catch (error) {
      if (mounted) {
        setState(() => _error = _errorMessage(error, '退出失败，请结束当前任务后重试。'));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveLabel() async {
    if (!widget.providerEnabled) return;
    setState(() {
      _busy = true;
      _error = null;
      _notice = null;
    });
    try {
      final result = await widget.repository.updateAntigravityAccountLabel(
        widget.config,
        widget.providerId,
        _labelController.text.trim(),
      );
      if (!mounted) return;
      final saved = result['accountLabel']?.toString() ?? '';
      setState(() {
        _labelController.text = saved;
        _account = {
          ...?_account,
          if (saved.isNotEmpty) 'accountLabel': saved else 'accountLabel': null,
        };
        _notice = AppText.current('账号备注已保存');
      });
    } catch (error) {
      if (mounted) {
        setState(() => _error = _errorMessage(error, '保存账号备注失败，请重试。'));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final installed = _account?['installed'] != false;
    final loggedIn = _account?['loggedIn'] == true;
    final tierName = _account?['tierName']?.toString().trim();
    final version = _account?['version']?.toString().trim();
    final disabledNotice = !widget.providerEnabled
        ? AppText.current(
            widget.pendingEnableSave
                ? '启用设置尚未保存，请先点击下方“保存”后再登录。'
                : 'Antigravity CLI 未启用，请先开启“启用 Provider”并点击保存。',
          )
        : null;
    final signedInParts = [
      AppText.current('Antigravity 账号已登录'),
      if (tierName != null && tierName.isNotEmpty) tierName,
      if (version != null && version.isNotEmpty) 'v$version',
    ];
    final statusText = !installed
        ? AppText.current('尚未安装 Antigravity CLI，请先安装后再登录。')
        : loggedIn
        ? signedInParts.join(' · ')
        : AppText.current('使用 Google 账号登录 Antigravity CLI。');

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(statusText),
        if (disabledNotice != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(message: disabledNotice),
        ],
        if (_pendingLogin != null) ...[
          const SizedBox(height: 12),
          Text(
            AppText.current(
              '打开授权页面完成 Google 登录后，将页面显示的授权码或完整回调链接粘贴到下方并提交。',
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton(
                onPressed: () async {
                  final uri = Uri.tryParse(
                    _pendingLogin!['verificationUrl']?.toString() ?? '',
                  );
                  if (uri != null &&
                      uri.scheme == 'https' &&
                      uri.host == 'accounts.google.com') {
                    final opened = await launchUrl(
                      uri,
                      mode: LaunchMode.externalApplication,
                    );
                    if (!opened && mounted) {
                      setState(
                        () => _error = AppText.current(
                          '无法打开授权页面，请在浏览器中完成授权。',
                        ),
                      );
                    }
                  }
                },
                child: Text(AppText.current('打开授权页面')),
              ),
              OutlinedButton(
                onPressed: () => unawaited(
                  Clipboard.setData(
                    ClipboardData(
                      text: _pendingLogin!['verificationUrl']?.toString() ?? '',
                    ),
                  ),
                ),
                child: Text(AppText.current('复制授权链接')),
              ),
              TextButton(
                onPressed: _busy ? null : () => unawaited(_cancelLogin()),
                child: Text(AppText.current('取消授权')),
              ),
            ],
          ),
          const SizedBox(height: 12),
          TextField(
            key: const Key('antigravity-account-code-field'),
            controller: _codeController,
            enabled: !_busy && widget.providerEnabled,
            decoration: InputDecoration(
              labelText: AppText.current('授权码或回调链接'),
              hintText: AppText.current('粘贴授权码或授权落地页链接'),
            ),
          ),
          const SizedBox(height: 12),
          FilledButton(
            key: const Key('antigravity-account-submit-btn'),
            onPressed: _busy || !widget.providerEnabled
                ? null
                : () => unawaited(_submitCode()),
            child: Text(AppText.current(_busy ? '处理中...' : '提交授权码')),
          ),
        ],
        if (_pendingLogin == null && loggedIn && installed) ...[
          const SizedBox(height: 12),
          TextField(
            key: const Key('antigravity-account-label-field'),
            controller: _labelController,
            enabled: !_busy && widget.providerEnabled,
            maxLength: 64,
            decoration: InputDecoration(
              labelText: AppText.current('当前账号备注'),
              hintText: AppText.current('可选：当前账号备注（如个人号/工作号）'),
              counterText: '',
            ),
          ),
          const SizedBox(height: 8),
          OutlinedButton(
            key: const Key('antigravity-account-save-label-btn'),
            onPressed: _busy || !widget.providerEnabled
                ? null
                : () => unawaited(_saveLabel()),
            child: Text(AppText.current('保存备注')),
          ),
        ],
        if (_notice != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(message: _notice!),
        ],
        if (_error != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(message: _error!, tone: SettingsNoticeTone.danger),
        ],
        const SizedBox(height: 16),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            if (_pendingLogin == null)
              FilledButton(
                key: const Key('antigravity-account-login-btn'),
                onPressed: _busy || !installed || !widget.providerEnabled
                    ? null
                    : () => unawaited(_startLogin()),
                child: Text(
                  AppText.current(
                    _busy
                        ? '处理中...'
                        : loggedIn
                        ? '切换账号'
                        : '登录 Google 账号',
                  ),
                ),
              ),
            if (_pendingLogin == null && loggedIn && installed)
              OutlinedButton(
                key: const Key('antigravity-account-logout-btn'),
                onPressed: _busy || !widget.providerEnabled
                    ? null
                    : () => unawaited(_logout()),
                child: Text(AppText.current('退出账号')),
              ),
            OutlinedButton(
              key: const Key('antigravity-account-refresh-btn'),
              onPressed: _busy || !widget.providerEnabled
                  ? null
                  : () => unawaited(_refresh(forceRefresh: true)),
              child: Text(AppText.current('刷新账号状态')),
            ),
          ],
        ),
      ],
    );
  }
}
