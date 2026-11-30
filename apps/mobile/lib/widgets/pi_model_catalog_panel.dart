import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/pi_model_metadata.dart';

class PiModelCatalogPanel extends StatefulWidget {
  const PiModelCatalogPanel({
    super.key,
    required this.onLookup,
    required this.readDraft,
    required this.applyDraft,
    this.actions = const [],
  });
  final Future<PiModelMetadata> Function() onLookup;
  final Map<String, dynamic> Function() readDraft;
  final ValueChanged<Map<String, dynamic>> applyDraft;
  final List<Widget> actions;

  @override
  State<PiModelCatalogPanel> createState() => _PiModelCatalogPanelState();
}

class _PiModelCatalogPanelState extends State<PiModelCatalogPanel> {
  bool _busy = false;
  List<PiMetadataChange> _changes = [];
  String? _message;

  Future<void> _fill() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final result = await widget.onLookup();
      if (!mounted) return;
      final filled = fillPiModelMetadata(widget.readDraft(), result.preset);
      widget.applyDraft(filled.draft);
      final recommendation = result.recommendation;
      final match = switch (recommendation['metadataMethod']) {
        'provider' => '提供方匹配',
        'base-url' => '接口域名匹配',
        'consensus' => '型号精确匹配',
        _ => '未找到精确型号',
      };
      final parts = [
        result.source,
        AppText.current(match),
        if (recommendation['matchedProviderName'] is String)
          recommendation['matchedProviderName'] as String,
        filled.changes.isEmpty
            ? AppText.current('已有设置已保留')
            : '${AppText.current('已填空字段')}: ${filled.changes.length}',
        if (result.price['status'] != 'reliable')
          AppText.current('价格依据不足，未填价格')
        else if (result.price['method'] == 'consensus')
          '${AppText.current('价格来源一致')}: ${result.price['support']}/${result.price['total']}'
        else if (result.price['providerName'] is String)
          '${AppText.current('价格来源')}: ${result.price['providerName']}',
        if (filled.limitConflict) AppText.current('推荐额度冲突，已保留现有设置'),
        if (result.stale) AppText.current('使用较早的缓存资料'),
        if (result.fetchedAt != null) _formatFetchedAt(result.fetchedAt!),
      ];
      setState(() {
        _changes = {
          for (final change in [..._changes, ...filled.changes])
            change.path: change,
        }.values.toList();
        _message = parts.join(' · ');
      });
    } catch (_) {
      if (mounted) {
        setState(() => _message = AppText.current('模型资料暂不可用，请稍后重试或手动填写。'));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _formatFetchedAt(DateTime date) {
    final local = date.toLocal();
    final formatter = MaterialLocalizations.of(context);
    return '${formatter.formatCompactDate(local)} ${formatter.formatTimeOfDay(TimeOfDay.fromDateTime(local))}';
  }

  void _undo() {
    if (_busy) return;
    widget.applyDraft(undoPiModelMetadata(widget.readDraft(), _changes));
    setState(() {
      _changes = [];
      _message = AppText.current('已撤销本次填充，保留后续手动修改。');
    });
  }

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Wrap(
        spacing: 4,
        children: [
          TextButton.icon(
            key: const ValueKey('pi-model-autofill'),
            onPressed: _busy ? null : _fill,
            icon: const Icon(Icons.auto_fix_high_rounded, size: 18),
            label: Text(AppText.current(_busy ? '查询中...' : '自动填充')),
          ),
          if (_changes.isNotEmpty)
            TextButton(
              key: const ValueKey('pi-model-autofill-undo'),
              onPressed: _busy ? null : _undo,
              child: Text(AppText.current('撤销填充')),
            ),
          ...widget.actions,
        ],
      ),
      Semantics(
        liveRegion: true,
        child: Text(
          _message ?? AppText.current('只填写空字段，保存后生效。'),
          key: const ValueKey('pi-model-catalog-status'),
          style: Theme.of(context).textTheme.bodySmall,
        ),
      ),
      const SizedBox(height: 6),
    ],
  );
}
