import 'package:flutter/material.dart';

const _workspacePathEllipsis = '…';

String fitWorkspacePathForWidth({
  required String path,
  required double maxWidth,
  required TextStyle style,
  required TextDirection textDirection,
  TextScaler textScaler = TextScaler.noScaling,
}) {
  if (path.isEmpty || !maxWidth.isFinite) {
    return path;
  }

  double measure(String value) {
    final painter = TextPainter(
      text: TextSpan(text: value, style: style),
      maxLines: 1,
      textDirection: textDirection,
      textScaler: textScaler,
    )..layout();
    final width = painter.width;
    painter.dispose();
    return width;
  }

  if (measure(path) <= maxWidth) {
    return path;
  }

  final codePoints = path.runes.toList(growable: false);
  var lower = 0;
  var upper = codePoints.length;
  var visibleCount = 0;
  // 路径可能很长，二分查找把单次适配控制在对数级文本测量次数。
  while (lower <= upper) {
    final middle = lower + ((upper - lower) ~/ 2);
    final candidate =
        '$_workspacePathEllipsis${String.fromCharCodes(codePoints.skip(codePoints.length - middle))}';
    if (measure(candidate) <= maxWidth) {
      visibleCount = middle;
      lower = middle + 1;
    } else {
      upper = middle - 1;
    }
  }

  return '$_workspacePathEllipsis${String.fromCharCodes(codePoints.skip(codePoints.length - visibleCount))}';
}

class WorkspacePathText extends StatefulWidget {
  const WorkspacePathText({
    super.key,
    required this.path,
    this.style,
    this.emptyLabel = '',
  });

  final String path;
  final TextStyle? style;
  final String emptyLabel;

  @override
  State<WorkspacePathText> createState() => _WorkspacePathTextState();
}

class _WorkspacePathTextState extends State<WorkspacePathText> {
  String? _cachedPath;
  double? _cachedWidth;
  TextStyle? _cachedStyle;
  TextScaler? _cachedTextScaler;
  String? _cachedDisplay;

  String _displayFor({
    required double width,
    required TextStyle style,
    required TextScaler textScaler,
  }) {
    if (_cachedPath == widget.path &&
        _cachedWidth == width &&
        _cachedStyle == style &&
        _cachedTextScaler == textScaler &&
        _cachedDisplay != null) {
      return _cachedDisplay!;
    }

    final display = fitWorkspacePathForWidth(
      path: widget.path,
      maxWidth: width,
      style: style,
      textDirection: TextDirection.ltr,
      textScaler: textScaler,
    );
    _cachedPath = widget.path;
    _cachedWidth = width;
    _cachedStyle = style;
    _cachedTextScaler = textScaler;
    _cachedDisplay = display;
    return display;
  }

  @override
  Widget build(BuildContext context) {
    final path = widget.path.trim();
    final resolvedStyle = DefaultTextStyle.of(
      context,
    ).style.merge(widget.style);
    if (path.isEmpty) {
      return Text(
        widget.emptyLabel,
        key: const ValueKey('workspace-path-display'),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: resolvedStyle,
      );
    }

    final textScaler = MediaQuery.textScalerOf(context);
    return LayoutBuilder(
      builder: (context, constraints) {
        final display = _displayFor(
          width: constraints.maxWidth,
          style: resolvedStyle,
          textScaler: textScaler,
        );
        return Tooltip(
          message: widget.path,
          excludeFromSemantics: true,
          child: Semantics(
            label: widget.path,
            child: ExcludeSemantics(
              child: Text(
                display,
                key: const ValueKey('workspace-path-display'),
                maxLines: 1,
                overflow: TextOverflow.clip,
                softWrap: false,
                textDirection: TextDirection.ltr,
                style: resolvedStyle,
              ),
            ),
          ),
        );
      },
    );
  }
}
