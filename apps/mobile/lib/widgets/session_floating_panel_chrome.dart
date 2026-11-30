import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_theme_tokens.dart';
import '../theme/app_floating_style.dart';
import '../theme/app_layout_tokens.dart';

enum SessionPixelStatus {
  pending,
  running,
  interrupted,
  completed,
  failed,
  waiting,
}

class SessionFloatingPanelFrame extends StatelessWidget {
  const SessionFloatingPanelFrame({
    super.key,
    required this.width,
    required this.child,
    this.onTap,
  });

  final double width;
  final Widget child;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final content = SizedBox(
      width: width,
      child: DecoratedBox(
        decoration: AppFloatingStyle.panel(tokens),
        child: child,
      ),
    );

    if (onTap == null) {
      return Material(color: Colors.transparent, child: content);
    }

    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: AppLayoutTokens.panelRadius,
        onTap: onTap,
        child: content,
      ),
    );
  }
}

class SessionPixelStatusIcon extends StatefulWidget {
  const SessionPixelStatusIcon({
    super.key,
    required this.status,
    this.size = 20,
  });

  final SessionPixelStatus status;
  final double size;

  @override
  State<SessionPixelStatusIcon> createState() => _SessionPixelStatusIconState();
}

class _SessionPixelStatusIconState extends State<SessionPixelStatusIcon>
    with SingleTickerProviderStateMixin {
  late final AnimationController _progressController;

  @override
  void initState() {
    super.initState();
    _progressController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1100),
    );
    if (widget.status == SessionPixelStatus.running) {
      _progressController.repeat();
    }
  }

  @override
  void didUpdateWidget(covariant SessionPixelStatusIcon oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.status == SessionPixelStatus.running) {
      if (!_progressController.isAnimating) {
        _progressController.repeat();
      }
    } else {
      _progressController.stop();
    }
  }

  @override
  void dispose() {
    _progressController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final icon = CustomPaint(
      painter: _SessionPixelStatusPainter(
        status: widget.status,
        tokens: context.appThemeTokens,
      ),
      child: SizedBox.square(dimension: widget.size),
    );

    if (widget.status != SessionPixelStatus.running) {
      return icon;
    }

    return RotationTransition(turns: _progressController, child: icon);
  }
}

class SessionPixelAvatarStack extends StatelessWidget {
  const SessionPixelAvatarStack({
    super.key,
    required this.seeds,
    this.size = 24,
    this.overlap = 10,
  });

  final List<String> seeds;
  final double size;
  final double overlap;

  @override
  Widget build(BuildContext context) {
    final visibleSeeds = seeds.take(3).toList(growable: false);
    final width = math.max(
      size,
      size + math.max(0, visibleSeeds.length - 1) * (size - overlap),
    );

    return SizedBox(
      width: width,
      height: size,
      child: Stack(
        children: [
          for (var index = 0; index < visibleSeeds.length; index += 1)
            Positioned(
              left: index * (size - overlap),
              child: SessionPixelSeedAvatar(
                seed: visibleSeeds[index],
                size: size,
              ),
            ),
        ],
      ),
    );
  }
}

class SessionPixelSeedAvatar extends StatelessWidget {
  const SessionPixelSeedAvatar({super.key, required this.seed, this.size = 24});

  final String seed;
  final double size;

  @override
  Widget build(BuildContext context) {
    return CustomPaint(
      painter: _SessionPixelAvatarPainter(
        seed: seed,
        outline: context.appThemeTokens.surface,
      ),
      child: SizedBox.square(dimension: size),
    );
  }
}

class _SessionPixelStatusPainter extends CustomPainter {
  const _SessionPixelStatusPainter({
    required this.status,
    required this.tokens,
  });

  final SessionPixelStatus status;
  final AppThemeTokens tokens;

