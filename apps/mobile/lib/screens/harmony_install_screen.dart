import 'dart:async';
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../l10n/app_text.dart';
import '../services/harmony_install_service.dart';
import '../widgets/harmony_debug_certificate_dialog.dart';
import '../widgets/harmony_self_update_dialog.dart';

class HarmonyInstallScreen extends StatefulWidget {
  const HarmonyInstallScreen({
    super.key,
    this.file,
    this.fileName,
    this.service,
  });
  final File? file;
  final String? fileName;
  final HarmonyInstallService? service;

  @override
  State<HarmonyInstallScreen> createState() => _HarmonyInstallScreenState();
}

class _HarmonyInstallScreenState extends State<HarmonyInstallScreen>
    with WidgetsBindingObserver {
  static const _portPreferenceKey = 'harmony_install_wireless_debug_port_v1';
  late final HarmonyInstallService _service =
      widget.service ?? HarmonyInstallService.instance;
  final _port = TextEditingController();
  Map<String, dynamic> _state = {};
  Map<String, dynamic>? _package;
  File? _file;
  String _name = '';
  String _error = '';
  bool _working = false;
  bool _polling = false;
  bool _resign = true;
  bool _ready = false;
  bool _autoConnectPending = false;
  bool _automaticConnectionRunning = false;
  bool _confirmingInstall = false;
  bool _initialInspectionPending = false;
  int _selfUpdateDialogId = 0;
  BuildContext? _selfUpdateDialogContext;
  Timer? _timer;

  bool get _busy => _working || _state['busy'] == true;
  String get _phase => _state['phase'] as String? ?? 'idle';
  int? get _enteredPort {
    final port = int.tryParse(_port.text);
    return port != null && port >= 1024 && port <= 65535 ? port : null;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _file = widget.file;
    _name = widget.fileName ?? '';
    _initialInspectionPending = _file != null;
    unawaited(_initialize());
    _timer = Timer.periodic(
      const Duration(seconds: 1),
      (_) => unawaited(_refresh()),
    );
  }

  Future<void> _initialize() async {
    try {
      await _restorePort();
    } catch (_) {
      // 偏好读取失败时仍从原生配置恢复端口，不影响安装包检查。
    }
    if (!mounted) return;
    _ready = true;
    _requestAutoConnect();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _syncSelfUpdateConfirmation();
      // 无线调试授权弹窗也可能触发前后台切换，不能为同一次连接追加重试。
      if (!_busy && !_automaticConnectionRunning && !_confirmingInstall) {
        _requestAutoConnect();
      }
    }
  }

  void _requestAutoConnect() {
    if (!mounted) return;
    _autoConnectPending = true;
    unawaited(_refresh());
  }

  void _maybeAutoConnect() {
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    if (!mounted ||
        !_ready ||
        _busy ||
        _confirmingInstall ||
        ModalRoute.of(context)?.isCurrent == false ||
        (lifecycle != null && lifecycle != AppLifecycleState.resumed)) {
      return;
    }
    if (_initialInspectionPending) {
      _initialInspectionPending = false;
      unawaited(_run(_inspect));
      return;
    }
    if (!_autoConnectPending) return;
    // 每次进入/恢复前台至多尝试一次；状态轮询只负责等待空闲，不循环重试失败端口。
    _autoConnectPending = false;
    final port = _enteredPort;
    if (port == null) return;
    _automaticConnectionRunning = true;
    unawaited(
      _run(() async {
        try {
          await _service.ensureConnected(port);
        } finally {
          _automaticConnectionRunning = false;
        }
      }),
    );
  }

  Future<void> _restorePort() async {
    final preferences = await SharedPreferences.getInstance();
    final savedPort = preferences.getInt(_portPreferenceKey);
    if (!mounted || savedPort == null || _port.text.isNotEmpty) return;
    _port.text = '$savedPort';
  }

  Future<void> _savePort(String value) async {
    final port = int.tryParse(value);
    if (port == null || port < 1024 || port > 65535) return;
    final preferences = await SharedPreferences.getInstance();
    await preferences.setInt(_portPreferenceKey, port);
  }

  @override
  void dispose() {
    _timer?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    if (_selfUpdateDialogContext != null) {
      unawaited(
        _service
            .confirmSelfUpdate(_selfUpdateDialogId, confirmed: false)
            .catchError((Object _) {}),
      );
    }
    _port.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    if (_polling || !mounted) return;
    _polling = true;
    var refreshed = false;
    try {
      final state = await _service.call('state');
      if (mounted) {
        setState(() {
          _state = state;
          if (_port.text.isEmpty && (state['port'] as num? ?? 0) > 0) {
            _port.text = '${state['port']}';
          }
        });
        refreshed = true;
        _syncSelfUpdateConfirmation();
      }
    } catch (error) {
      if (mounted) setState(() => _error = _message(error));
    } finally {
      _polling = false;
      // 读取状态失败时不能凭旧的空闲状态发起连接或文件检查。
      if (refreshed) _maybeAutoConnect();
    }
  }

  String _message(Object error) => error is PlatformException
      ? error.message ?? context.tr('鸿蒙安装操作失败')
      : error.toString().replaceFirst('Exception: ', '');

  Future<void> _run(Future<void> Function() operation) async {
    if (!mounted || _busy) return;
    setState(() {
      _working = true;
      _error = '';
    });
    try {
      await operation();
    } catch (error) {
      if (mounted) setState(() => _error = _message(error));
    } finally {
      if (mounted) setState(() => _working = false);
      await _refresh();
    }
  }

  Future<void> _inspect() async {
    final file = _file;
    if (file == null) return;
    final info = await _service.inspect(file, _name);
    if (mounted) setState(() => _package = info);
  }

  Future<void> _pick() async {
    final result = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['hap', 'app'],
      withData: false,
    );
    if (result == null || !mounted) return;
    final selected = result.files.single;
    if (selected.path == null) {
      throw FormatException(context.tr('无法读取所选文件，请重新选择'));
    }
    setState(() {
      _file = File(selected.path!);
      _name = selected.name;
      _package = null;
    });
    await _inspect();
  }

  Future<void> _install() async {
    if (_file == null || _package == null) return;
    final port = _enteredPort;
    if (port == null) return;
    _confirmingInstall = true;
    try {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(context.tr('确认安装')),
          content: SingleChildScrollView(
            child: Text(
              [
                context
                    .tr('应用：{bundleName}\n版本代码：{versionCode}')
                    .replaceAll('{bundleName}', '${_package!['bundleName']}')
                    .replaceAll('{versionCode}', '${_package!['versionCode']}'),
                if (_resign)
                  context.tr(
                    '将使用当前华为账号申请或复用调试证书，并登记本机设备、申请应用 Profile。私钥只保存在本机。',
                  ),
                context.tr('仅安装你信任的应用。签名不一致时不会自动卸载已有应用。'),
              ].join('\n\n'),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(context.tr('取消')),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(context.tr('确认安装')),
            ),
          ],
        ),
      );
      if (confirmed == true && mounted) {
        _autoConnectPending = false;
        await _run(
          () => _service.install(_file!, _name, resign: _resign, port: port),
        );
      }
    } finally {
      _confirmingInstall = false;
      _maybeAutoConnect();
    }
  }

  void _syncSelfUpdateConfirmation() {
    if (!mounted) return;
    final requestId = (_state['selfUpdateRequestId'] as num?)?.toInt() ?? 0;
    final dialogContext = _selfUpdateDialogContext;
    if (dialogContext != null &&
        dialogContext.mounted &&
        requestId != _selfUpdateDialogId) {
      // 原生取消/超时后关掉提示；迟到的点击不能确认下一次安装。
      _selfUpdateDialogContext = null;
      Navigator.of(dialogContext).pop(false);
    }
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    if (requestId <= 0 ||
        requestId == _selfUpdateDialogId ||
        // 外部文件可能覆盖已有安装页，只由当前页面展示自更新确认。
        ModalRoute.of(context)?.isCurrent == false ||
        (lifecycle != null && lifecycle != AppLifecycleState.resumed)) {
      return;
    }
    _selfUpdateDialogId = requestId;
    unawaited(_confirmSelfUpdate(requestId));
  }

  Future<void> _confirmSelfUpdate(int requestId) async {
    try {
      final confirmed = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (context) {
          _selfUpdateDialogContext = context;
          return const HarmonySelfUpdateDialog();
        },
      );
      _selfUpdateDialogContext = null;
      if (!mounted || _state['selfUpdateRequestId'] != requestId) return;
      await _service.confirmSelfUpdate(requestId, confirmed: confirmed == true);
    } catch (error) {
      if (mounted) setState(() => _error = _message(error));
    } finally {
      await _refresh();
    }
  }

  Future<void> _chooseCertificate() async {
    await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (_) => HarmonyDebugCertificateDialog(
        service: _service,
        selectedId: _state['certificateId'] as String? ?? '',
      ),
    );
    if (mounted) await _refresh();
  }

  Future<void> _acknowledgeCertificateRequest() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(context.tr('核对证书申请结果')),
        content: Text(
          context.tr(
            '请先在华为开发者平台检查调试证书，确认上次请求未创建新证书。若已创建，请取消并稍后重试安装，应用会先查找可复用证书。\n\n仅在确认未创建时继续；本操作不会删除云端证书或本机私钥。',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(context.tr('取消')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(context.tr('已确认未创建')),
          ),
        ],
      ),
    );
    if (confirmed == true && mounted) {
      await _run(() async {
        await _service.call('acknowledgeCertificateRequest', {
          'confirmed': true,
        });
      });
    }
  }

  String get _phaseLabel => AppText.current(switch (_phase) {
    'authorizing' => '请在华为页面完成授权',
    'connecting' => '正在连接本机无线调试',
    'checking' => '正在检查安装包',
    'certificate' => '正在准备证书和设备授权',
    'signing' => '正在本机签名',
    'verifying' => '正在校验签名',
    'awaitingSelfUpdate' => '等待确认更新本应用',
    'installing' => '正在安装并核对版本',
    'success' => '安装完成',
    'cancelled' => '操作已取消',
    'cancelling' => '正在取消，请等待当前操作结束',
    'interrupted' => '上次安装结果待确认',
    'failed' => '操作未完成',
    _ => _working ? '正在处理' : '准备就绪',
  });

  @override
  Widget build(BuildContext context) {
    final account = _state['account'] as String? ?? '';
    final message = _state['message'] as String? ?? '';
    return PopScope(
      canPop: !_busy,
      child: Scaffold(
        appBar: AppBar(title: Text(context.tr('鸿蒙应用安装'))),
        body: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(context.tr('通过本机无线调试安装 HAP / APP；安装包最大 1 GiB。')),
            const SizedBox(height: 20),
            TextField(
              controller: _port,
              enabled: !_busy,
              onChanged: (value) {
                setState(() {});
                unawaited(_savePort(value));
              },
              onSubmitted: (_) => _requestAutoConnect(),
              keyboardType: TextInputType.number,
              inputFormatters: [
                FilteringTextInputFormatter.digitsOnly,
                LengthLimitingTextInputFormatter(5),
              ],
              decoration: InputDecoration(
                labelText: context.tr('无线调试端口'),
                helperText: context.tr('开启无线调试后自动连接上次端口；端口变化时请更新。'),
              ),
            ),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _busy
                  ? null
                  : () {
                      _autoConnectPending = false;
                      unawaited(
                        _run(() async {
                          final port = int.tryParse(_port.text);
                          if (port == null || port < 1024 || port > 65535) {
                            throw FormatException(
                              context.tr('端口须在 1024～65535 之间'),
                            );
                          }
                          await _service.call('connect', {'port': port});
                        }),
                      );
                    },
              child: Text(
                context.tr(_state['connected'] == true ? '重新连接本机' : '连接本机'),
              ),
            ),
            const SizedBox(height: 20),
            Text(
              account.isEmpty
                  ? context.tr('华为开发者账号：未授权')
                  : context
                        .tr('华为账号：{account}（尾号 {accountId}）')
                        .replaceAll('{account}', account)
                        .replaceAll('{accountId}', '${_state['accountId']}'),
            ),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _busy
                  ? null
                  : () => _run(() async {
                      await _service.call(account.isEmpty ? 'login' : 'logout');
                    }),
              child: Text(context.tr(account.isEmpty ? '华为账号授权' : '退出当前授权')),
            ),
            Text(context.tr('账号授权保存在本机并在需要时尝试续期；失效时需重新授权。退出授权不会删除证书。')),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _busy || account.isEmpty
                  ? null
                  : () => _run(_chooseCertificate),
              child: Text(context.tr('选择调试证书')),
            ),
            Text(
              (_state['certificateId'] as String? ?? '').isEmpty
                  ? context.tr('当前证书：自动匹配/申请')
                  : context
                        .tr('当前证书：{name}\nID：{id}')
                        .replaceAll('{name}', '${_state['certificateName']}')
                        .replaceAll('{id}', '${_state['certificateId']}'),
            ),
            const SizedBox(height: 20),
            OutlinedButton.icon(
              onPressed: _busy ? null : () => _run(_pick),
              icon: const Icon(Icons.folder_open),
              label: Text(context.tr('选择安装包')),
            ),
            if (_name.isNotEmpty) Text(_name),
            if (_package != null)
              Text('${_package!['bundleName']} · ${_package!['versionCode']}'),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(context.tr('安装前重新签名')),
              subtitle: Text(context.tr('使用当前华为开发者账号授权本机安装')),
              value: _resign,
              onChanged: _busy
                  ? null
                  : (value) => setState(() => _resign = value),
            ),
            FilledButton(
              onPressed:
                  _busy ||
                      _package == null ||
                      (_resign && account.isEmpty) ||
                      _enteredPort == null
                  ? null
                  : _install,
              child: Text(context.tr('安装到本机')),
            ),
            const SizedBox(height: 16),
            if (_busy) const LinearProgressIndicator(),
            const SizedBox(height: 8),
            Text(_phaseLabel),
            if (message.isNotEmpty && message != _error) Text(message),
            if (_error.isNotEmpty)
              Text(
                _error,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            if (!_busy &&
                account.isNotEmpty &&
                (_error + message).contains('证书申请结果尚未确认'))
              TextButton(
                onPressed: _acknowledgeCertificateRequest,
                child: Text(context.tr('我已核对证书申请结果')),
              ),
            if (_busy && _phase != 'installing')
              TextButton(
                onPressed: () async {
                  try {
                    await _service.cancel();
                  } catch (error) {
                    if (mounted) setState(() => _error = _message(error));
                  }
                },
                child: Text(context.tr('取消操作')),
              ),
          ],
        ),
      ),
    );
  }
}
