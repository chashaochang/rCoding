import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_connection_qr.dart';
import '../models/gateway_namespace.dart';
import '../services/auth_service.dart';
import '../services/gateway_namespace_repository.dart';
import '../services/local_storage_service.dart';
import '../widgets/settings_ui.dart';
import '../widgets/settings_surface.dart';
import 'gateway_connection_qr_scan_screen.dart';
import 'login_screen.dart';

class GatewayNamespaceAddScreen extends StatefulWidget {
  const GatewayNamespaceAddScreen({
    super.key,
    required this.namespaceRepository,
    required this.storageService,
    AuthService? authService,
  }) : authService = authService ?? const AuthService();

  final GatewayNamespaceRepository namespaceRepository;
  final LocalStorageService storageService;
  final AuthService authService;

  @override
  State<GatewayNamespaceAddScreen> createState() =>
      _GatewayNamespaceAddScreenState();
}

class _GatewayNamespaceAddScreenState extends State<GatewayNamespaceAddScreen> {
  final TextEditingController _nameController = TextEditingController();
  bool _submitting = false;
  String? _errorMessage;

  @override
  void dispose() {
    _nameController.dispose();
    super.dispose();
  }

  Future<String?> _validateName() async {
    try {
      return await widget.namespaceRepository.validateName(
        _nameController.text,
      );
    } on GatewayNamespaceValidationException catch (error) {
      if (mounted) {
        setState(() => _errorMessage = error.message);
      }
      return null;
    }
  }

  Future<void> _scanAndAdd() async {
    if (_submitting) {
      return;
    }
    final payload = await Navigator.of(context)
        .push<GatewayConnectionQrPayload>(
          MaterialPageRoute(
            builder: (context) => const GatewayConnectionQrScanScreen(),
          ),
        );
    if (!mounted || payload == null) {
      return;
    }

    if (_nameController.text.trim().isEmpty) {
      final suggestedName = payload.name?.trim();
      _nameController.text = suggestedName == null || suggestedName.isEmpty
          ? Uri.parse(payload.baseUrl).host
          : suggestedName;
    }
    final name = await _validateName();
    if (name == null || !mounted) {
      return;
    }

    setState(() {
      _submitting = true;
      _errorMessage = null;
    });
    try {
      final config = await widget.authService.qrLogin(payload);
      await _finishAdd(name, config);
    } catch (error) {
      if (mounted) {
        setState(() {
          _errorMessage = error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  Future<void> _openManualLogin() async {
    if (_submitting) {
      return;
    }
    final name = await _validateName();
    if (name == null || !mounted) {
      return;
    }

    final config = await Navigator.of(context).push<AuthConfig>(
      MaterialPageRoute(
        builder: (loginContext) => LoginScreen(
          storageService: widget.storageService,
          persistAuthConfig: false,
          settingsFlow: true,
          onLoginSuccess: (config) {
            Navigator.of(loginContext).pop(config);
          },
        ),
      ),
    );
    if (!mounted || config == null) {
      return;
    }

    setState(() {
      _submitting = true;
      _errorMessage = null;
    });
    try {
      await _finishAdd(name, config);
    } catch (error) {
      if (mounted) {
        setState(() {
          _errorMessage = error.toString().replaceFirst('Exception: ', '');
        });
      }
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  Future<void> _finishAdd(String name, AuthConfig config) async {
    final namespace = await widget.namespaceRepository.addAndActivate(
      name: name,
      config: config,
    );
    if (mounted) {
      Navigator.of(context).pop<GatewayNamespace>(namespace);
    }
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('添加空间'))),
      body: SettingsPageBody(
        children: [
          SettingsSectionLabel(context.tr('空间')),
          SettingsSurface(
            padding: EdgeInsets.zero,
            child: SettingsFormBlock(
              description: context.tr('每个空间保存独立的 Gateway 地址、账号和登录信息。'),
              child: TextField(
                key: const ValueKey('new-namespace-name-field'),
                controller: _nameController,
                enabled: !_submitting,
                textInputAction: TextInputAction.done,
                maxLength: 40,
                decoration: InputDecoration(
                  labelText: context.tr('空间名称'),
                  hintText: context.tr('例如：家庭电脑'),
                ),
              ),
            ),
          ),
          if (_errorMessage != null) ...[
            const SizedBox(height: 10),
            SettingsNotice(
              message: _errorMessage!,
              tone: SettingsNoticeTone.danger,
            ),
          ],
          const SettingsSectionGap(),
          SettingsSectionLabel(context.tr('连接方式')),
          SettingsPanel(
            children: [
              SettingsActionRow(
                icon: Icons.qr_code_scanner_rounded,
                title: context.tr('扫描二维码添加'),
                subtitle: context.tr('扫码后会自动写入主地址和局域网地址，并完成登录。'),
                enabled: !_submitting,
                loading: _submitting,
                onTap: () => unawaited(_scanAndAdd()),
              ),
              const SettingsItemGap(),
              SettingsActionRow(
                icon: Icons.password_rounded,
                title: context.tr('手动登录 Gateway'),
                subtitle: context.tr('先确认网关可连通，再输入账号密码进入会话控制台。'),
                enabled: !_submitting,
                onTap: () => unawaited(_openManualLogin()),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