  @override
  void paint(Canvas canvas, Size size) {
    final color = switch (status) {
      SessionPixelStatus.completed => tokens.success,
      SessionPixelStatus.failed => tokens.danger,
      SessionPixelStatus.interrupted => tokens.warning,
      SessionPixelStatus.waiting => tokens.warning,
      SessionPixelStatus.running => tokens.primary,
      SessionPixelStatus.pending => tokens.textMuted,
    };
    final grid = 7;
    final cell = size.shortestSide / grid;
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.fill
      ..isAntiAlias = false;

    if (status == SessionPixelStatus.completed) {
      for (var y = 1; y <= 5; y += 1) {
        for (var x = 1; x <= 5; x += 1) {
          _drawCell(canvas, paint, x, y, cell);
        }
      }
      paint.color = tokens.surface;
      for (final point in const [
        Offset(2, 3),
        Offset(3, 4),
        Offset(4, 3),
        Offset(5, 2),
      ]) {
        _drawCell(canvas, paint, point.dx.toInt(), point.dy.toInt(), cell);
      }
      return;
    }

    if (status == SessionPixelStatus.failed) {
      for (var y = 1; y <= 5; y += 1) {
        for (var x = 1; x <= 5; x += 1) {
          _drawCell(canvas, paint, x, y, cell);
        }
      }
      paint.color = tokens.surface;
      for (final point in const [
        Offset(2, 2),
        Offset(4, 2),
        Offset(3, 3),
        Offset(2, 4),
        Offset(4, 4),
      ]) {
        _drawCell(canvas, paint, point.dx.toInt(), point.dy.toInt(), cell);
      }
      return;
    }

    if (status == SessionPixelStatus.interrupted) {
      for (var y = 1; y <= 5; y += 1) {
        for (var x = 1; x <= 5; x += 1) {
          _drawCell(canvas, paint, x, y, cell);
        }
      }
      paint.color = tokens.surface;
      for (final point in const [
        Offset(2, 2),
        Offset(4, 2),
        Offset(2, 3),
        Offset(4, 3),
        Offset(2, 4),
        Offset(4, 4),
      ]) {
        _drawCell(canvas, paint, point.dx.toInt(), point.dy.toInt(), cell);
      }
      return;
    }

    final ring = const [
      Offset(2, 1),
      Offset(3, 1),
      Offset(4, 1),
      Offset(1, 2),
      Offset(5, 2),
      Offset(1, 3),
      Offset(5, 3),
      Offset(1, 4),
      Offset(5, 4),
      Offset(2, 5),
      Offset(3, 5),
      Offset(4, 5),
    ];
    for (final point in ring) {
      _drawCell(canvas, paint, point.dx.toInt(), point.dy.toInt(), cell);
    }

    if (status == SessionPixelStatus.running) {
      paint.color = tokens.accent;
      for (final point in const [Offset(4, 1), Offset(5, 2), Offset(5, 3)]) {
        _drawCell(canvas, paint, point.dx.toInt(), point.dy.toInt(), cell);
      }
    }

    if (status == SessionPixelStatus.waiting) {
      _drawCell(canvas, paint, 3, 2, cell);
      _drawCell(canvas, paint, 3, 3, cell);
      _drawCell(canvas, paint, 3, 5, cell);
    }
  }

  void _drawCell(Canvas canvas, Paint paint, int x, int y, double cell) {
    canvas.drawRect(
      Rect.fromLTWH(x * cell + 0.5, y * cell + 0.5, cell - 1, cell - 1),
      paint,
    );
  }

  @override
  bool shouldRepaint(covariant _SessionPixelStatusPainter oldDelegate) {
    return oldDelegate.status != status || oldDelegate.tokens != tokens;
  }
}

class _SessionPixelAvatarPainter extends CustomPainter {
  const _SessionPixelAvatarPainter({required this.seed, required this.outline});

  final String seed;
  final Color outline;

  static const List<Color> _palette = [
    Color(0xFF2F80ED),
    Color(0xFF00A878),
    Color(0xFFE05A47),
    Color(0xFF7C5CFF),
    Color(0xFFCB7A00),
    Color(0xFF0089A7),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final hash = _hash(seed);
    final baseColor = _palette[hash.abs() % _palette.length];
    final cellSize = size.shortestSide / 5;
    final outlinePaint = Paint()
      ..color = outline
      ..style = PaintingStyle.fill
      ..isAntiAlias = false;

    canvas.drawRRect(
      RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(5)),
      outlinePaint,
    );

    for (var y = 0; y < 5; y += 1) {
      for (var x = 0; x < 3; x += 1) {
        final bitIndex = y * 3 + x;
        final isFilled = ((hash >> bitIndex) & 1) == 1 || (x == 1 && y == 2);
        if (!isFilled) {
          continue;
        }

        final shade = 0.78 + ((bitIndex + hash) % 4) * 0.06;
        final paint = Paint()
          ..color = Color.lerp(Colors.black, baseColor, shade.clamp(0.0, 1.0))!
          ..style = PaintingStyle.fill
          ..isAntiAlias = false;
        final mirroredX = 4 - x;
        _drawCell(canvas, paint, x, y, cellSize);
        if (mirroredX != x) {
          _drawCell(canvas, paint, mirroredX, y, cellSize);
        }
      }
    }
  }

  void _drawCell(Canvas canvas, Paint paint, int x, int y, double cellSize) {
    final rect = Rect.fromLTWH(
      x * cellSize + 1,
      y * cellSize + 1,
      cellSize - 1.5,
      cellSize - 1.5,
    );
    canvas.drawRect(rect, paint);
  }

  int _hash(String input) {
    var hash = 0x811c9dc5;
    for (final codeUnit in input.codeUnits) {
      hash ^= codeUnit;
      hash = (hash * 0x01000193) & 0x7fffffff;
    }
    return hash;
  }

  @override
  bool shouldRepaint(covariant _SessionPixelAvatarPainter oldDelegate) {
    return oldDelegate.seed != seed || oldDelegate.outline != outline;
  }
}
