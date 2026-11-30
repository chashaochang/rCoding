import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../models/agent_provider_config.dart';
import '../models/auth_config.dart';
import '../services/gateway_api.dart';
import '../services/gateway_api_exception.dart';

class CodexProviderImportScreen extends StatefulWidget {
  const CodexProviderImportScreen({
    super.key,
    required this.api,
    required this.config,
  });
  final GatewayApi api;
  final AuthConfig config;
  @override
  State<CodexProviderImportScreen> createState() => _CodexProviderImportState();
}

class _CodexProviderImportState extends State<CodexProviderImportScreen> {
  final _text = TextEditingController();
  bool _paste = false, _busy = false, _saving = false;
  List<Map<String, dynamic>> _rows = [];
  Map<String, dynamic>? _selected;
  String? _message;

  @override
  void initState() {
    super.initState();
    _request();
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _reset() {
    _rows = [];
    _selected = null;
    _message = null;
  }

  Future<void> _request({bool confirm = false}) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _saving = confirm;
      _message = null;
    });
    try {
      final result = await widget.api.codexProviderImport(
        widget.config,
        toml: _paste ? _text.text : null,
        key: confirm ? _selected!['key'] as String : null,
        revision: confirm ? _selected!['revision'] as String : null,
      );
      if (!mounted) return;
      if (confirm) {
        Navigator.of(context).pop(
          AgentProviderConfigModel.fromJson(
            result['config'] as Map<String, dynamic>,
          ),
        );
        return;
      }
      setState(() {
        _rows = (result['candidates'] as List).cast<Map<String, dynamic>>();
        _selected = _rows.where((r) => r['reason'] == '').firstOrNull;
        if (_rows.isEmpty) _message = '未发现自定义 Provider';
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _reset();
          _message = e is GatewayApiException ? e.message : context.tr('导入 Provider 失败');
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _busy = false;
          _saving = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_saving,
    child: Scaffold(
      appBar: AppBar(title: Text(context.tr('从 Codex 导入'))),
      body: SafeArea(
        top: false,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
          SegmentedButton<bool>(
            segments: [
              ButtonSegment(
                value: false,
                label: Text(context.tr('Gateway 主机')),
              ),
              ButtonSegment(value: true, label: Text(context.tr('粘贴配置片段'))),
            ],
            selected: {_paste},
            onSelectionChanged: _busy
                ? null
                : (v) {
                    setState(() {
                      _paste = v.first;
                      _reset();
                    });
                    if (!_paste) _request();
                  },
          ),
          if (_paste)
            TextField(
              controller: _text,
              enabled: !_busy,
              minLines: 3,
              maxLines: 7,
              decoration: InputDecoration(
                labelText: context.tr('粘贴已移除密钥的 TOML 片段'),
              ),
              onChanged: (_) => setState(_reset),
            ),
          TextButton.icon(
            onPressed: _busy ? null : () => _request(),
            icon: const Icon(Icons.refresh),
            label: Text(context.tr('预览配置')),
          ),
          if (_busy) const LinearProgressIndicator(),
          for (final r in _rows)
            ListTile(
              selected: identical(r, _selected),
              enabled: !_busy && r['reason'] == '',
              leading: Icon(
                identical(r, _selected)
                    ? Icons.radio_button_checked
                    : Icons.radio_button_unchecked,
              ),
              title: Text(
                '${r['displayName']}${r['active'] == true ? ' (${context.tr('当前')})' : ''}',
              ),
              subtitle: Text(
                [
                  r['baseUrl'],
                  r['model'],
                  if (r['key'] != r['target'])
                    '${context.tr('另存为')} ${r['target']}',
                  if (r['reason'] != '')
                    r['reason']
                  else
                    context.tr(
                      r['hasKey'] == true ? '同时导入此服务的密钥' : '未导入密钥，可在导入后填写',
                    ),
                ].where((v) => v != '').join('\n'),
              ),
              onTap: () => setState(() => _selected = r),
            ),
          if (_message != null) Text(context.tr(_message!)),
          FilledButton(
            onPressed: _busy || _selected == null
                ? null
                : () => _request(confirm: true),
            child: Text(context.tr('确认导入')),
          ),
        ],
        ),
      ),
    ),
  );
}
