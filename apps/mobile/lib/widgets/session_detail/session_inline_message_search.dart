import 'dart:async';

import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/session_message_search_hit.dart';
import '../app_toast.dart';

class SessionInlineMessageSearch extends StatefulWidget {
  const SessionInlineMessageSearch({
    super.key,
    required this.search,
    required this.syncOlder,
    required this.hasMoreOlder,
    required this.onSelected,
    required this.onClose,
  });

  final Future<List<SessionMessageSearchHit>> Function(String query) search;
  final Future<bool> Function() syncOlder;
  final bool hasMoreOlder;
  final Future<void> Function(SessionMessageSearchHit hit) onSelected;
  final VoidCallback onClose;

  @override
  State<SessionInlineMessageSearch> createState() =>
      _SessionInlineMessageSearchState();
}

class _SessionInlineMessageSearchState
    extends State<SessionInlineMessageSearch> {
  static const Duration _searchDebounce = Duration(milliseconds: 250);

  final TextEditingController _controller = TextEditingController();
  final FocusNode _focusNode = FocusNode();
  Timer? _searchTimer;
  List<SessionMessageSearchHit> _results = const [];
  int _selectedIndex = -1;
  int _searchRequestId = 0;
  bool _searching = false;
  bool _syncingOlder = false;
  late bool _hasMoreOlder;

  @override
  void initState() {
    super.initState();
    _hasMoreOlder = widget.hasMoreOlder;
  }

  @override
  void didUpdateWidget(covariant SessionInlineMessageSearch oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.hasMoreOlder != widget.hasMoreOlder) {
      _hasMoreOlder = widget.hasMoreOlder;
    }
  }

  @override
  void dispose() {
    _searchTimer?.cancel();
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  void _scheduleSearch() {
    _searchTimer?.cancel();
    _searchTimer = Timer(_searchDebounce, _runSearch);
    setState(() {});
  }

  Future<void> _runSearch() async {
    _searchTimer?.cancel();
    final query = _controller.text.trim();
    final requestId = ++_searchRequestId;
    if (query.isEmpty) {
      if (mounted) {
        setState(() {
          _results = const [];
          _selectedIndex = -1;
          _searching = false;
        });
      }
      return;
    }

    setState(() {
      _searching = true;
    });
    try {
      final results = await widget.search(query);
      if (!mounted ||
          requestId != _searchRequestId ||
          query != _controller.text.trim()) {
        return;
      }
      setState(() {
        _results = results;
        _selectedIndex = results.isEmpty ? -1 : 0;
        _searching = false;
      });
      if (results.isNotEmpty) {
        unawaited(widget.onSelected(results.first));
      }
    } catch (_) {
      if (!mounted || requestId != _searchRequestId) {
        return;
      }
      setState(() {
        _searching = false;
      });
      AppToast.showError(context, context.tr('搜索失败，请重试'));
    }
  }

  void _selectRelative(int delta) {
    if (_results.isEmpty) {
      return;
    }
    final next = (_selectedIndex + delta) % _results.length;
    final normalized = next < 0 ? next + _results.length : next;
    setState(() {
      _selectedIndex = normalized;
    });
    unawaited(widget.onSelected(_results[normalized]));
  }

  Future<void> _syncOlder() async {
    if (_syncingOlder || !_hasMoreOlder) {
      return;
    }
    setState(() {
      _syncingOlder = true;
    });
    try {
      final hasMore = await widget.syncOlder();
      if (!mounted) {
        return;
      }
      setState(() {
        _hasMoreOlder = hasMore;
      });
      await _runSearch();
    } catch (_) {
      if (mounted) {
        AppToast.showError(context, context.tr('加载更早记录失败，请重试'));
      }
    } finally {
      if (mounted) {
        setState(() {
          _syncingOlder = false;
        });
      }
    }
  }

  void _handleSubmitted(String _) {
    if (_results.isEmpty) {
      unawaited(_runSearch());
      return;
    }
    _selectRelative(1);
  }

  void _close() {
    _searchTimer?.cancel();
    _focusNode.unfocus();
    widget.onClose();
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final hasQuery = _controller.text.trim().isNotEmpty;
    final countText = _selectedIndex < 0
        ? '0/${_results.length}'
        : '${_selectedIndex + 1}/${_results.length}';
    return Row(
      children: [
        Expanded(
          child: TextField(
            controller: _controller,
            focusNode: _focusNode,
            autofocus: true,
            textInputAction: TextInputAction.search,
            maxLines: 1,
            style: Theme.of(context).textTheme.bodyMedium,
            onChanged: (_) => _scheduleSearch(),
            onSubmitted: _handleSubmitted,
            decoration: InputDecoration(
              hintText: context.tr('输入关键词搜索消息'),
              filled: false,
              fillColor: Colors.transparent,
              prefixIcon: const Icon(Icons.search_rounded, size: 19),
              prefixIconConstraints: const BoxConstraints(minWidth: 38),
              isDense: true,
              contentPadding: const EdgeInsets.symmetric(
                horizontal: 10,
                vertical: 9,
              ),
              // 搜索栏外层已经提供胶囊背景，输入区保持透明避免嵌套小方框。
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
            ),
          ),
        ),
        const SizedBox(width: 4),
        SizedBox(
          width: 40,
          child: Text(
            _searching ? '...' : countText,
            maxLines: 1,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.labelMedium?.copyWith(
              color: colorScheme.onSurfaceVariant,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ),
        _SearchIconButton(
          tooltip: context.tr('上一条结果'),
          onPressed: _results.isEmpty ? null : () => _selectRelative(-1),
          icon: _searching
              ? const SizedBox.square(
                  dimension: 15,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Icon(Icons.keyboard_arrow_up_rounded),
        ),
        _SearchIconButton(
          tooltip: context.tr('下一条结果'),
          onPressed: _results.isEmpty ? null : () => _selectRelative(1),
          icon: const Icon(Icons.keyboard_arrow_down_rounded),
        ),
        if (hasQuery && _hasMoreOlder)
          _SearchIconButton(
            tooltip: context.tr('继续搜索更早记录'),
            onPressed: _syncingOlder ? null : () => unawaited(_syncOlder()),
            icon: _syncingOlder
                ? const SizedBox.square(
                    dimension: 15,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.history_rounded),
          ),
        _SearchIconButton(
          tooltip: context.tr('关闭'),
          onPressed: _close,
          icon: const Icon(Icons.close_rounded),
        ),
      ],
    );
  }
}

class _SearchIconButton extends StatelessWidget {
  const _SearchIconButton({
    required this.tooltip,
    required this.onPressed,
    required this.icon,
  });

  final String tooltip;
  final VoidCallback? onPressed;
  final Widget icon;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      tooltip: tooltip,
      onPressed: onPressed,
      icon: icon,
      padding: EdgeInsets.zero,
      constraints: const BoxConstraints.tightFor(width: 40, height: 40),
      visualDensity: VisualDensity.standard,
    );
  }
}
