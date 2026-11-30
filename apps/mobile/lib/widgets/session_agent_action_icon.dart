import 'package:flutter/material.dart';

enum SessionAgentActionIconKind { activity, stop, stopAll, completed }

/// 沿用 Console 的18格像素语言，不依赖字体字形。
class SessionAgentActionIcon extends StatelessWidget {
  const SessionAgentActionIcon({super.key, required this.kind});

  final SessionAgentActionIconKind kind;

  @override
  Widget build(BuildContext context) => CustomPaint(
    size: const Size.square(18),
    painter: _AgentActionPainter(kind, IconTheme.of(context).color!),
  );
}

class _AgentActionPainter extends CustomPainter {
  const _AgentActionPainter(this.kind, this.color);

  final SessionAgentActionIconKind kind;
  final Color color;

  static const _activity = [
    Rect.fromLTWH(3, 2, 12, 2),
    Rect.fromLTWH(3, 14, 12, 2),
    Rect.fromLTWH(3, 4, 2, 10),
    Rect.fromLTWH(13, 4, 2, 10),
    Rect.fromLTWH(7, 5, 4, 1),
    Rect.fromLTWH(7, 8, 4, 1),
    Rect.fromLTWH(7, 11, 3, 1),
  ];
  static const _completed = [
    Rect.fromLTWH(2, 8, 2, 2),
    Rect.fromLTWH(4, 10, 2, 2),
    Rect.fromLTWH(6, 12, 2, 2),
    Rect.fromLTWH(8, 10, 2, 2),
    Rect.fromLTWH(10, 8, 2, 2),
    Rect.fromLTWH(12, 6, 2, 2),
    Rect.fromLTWH(14, 4, 2, 2),
  ];
  static const _stop = [Rect.fromLTWH(4, 4, 10, 10)];
  static const _stopAll = [
    Rect.fromLTWH(2, 2, 4, 4),
    Rect.fromLTWH(2, 7, 4, 4),
    Rect.fromLTWH(2, 12, 4, 4),
    Rect.fromLTWH(9, 5, 8, 8),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..isAntiAlias = false;
    final cells = switch (kind) {
      SessionAgentActionIconKind.activity => _activity,
      SessionAgentActionIconKind.stop => _stop,
      SessionAgentActionIconKind.stopAll => _stopAll,
      SessionAgentActionIconKind.completed => _completed,
    };
    canvas.save();
    canvas.scale(size.width / 18, size.height / 18);
    for (final cell in cells) {
      canvas.drawRect(cell, paint);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_AgentActionPainter oldDelegate) =>
      kind != oldDelegate.kind || color != oldDelegate.color;
}
