import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import 'code_document_view.dart';

typedef HistoricalDiffLoader = Future<Map<String, dynamic>> Function(String ref, int offset);

class HistoricalDiffScope extends InheritedWidget {
  const HistoricalDiffScope({super.key, required this.load, required super.child});
  final HistoricalDiffLoader load;
  @override
  bool updateShouldNotify(HistoricalDiffScope oldWidget) => load != oldWidget.load;
}

/// 单页替换而非无限追加；不完整补丁只按原文阅读，不能猜测红绿行号。
class PiHistoricalDiffPage extends StatefulWidget {
  const PiHistoricalDiffPage({super.key, required this.contentRef, required this.path, required this.load, this.title = '历史补丁', this.isDiff = true, this.completeContentBuilder});
  final String contentRef;
  final String path;
  final HistoricalDiffLoader load;
  final String title;
  final bool isDiff;
  final Widget Function(String text)? completeContentBuilder;
  @override
  State<PiHistoricalDiffPage> createState() => _PiHistoricalDiffPageState();
}

class _PiHistoricalDiffPageState extends State<PiHistoricalDiffPage> {
  Map<String, dynamic>? _page;
  bool _loading = false;
  bool _failed = false;
  int _offset = 0;
  int _requestedOffset = 0;
  final List<int> _previous = [];

  @override
  void initState() { super.initState(); _read(0); }

  Future<bool> _read(int offset) async {
    if (_loading) return false;
    setState(() { _loading = true; _failed = false; _requestedOffset = offset; });
    try {
      final page = await widget.load(widget.contentRef, offset);
      if (page['contentRef'] != widget.contentRef || page['text'] is! String
          || (page['text'] as String).length > 262148
          || page['startByte'] != offset || page['endByte'] is! int
          || (page['endByte'] as int) < offset
          || (page['nextOffset'] != null && (page['nextOffset'] is! int || (page['nextOffset'] as int) <= offset))) {
        throw const FormatException('invalid content page');
      }
      if (!mounted) return false;
      setState(() { _page = page; _offset = offset; });
      return true;
    } catch (_) {
      if (mounted) setState(() { _failed = true; });
      return false;
    } finally { if (mounted) setState(() { _loading = false; }); }
  }

  @override
  Widget build(BuildContext context) {
    final page = _page;
    final omitted = (page?['omittedBytes'] as num? ?? 0) > 0;
    final complete = page != null && _offset == 0 && page['nextOffset'] == null && !omitted;
    return Scaffold(
      appBar: AppBar(title: Text(context.tr(widget.title))),
      body: Column(children: [
        if (_loading) const LinearProgressIndicator(),
        if (omitted) Text(context.tr(widget.isDiff ? '部分历史补丁已回收' : '部分内容已回收')),
        if (page != null && !complete) Text(context.tr(widget.isDiff ? '当前显示补丁原文分页' : '当前显示内容分页')),
        if (_failed) Text(context.tr('加载失败，请重试')),
        Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          TextButton(onPressed: _loading || _previous.isEmpty ? null : () async {
            if (await _read(_previous.last) && mounted) setState(() { _previous.removeLast(); });
          }, child: Text(context.tr('上一页'))),
          if (_failed) TextButton(onPressed: _loading ? null : () async {
            final old = _offset;
            final target = _requestedOffset;
            if (await _read(target) && mounted) {
              setState(() {
                if (target > old) { _previous.add(old); }
                if (target < old && _previous.isNotEmpty) { _previous.removeLast(); }
              });
            }
          }, child: Text(context.tr('重试'))),
          TextButton(onPressed: _loading || page?['nextOffset'] == null || _previous.length >= 4096 ? null : () async {
            final old = _offset;
            if (await _read(page!['nextOffset'] as int) && mounted) setState(() { _previous.add(old); });
          }, child: Text(context.tr('下一页'))),
        ]),
        Expanded(child: page == null ? const SizedBox.shrink()
          : complete && page['endByte'] == page['totalBytes'] && widget.completeContentBuilder != null
          ? SingleChildScrollView(padding: const EdgeInsets.all(16), child: widget.completeContentBuilder!(page['text'] as String))
          : CodeDocumentView(
          key: ValueKey('$_offset-${page['endByte']}'), content: page['text'] as String,
          path: widget.path, isDiff: widget.isDiff && complete,
        )),
      ]),
    );
  }
}
