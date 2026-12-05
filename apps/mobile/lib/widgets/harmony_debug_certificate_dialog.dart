import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../services/harmony_install_service.dart';

/// 只加载用户主动打开/刷新的列表，不用页面状态轮询重复请求 AGC。
class HarmonyDebugCertificateDialog extends StatefulWidget {
  const HarmonyDebugCertificateDialog({
    super.key,
    required this.service,
    required this.selectedId,
  });

  final HarmonyInstallService service;
  final String selectedId;

  @override
  State<HarmonyDebugCertificateDialog> createState() =>
      _HarmonyDebugCertificateDialogState();
}

class _HarmonyDebugCertificateDialogState
    extends State<HarmonyDebugCertificateDialog> {
  List<HarmonyDebugCertificate> _certificates = const [];
  bool _loading = true;
  bool _selecting = false;
  String _deletingId = '';
  late String _selectedId;
  String _error = '';
  String _notice = '';
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    _selectedId = widget.selectedId;
    _refresh();
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _showError(Object error) {
    if (!mounted) return;
    setState(() => _error = _message(error));
    // 选择时用户可能已滚到列表底部，失败原因应重新出现在可见区域。
    if (_scroll.hasClients) {
      _scroll.animateTo(
        0,
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
      );
    }
  }

  String _message(Object error) => error is PlatformException
      ? error.message ?? context.tr('调试证书操作失败')
      : error.toString().replaceFirst(
          RegExp(r'^(FormatException|Exception): '),
          '',
        );

  Future<void> _refresh() async {
    setState(() {
      _loading = true;
      _error = '';
      _notice = '';
    });
    try {
      final certificates = await widget.service.listCertificates();
      if (mounted) setState(() => _certificates = certificates);
    } catch (error) {
      _showError(error);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _select(String id) async {
    setState(() {
      _selecting = true;
      _error = '';
    });
    try {
      // 原生侧核对云端有效期和私钥配对，成功后才保存选择。
      await widget.service.selectCertificate(id);
      if (mounted) {
        _selectedId = id;
        Navigator.pop(context, true);
      }
    } catch (error) {
      _showError(error);
    } finally {
      if (mounted) setState(() => _selecting = false);
    }
  }

  Future<void> _delete(HarmonyDebugCertificate certificate) async {
    final name = certificate.name;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(context.tr('删除调试证书？')),
        content: Text(
          context
              .tr('将从华为开发者平台删除“{name}”（ID：{id}），释放一个调试证书名额。此操作不可撤销，不会删除本机私钥。')
              .replaceAll('{name}', name)
              .replaceAll('{id}', certificate.id),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: Text(context.tr('取消')),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            child: Text(context.tr('删除证书')),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() {
      _deletingId = certificate.id;
      _error = '';
      _notice = '';
    });
    try {
      await widget.service.deleteCertificate(certificate.id);
      if (!mounted) return;
      setState(() {
        _certificates = _certificates
            .where((item) => item.id != certificate.id)
            .toList(growable: false);
        if (_selectedId == certificate.id) _selectedId = '';
        _notice = context.tr('调试证书已删除');
      });
    } catch (error) {
      _showError(error);
    } finally {
      if (mounted) setState(() => _deletingId = '');
    }
  }

  String _expiry(HarmonyDebugCertificate certificate) {
    final date = certificate.expiresAt;
    if (date == null) return context.tr('到期时间：未提供');
    final day =
        '${date.year}-${date.month.toString().padLeft(2, '0')}-'
        '${date.day.toString().padLeft(2, '0')}';
    return context
        .tr(certificate.expired ? '已过期：{date}' : '到期时间：{date}')
        .replaceAll('{date}', day);
  }

  @override
  Widget build(BuildContext context) {
    final busy = _loading || _selecting || _deletingId.isNotEmpty;
    return PopScope(
      canPop: !busy,
      child: AlertDialog(
        title: Text(context.tr('AGC 调试证书')),
        content: SizedBox(
          width: 440,
          height: MediaQuery.sizeOf(context).height * .5,
          // 说明、错误和列表共用滚动区，小屏或大字体下也不会挤掉证书操作。
          child: CustomScrollView(
            controller: _scroll,
            slivers: [
              SliverToBoxAdapter(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(context.tr('请选择与本机私钥配对的调试证书。其他应用或设备生成的证书可能无法使用。')),
                    const SizedBox(height: 8),
                    OutlinedButton(
                      onPressed: busy ? null : () => _select(''),
                      child: Text(
                        context.tr(
                          _selectedId.isEmpty ? '自动匹配/申请（在使用）' : '使用自动匹配/申请',
                        ),
                      ),
                    ),
                    if (busy) const LinearProgressIndicator(),
                    if (_selecting) Text(context.tr('正在核对证书和本机私钥')),
                    if (_error.isNotEmpty)
                      Text(
                        _error,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.error,
                        ),
                      ),
                    if (_notice.isNotEmpty)
                      Text(
                        _notice,
                        style: TextStyle(
                          color: Theme.of(context).colorScheme.primary,
                        ),
                      ),
                    const SizedBox(height: 8),
                  ],
                ),
              ),
              if (_certificates.isEmpty)
                SliverFillRemaining(
                  hasScrollBody: false,
                  child: Center(
                    child: Text(context.tr(_loading ? '正在读取证书' : '暂无调试证书')),
                  ),
                )
              else
                SliverList.separated(
                  itemCount: _certificates.length,
                  separatorBuilder: (_, _) => const Divider(),
                  itemBuilder: (context, index) {
                    final certificate = _certificates[index];
                    final selected = certificate.id == _selectedId;
                    final deleting = certificate.id == _deletingId;
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          certificate.name,
                          style: Theme.of(context).textTheme.titleSmall,
                        ),
                        Text(
                          context
                              .tr('ID：{id}')
                              .replaceAll('{id}', certificate.id),
                        ),
                        Text(_expiry(certificate)),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.end,
                          children: [
                            TextButton(
                              key: ValueKey(
                                'debug-certificate-use-${certificate.id}',
                              ),
                              onPressed: busy || selected || certificate.expired
                                  ? null
                                  : () => _select(certificate.id),
                              child: Text(context.tr(selected ? '在使用' : '使用')),
                            ),
                            IconButton(
                              key: ValueKey(
                                'debug-certificate-delete-${certificate.id}',
                              ),
                              tooltip: context.tr('删除证书'),
                              onPressed: busy || deleting
                                  ? null
                                  : () => _delete(certificate),
                              icon: deleting
                                  ? const SizedBox(
                                      width: 18,
                                      height: 18,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                      ),
                                    )
                                  : const Icon(Icons.delete_outline),
                            ),
                          ],
                        ),
                      ],
                    );
                  },
                ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: busy ? null : _refresh,
            child: Text(context.tr('刷新列表')),
          ),
          TextButton(
            onPressed: busy ? null : () => Navigator.pop(context),
            child: Text(context.tr('关闭')),
          ),
        ],
      ),
    );
  }
}
