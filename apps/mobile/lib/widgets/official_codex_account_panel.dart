import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../services/agent_provider_repository.dart';
import '../services/gateway_api_exception.dart';
import 'settings_ui.dart';

class OfficialCodexAccountPanel extends StatefulWidget {
  const OfficialCodexAccountPanel({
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
  State<OfficialCodexAccountPanel> createState() =>
      _OfficialCodexAccountPanelState();
}

class _OfficialCodexAccountPanelState extends State<OfficialCodexAccountPanel> {
  Map<String, dynamic>? _account;
  Map<String, dynamic>? _login;
  Timer? _pollTimer;
  DateTime? _pollDeadline;
  bool _busy = false;
  bool _reading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (widget.providerEnabled) {
      unawaited(_refresh());
    }
  }

  @override
  void didUpdateWidget(covariant OfficialCodexAccountPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.providerId != widget.providerId ||
        (!oldWidget.providerEnabled && widget.providerEnabled)) {
      _error = null;
      if (widget.providerEnabled) {
        unawaited(_refresh());
      }
    } else if (oldWidget.providerEnabled && !widget.providerEnabled) {
      _pollTimer?.cancel();
      _pollTimer = null;
      _login = null;
      _error = null;
    }
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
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

  Future<void> _refresh() async {
    if (_reading || !widget.providerEnabled) return;
    _reading = true;
    try {
      final account = await widget.repository.officialAccount(
        widget.config,
        widget.providerId,
      );
      if (!mounted) return;
      setState(() {
        _account = account;
        _error = null;
      });
      if (account['loggedIn'] == true) {
        _pollTimer?.cancel();
        setState(() {
          _login = null;
          _pollTimer = null;
          _pollDeadline = null;
        });
      }
    } catch (error) {
      if (mounted && _pollTimer == null) {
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
      final login = await widget.repository.startOfficialLogin(
        widget.config,
        widget.providerId,
      );
      if (!mounted) return;
      setState(() => _login = login);
      // 授权页面才轮询，单飞且最长十分钟；离开页面不再查询。
      _pollDeadline = DateTime.now().add(const Duration(minutes: 10));
      _pollTimer?.cancel();
      _pollTimer = Timer.periodic(const Duration(seconds: 3), (timer) {
        if (DateTime.now().isAfter(_pollDeadline!)) {
          timer.cancel();
          if (mounted) {
            setState(() {
              _login = null;
              _pollTimer = null;
              _pollDeadline = null;
              _error = AppText.current('授权已超时，请重新登录。');
            });
          }
          return;
        }
        unawaited(_refresh());
      });
    } catch (error) {
      if (mounted) {
        setState(
          () => _error = _errorMessage(error, '无法发起官方登录，请确认没有正在执行的任务后重试。'),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _cancelLogin() async {
    final id = _login?['loginId']?.toString();
    if (id == null) return;
    setState(() => _busy = true);
    try {
      await widget.repository.cancelOfficialLogin(
        widget.config,
        widget.providerId,
        id,
      );
      _pollTimer?.cancel();
      if (mounted) {
        setState(() {
          _login = null;
          _pollTimer = null;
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
      title: AppText.current('退出官方账号'),
      message: AppText.current('退出后，官方 Codex 需要重新登录才能使用。'),
      confirmLabel: AppText.current('退出'),
      icon: Icons.logout_rounded,
    );
    if (!confirmed || !mounted) return;
    setState(() => _busy = true);
    try {
      await widget.repository.logoutOfficialAccount(
        widget.config,
        widget.providerId,
      );
      await _refresh();
    } catch (error) {
      if (mounted) {
        setState(() => _error = _errorMessage(error, '退出失败，请结束当前任务后重试。'));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loggedIn = _account?['loggedIn'] == true;
    final disabledNotice = !widget.providerEnabled
        ? AppText.current(
            widget.pendingEnableSave
                ? '启用设置尚未保存，请先点击下方“保存”后再登录。'
                : '官方 Codex 未启用，请先开启“启用 Provider”并点击保存。',
          )
        : null;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          AppText.current(
            loggedIn ? '官方账号已登录' : '使用 ChatGPT 账号登录官方 Codex，无需填写 API Key。',
          ),
        ),
        if (disabledNotice != null) ...[
          const SizedBox(height: 8),
          SettingsNotice(message: disabledNotice),
        ],
        if (loggedIn && _account?['email'] != null)
          Text(_account!['email'].toString()),
        if (_login != null) ...[
          const SizedBox(height: 12),
          Text(AppText.current('打开授权页面并输入以下代码：')),
          const SizedBox(height: 8),
          SelectableText(_login!['userCode']?.toString() ?? ''),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton(
                onPressed: () => unawaited(
                  Clipboard.setData(
                    ClipboardData(text: _login!['userCode'].toString()),
                  ),
                ),
                child: Text(AppText.current('复制授权码')),
              ),
              OutlinedButton(
                onPressed: () async {
                  final uri = Uri.tryParse(
                    _login!['verificationUrl']?.toString() ?? '',
                  );
                  if (uri != null &&
                      uri.scheme == 'https' &&
                      uri.host == 'auth.openai.com') {
                    final opened = await launchUrl(
                      uri,
                      mode: LaunchMode.externalApplication,
                    );
                    if (!opened && mounted) {
                      setState(
                        () => _error = AppText.current('无法打开授权页面，请在浏览器中完成授权。'),
                      );
                    }
                  }
                },
                child: Text(AppText.current('打开授权页面')),
              ),
              TextButton(
                onPressed: _busy ? null : () => unawaited(_cancelLogin()),
                child: Text(AppText.current('取消授权')),
              ),
            ],
          ),
          const SizedBox(height: 12),
          SelectableText(_login!['verificationUrl']?.toString() ?? ''),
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
            FilledButton(
              onPressed: _busy || _login != null || !widget.providerEnabled
                  ? null
                  : () => unawaited(loggedIn ? _logout() : _startLogin()),
              child: Text(
                AppText.current(
                  _busy
                      ? '处理中...'
                      : loggedIn
                      ? '退出官方账号'
                      : '登录官方账号',
                ),
              ),
            ),
            TextButton(
              onPressed: _busy || !widget.providerEnabled
                  ? null
                  : () => unawaited(_refresh()),
              child: Text(AppText.current('刷新账号状态')),
            ),
          ],
        ),
      ],
    );
  }
}
