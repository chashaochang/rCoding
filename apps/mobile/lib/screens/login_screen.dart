import 'dart:async';

import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../build_config.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_connection_qr.dart';
import '../services/auth_service.dart';
import '../services/gateway_endpoint.dart';
import '../services/local_storage_service.dart';
import '../theme/app_layout_tokens.dart';
import '../theme/app_settings_style.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import '../widgets/app_motion_switcher.dart';
import '../widgets/captcha_challenge_panel.dart';
import '../widgets/login/login_hero.dart';
import '../widgets/login/login_surface.dart';
import '../widgets/settings_ui.dart';
import 'gateway_connection_qr_scan_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({
    super.key,
    required this.storageService,
    required this.onLoginSuccess,
    this.persistAuthConfig = true,
    this.settingsFlow = false,
    AuthService? authService,
  }) : authService = authService ?? const AuthService();

  final LocalStorageService storageService;
  final ValueChanged<AuthConfig> onLoginSuccess;
  final bool persistAuthConfig;
  final bool settingsFlow;
  final AuthService authService;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _gatewayAddressController;
  final _usernameController = TextEditingController(text: 'admin');
  final _passwordController = TextEditingController();
  final _captchaController = TextEditingController();
  Timer? _captchaReloadTimer;
  bool _submitting = false;
  bool _checkingConnection = false;
  bool _loadingCaptcha = false;
  AuthCaptchaChallenge? _captchaChallenge;
  String? _captchaBaseUrl;
  String? _errorMessage;
  String? _connectionMessage;

  @override
  void initState() {
    super.initState();
    _gatewayAddressController = TextEditingController(
      text: BuildConfig.defaultGatewayUrl,
    );
    unawaited(_loadCaptcha());
  }

  @override
  void dispose() {
    _captchaReloadTimer?.cancel();
    _gatewayAddressController.dispose();
    _usernameController.dispose();
    _passwordController.dispose();
    _captchaController.dispose();
    super.dispose();
  }

  String get _gatewayBaseUrl =>
      GatewayEndpoint.normalizeUserInput(_gatewayAddressController.text);

  void _clearCaptcha() {
    _captchaChallenge = null;
    _captchaBaseUrl = null;
    _captchaController.clear();
  }

  void _scheduleCaptchaReload() {
    _captchaReloadTimer?.cancel();
    setState(_clearCaptcha);

    if (_gatewayAddressController.text.trim().isEmpty) {
      return;
    }
    _captchaReloadTimer = Timer(const Duration(milliseconds: 450), () {
      if (mounted && !_submitting) {
        unawaited(_loadCaptcha(clearError: false));
      }
    });
  }

  void _refreshCaptchaNow({bool clearError = true}) {
    _captchaReloadTimer?.cancel();
    setState(_clearCaptcha);
    unawaited(_loadCaptcha(clearError: clearError));
  }

  Future<void> _loadCaptcha({bool clearError = true}) async {
    setState(() {
      _loadingCaptcha = true;
      if (clearError) {
        _errorMessage = null;
      }
    });

    try {
      final requestBaseUrl = _gatewayBaseUrl;
      final challenge = await widget.authService.fetchCaptcha(requestBaseUrl);
      if (!mounted || requestBaseUrl != _gatewayBaseUrl) {
        return;
      }
      setState(() {
        _captchaChallenge = challenge;
        _captchaBaseUrl = requestBaseUrl;
        _captchaController.clear();
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _captchaChallenge = null;
        _captchaBaseUrl = null;
        if (clearError) {
          _errorMessage = error.toString().replaceFirst('Exception: ', '');
        }
      });
    } finally {
      if (mounted) {
        setState(() {
          _loadingCaptcha = false;
        });
      }
    }
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) {
      return;
    }
    if (_captchaChallenge == null || _captchaBaseUrl != _gatewayBaseUrl) {
      await _loadCaptcha();
      if (!mounted) {
        return;
      }
      if (_captchaChallenge == null || _captchaBaseUrl != _gatewayBaseUrl) {
        return;
      }
      setState(() {
        _errorMessage = context.tr('验证码已刷新，请重新输入后登录。');
      });
      return;
    }

    setState(() {
      _submitting = true;
      _errorMessage = null;
      _connectionMessage = null;
    });

    try {
      final config = await widget.authService.login(
        baseUrl: _gatewayBaseUrl,
        username: _usernameController.text,
        password: _passwordController.text,
        captchaId: _captchaChallenge!.captchaId,
        captchaAnswer: _captchaController.text,
      );
      if (widget.persistAuthConfig) {
        await widget.storageService.saveAuthConfig(config);
      }
      widget.onLoginSuccess(config);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
      await _loadCaptcha(clearError: false);
    } finally {
      if (mounted) {
        setState(() {
          _submitting = false;
        });
      }
    }
  }

  Future<void> _checkConnection() async {
    if (_gatewayAddressController.text.trim().isEmpty) {
      setState(() {
        _errorMessage = context.tr('请先填写 Gateway 地址，再执行连接自检。');
        _connectionMessage = null;
      });
      return;
    }

    setState(() {
      _checkingConnection = true;
      _errorMessage = null;
      _connectionMessage = null;
    });

    try {
      final message = await widget.authService.checkGateway(_gatewayBaseUrl);
      // 自检期间页面可能已离开，避免对已销毁的 State 调用 setState。
      if (!mounted) {
        return;
      }
      setState(() {
        _connectionMessage = message;
      });
      await _loadCaptcha();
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
          _checkingConnection = false;
        });
      }
    }
  }

  Future<void> _scanGatewayConnection() async {
    final payload = await Navigator.of(context)
        .push<GatewayConnectionQrPayload>(
          MaterialPageRoute(
            builder: (context) => const GatewayConnectionQrScanScreen(),
          ),
        );
    if (!mounted || payload == null) {
      return;
    }

    setState(() {
      _submitting = true;
      _gatewayAddressController.text = payload.baseUrl;
      final username = payload.username?.trim();
      if (username != null && username.isNotEmpty) {
        _usernameController.text = username;
      }
      _errorMessage = null;
      _connectionMessage = null;
      _clearCaptcha();
    });

    try {
      final config = await widget.authService.qrLogin(payload);
      if (widget.persistAuthConfig) {
        await widget.storageService.saveAuthConfig(config);
      }
      if (!mounted) {
        return;
      }
      widget.onLoginSuccess(config);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
      _refreshCaptchaNow(clearError: false);
    } finally {
      if (mounted) {
        setState(() {
          _submitting = false;
        });
      }
    }
  }

  InputDecoration _loginInputDecoration(
    BuildContext context, {
    required String labelText,
    String? hintText,
  }) {
    return InputDecoration(
      labelText: labelText,
      hintText: hintText,
      helperMaxLines: 3,
      errorMaxLines: 3,
    );
  }

  Widget _buildLoginForm(BuildContext context, {required bool compact}) {
    final tokens = context.appThemeTokens;
    final statusChild = _errorMessage != null
        ? SettingsNotice(
            key: const ValueKey('login-error-message'),
            message: _errorMessage!,
            tone: SettingsNoticeTone.danger,
          )
        : _connectionMessage != null
        ? SettingsNotice(
            key: const ValueKey('login-connection-message'),
            message: _connectionMessage!,
            tone: SettingsNoticeTone.success,
          )
        : const SizedBox.shrink(key: ValueKey('login-no-message'));

    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (!widget.settingsFlow) ...[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 42,
                  height: 42,
                  decoration: BoxDecoration(
                    color: tokens.primarySoft,
                    borderRadius: AppSettingsStyle.controlRadius,
                  ),
                  child: Icon(
                    Icons.hub_rounded,
                    color: tokens.primary,
                    size: 22,
                  ),
                ),
                const SizedBox(width: AppLayoutTokens.spaceMd),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        context.tr('连接网关'),
                        style: Theme.of(context).textTheme.titleLarge,
                      ),
                      const SizedBox(height: AppLayoutTokens.spaceXs),
                      Text(
                        context.tr('支持局域网、HTTPS 域名和 Relay 地址。'),
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.textMuted,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: AppLayoutTokens.spaceXl),
          ],
          TextFormField(
            controller: _gatewayAddressController,
            decoration:
                _loginInputDecoration(
                  context,
                  labelText: context.tr('Gateway 地址'),
                  hintText: 'http://192.168.1.10:8787',
                ).copyWith(
                  helperText: context.tr('支持域名、局域网 IP 和 Relay 地址。'),
                  counterText: '',
                ),
            keyboardType: TextInputType.url,
            textInputAction: TextInputAction.next,
            maxLength: GatewayEndpoint.maxUserInputLength,
            onChanged: (_) => _scheduleCaptchaReload(),
            validator: (value) {
              final address = value?.trim() ?? '';
              if (address.isEmpty) {
                return context.tr('请输入 Gateway 地址');
              }
              try {
                GatewayEndpoint.normalizeUserInput(address);
                return null;
              } on FormatException catch (error) {
                return error.message;
              }
            },
          ),
          const SizedBox(height: AppLayoutTokens.spaceSm),
          Align(
            alignment: Alignment.centerRight,
            child: Wrap(
              alignment: WrapAlignment.end,
              spacing: AppLayoutTokens.spaceSm,
              runSpacing: AppLayoutTokens.spaceSm,
              children: [
                OutlinedButton.icon(
                  onPressed: (_submitting || _checkingConnection)
                      ? null
                      : _scanGatewayConnection,
                  icon: const Icon(Icons.qr_code_scanner_rounded),
                  label: Text(context.tr('扫码登录')),
                ),
                OutlinedButton.icon(
                  onPressed: (_submitting || _checkingConnection)
                      ? null
                      : _checkConnection,
                  icon: _checkingConnection
                      ? const SizedBox.square(
                          dimension: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.health_and_safety_rounded),
                  label: Text(
                    _checkingConnection
                        ? context.tr('检查中...')
                        : context.tr('连接自检'),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: AppLayoutTokens.spaceXl),
          TextFormField(
            controller: _usernameController,
            decoration: _loginInputDecoration(
              context,
              labelText: context.tr('账号'),
            ),
            textInputAction: TextInputAction.next,
            validator: (value) => value == null || value.trim().isEmpty
                ? context.tr('请输入账号')
                : null,
          ),
          const SizedBox(height: AppLayoutTokens.spaceMd),
          TextFormField(
            controller: _passwordController,
            decoration: _loginInputDecoration(
              context,
              labelText: context.tr('密码'),
            ),
            obscureText: true,
            textInputAction: TextInputAction.next,
            validator: (value) => value == null || value.trim().isEmpty
                ? context.tr('请输入密码')
                : null,
          ),
          const SizedBox(height: AppLayoutTokens.spaceMd),
          CaptchaChallengePanel(
            challenge: _captchaChallenge,
            controller: _captchaController,
            loading: _loadingCaptcha,
            enabled: !_submitting,
            onRefresh: () => _refreshCaptchaNow(),
            onSubmitted: (_) {
              if (!_submitting) {
                unawaited(_submit());
              }
            },
          ),
          AnimatedSize(
            duration: AppMotion.resolve(context, AppMotion.standard),
            curve: AppMotion.stateCurve,
            alignment: Alignment.topCenter,
            child: Padding(
              padding: EdgeInsets.only(
                top: _errorMessage != null || _connectionMessage != null
                    ? AppLayoutTokens.spaceLg
                    : 0,
              ),
              child: AppMotionSwitcher(
                duration: AppMotion.standard,
                child: statusChild,
              ),
            ),
          ),
          const SizedBox(height: AppLayoutTokens.spaceXl),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: (_submitting || _loadingCaptcha) ? null : _submit,
              child: AnimatedSwitcher(
                duration: AppMotion.resolve(context, AppMotion.fast),
                child: _submitting
                    ? Row(
                        key: const ValueKey('login-submitting'),
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const SizedBox.square(
                            dimension: 17,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          ),
                          const SizedBox(width: AppLayoutTokens.spaceSm),
                          Flexible(child: Text(context.tr('登录中...'))),
                        ],
                      )
                    : Row(
                        key: const ValueKey('login-ready'),
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Flexible(child: Text(context.tr('登录并进入'))),
                          const SizedBox(width: AppLayoutTokens.spaceSm),
                          const Icon(Icons.arrow_forward_rounded, size: 18),
                        ],
                      ),
              ),
            ),
          ),
          if (!widget.settingsFlow) ...[
            const SizedBox(height: AppLayoutTokens.spaceMd),
            Center(
              child: Text(
                context.tr('登录后可查看任务状态并继续会话。'),
                textAlign: TextAlign.center,
                style: Theme.of(
                  context,
                ).textTheme.bodySmall?.copyWith(color: tokens.textMuted),
              ),
            ),
          ],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final compact = MediaQuery.sizeOf(context).width <= 380;
    return SettingsScaffold(
      appBar: widget.settingsFlow
          ? AppFloatingAppBar(title: Text(context.tr('手动登录 Gateway')))
          : null,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: widget.settingsFlow
                ? EdgeInsets.fromLTRB(
                    compact ? 16 : 20,
                    compact ? 12 : 20,
                    compact ? 16 : 20,
                    compact ? 16 : 24,
                  )
                : EdgeInsets.fromLTRB(
                    compact ? 16 : 24,
                    compact ? 8 : 18,
                    compact ? 16 : 24,
                    compact ? 20 : 32,
                  ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                maxWidth: AppLayoutTokens.contentMaxWidth,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (widget.settingsFlow) ...[
                    SettingsSectionLabel(context.tr('网关连接')),
                    SettingsNotice(
                      message: context.tr('输入 Gateway 地址和账号信息，连接后即可进入任务列表。'),
                    ),
                    const SizedBox(height: AppLayoutTokens.spaceLg),
                  ] else
                    LoginHero(compact: compact),
                  if (!widget.settingsFlow)
                    const SizedBox(height: AppLayoutTokens.spaceSm),
                  LoginSurface(
                    compact: compact || widget.settingsFlow,
                    child: _buildLoginForm(context, compact: compact),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
