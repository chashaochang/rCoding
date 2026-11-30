import 'package:flutter/material.dart';

import '../theme/app_theme_tokens.dart';

enum SessionConsolePixelKind {
  running,
  waiting,
  failed,
  interrupted,
  completed,
  unknown,
}

SessionConsolePixelKind sessionConsolePixelKind(String? status) {
  final normalized = (status ?? '').trim().toLowerCase().replaceAll('_', '-');
  return switch (normalized) {
    'running' || 'starting' => SessionConsolePixelKind.running,
    'waiting-approval' ||
    'waiting-input' ||
    'pending' => SessionConsolePixelKind.waiting,
    'completed' => SessionConsolePixelKind.completed,
    'failed' => SessionConsolePixelKind.failed,
    'cancelled' || 'interrupted' => SessionConsolePixelKind.interrupted,
    _ => SessionConsolePixelKind.unknown,
  };
}

List<bool> sessionConsolePixelCells(SessionConsolePixelKind kind, String seed) {
  return switch (kind) {
    SessionConsolePixelKind.failed => _cellsFromCoordinates(const [
      (0, 0),
      (4, 0),
      (1, 1),
      (3, 1),
      (2, 2),
      (1, 3),
      (3, 3),
      (0, 4),
      (4, 4),
    ]),
    SessionConsolePixelKind.interrupted => _cellsFromCoordinates(const [
      (1, 0),
      (3, 0),
      (1, 1),
      (3, 1),
      (1, 2),
      (3, 2),
      (1, 3),
      (3, 3),
      (1, 4),
      (3, 4),
    ]),
    SessionConsolePixelKind.completed => List<bool>.filled(25, false),
    _ => _stableMirroredCells(seed),
  };
}

class SessionConsolePixelStatusIndicator extends StatelessWidget {
  const SessionConsolePixelStatusIndicator({
    super.key,
    required this.status,
    required this.seed,
    this.size = 18,
    this.showCompletedAvatar = false,
  });

  final bool showCompletedAvatar;
  final String? status;
  final String seed;
  final double size;

  @override
  Widget build(BuildContext context) {
    final kind = sessionConsolePixelKind(status);
    if (kind == SessionConsolePixelKind.completed) {
      // 悬浮入口始终需要身份图案；列表仍沿用完成后隐藏状态图标的约定。
      return showCompletedAvatar
          ? _SessionConsolePixelShape(
              kind: SessionConsolePixelKind.unknown,
              seed: seed,
              size: size,
            )
          : const SizedBox.shrink();
    }

    if (kind == SessionConsolePixelKind.running) {
      return _RunningSessionConsolePixelStatus(seed: seed, size: size);
    }

    return _SessionConsolePixelShape(kind: kind, seed: seed, size: size);
  }
}

class _RunningSessionConsolePixelStatus extends StatefulWidget {
  const _RunningSessionConsolePixelStatus({
    required this.seed,
    required this.size,
  });

  final String seed;
  final double size;

  @override
  State<_RunningSessionConsolePixelStatus> createState() =>
      _RunningSessionConsolePixelStatusState();
}

class _RunningSessionConsolePixelStatusState
    extends State<_RunningSessionConsolePixelStatus>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1200),
  );

  bool? _animationsDisabled;

  late final Animation<double> _turns = CurvedAnimation(
    parent: _controller,
    curve: const _FourStepEndCurve(),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final animationsDisabled =
        MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    if (_animationsDisabled == animationsDisabled) {
      return;
    }
    _animationsDisabled = animationsDisabled;
    if (animationsDisabled) {
      // 无障碍设置关闭动画时保留像素原始朝向，避免后台继续占用帧调度。
      _controller
        ..stop()
        ..value = 0;
      return;
    }
    _controller.repeat();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return RepaintBoundary(
      key: const ValueKey('session-console-pixel-repaint-boundary'),
      child: RotationTransition(
        turns: _turns,
        child: _SessionConsolePixelShape(
          kind: SessionConsolePixelKind.running,
          seed: widget.seed,
          size: widget.size,
        ),
      ),
    );
  }
}

class _SessionConsolePixelShape extends StatelessWidget {
  const _SessionConsolePixelShape({
    required this.kind,
    required this.seed,
    required this.size,
  });

  final SessionConsolePixelKind kind;
  final String seed;
  final double size;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final color = switch (kind) {
      SessionConsolePixelKind.running => tokens.primary,
      SessionConsolePixelKind.waiting ||
      SessionConsolePixelKind.interrupted => tokens.warning,
      SessionConsolePixelKind.failed => tokens.danger,
      SessionConsolePixelKind.completed ||
      SessionConsolePixelKind.unknown => tokens.textMuted,
    };

    return ExcludeSemantics(
      child: CustomPaint(
        key: const Key('session-console-pixel-status'),
        painter: _SessionConsolePixelPainter(
          cells: sessionConsolePixelCells(kind, seed),
          color: color,
        ),
        child: SizedBox.square(dimension: size),
      ),
    );
  }
}

class _SessionConsolePixelPainter extends CustomPainter {
  const _SessionConsolePixelPainter({required this.cells, required this.color});

  final List<bool> cells;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    const designSize = 18.0;
    const pixelSize = 2.0;
    const pixelStep = 3.0;
    const pixelOffset = 2.0;
    final scale = size.shortestSide / designSize;
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.fill
      ..isAntiAlias = false;

    // 坐标与 Console 的 18px SVG 完全一致，缩放时仍保持 5x5 像素轮廓。
    for (var index = 0; index < cells.length; index += 1) {
      if (!cells[index]) {
        continue;
      }
      final x = pixelOffset + (index % 5) * pixelStep;
      final y = pixelOffset + (index ~/ 5) * pixelStep;
      canvas.drawRect(
        Rect.fromLTWH(
          x * scale,
          y * scale,
          pixelSize * scale,
          pixelSize * scale,
        ),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _SessionConsolePixelPainter oldDelegate) {
    return oldDelegate.color != color || !_sameCells(oldDelegate.cells, cells);
  }
}

class _FourStepEndCurve extends Curve {
  const _FourStepEndCurve();

  @override
  double transformInternal(double t) {
    if (t >= 1) {
      return 1;
    }
    return (t * 4).floor() / 4;
  }
}

List<bool> _stableMirroredCells(String seed) {
  var hash = 0x811c9dc5;
  for (final codeUnit in seed.codeUnits) {
    hash ^= codeUnit;
    hash = (hash * 0x01000193) & 0x7fffffff;
  }

  final cells = List<bool>.filled(25, false);
  for (var y = 0; y < 5; y += 1) {
    for (var x = 0; x < 3; x += 1) {
      final bitIndex = y * 3 + x;
      final filled = ((hash >> bitIndex) & 1) == 1 || (x == 1 && y == 2);
      if (!filled) {
        continue;
      }
      cells[y * 5 + x] = true;
      cells[y * 5 + (4 - x)] = true;
    }
  }
  return cells;
}

List<bool> _cellsFromCoordinates(List<(int, int)> coordinates) {
  final cells = List<bool>.filled(25, false);
  for (final (x, y) in coordinates) {
    cells[y * 5 + x] = true;
  }
  return cells;
}

bool _sameCells(List<bool> left, List<bool> right) {
  if (identical(left, right)) {
    return true;
  }
  if (left.length != right.length) {
    return false;
  }
  for (var index = 0; index < left.length; index += 1) {
    if (left[index] != right[index]) {
      return false;
    }
  }
  return true;
}
