import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme/app_theme_tokens.dart';

enum SessionMascotState { idle, working, waiting, blocked }

class SessionMascotIndicator extends StatefulWidget {
  const SessionMascotIndicator({
    super.key,
    required this.state,
    this.size = 36,
    this.compact = false,
    this.showBadge = false,
  });

  final SessionMascotState state;
  final double size;
  final bool compact;
  final bool showBadge;

  @override
  State<SessionMascotIndicator> createState() => _SessionMascotIndicatorState();
}

class _SessionMascotIndicatorState extends State<SessionMascotIndicator>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: _animationDuration(widget.state),
  );
  bool? _animationsDisabled;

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
      // 遵循系统“减少动画”设置，同时停止无意义的逐帧调度。
      _controller
        ..stop()
        ..value = 0;
      return;
    }

    _controller.repeat();
  }

  @override
  void didUpdateWidget(SessionMascotIndicator oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state != widget.state) {
      _controller.duration = _animationDuration(widget.state);
      if (_animationsDisabled == true) {
        _controller.value = 0;
        return;
      }
      _controller
        ..reset()
        ..repeat();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Duration _animationDuration(SessionMascotState state) {
    return switch (state) {
      SessionMascotState.idle => const Duration(milliseconds: 3600),
      SessionMascotState.working => const Duration(milliseconds: 1900),
      SessionMascotState.waiting => const Duration(milliseconds: 2400),
      SessionMascotState.blocked => const Duration(milliseconds: 2800),
    };
  }

  _MascotPalette _palette(BuildContext context) {
    final tokens = context.appThemeTokens;
    return switch (widget.state) {
      SessionMascotState.idle => _MascotPalette.fromTokens(tokens.mascotIdle),
      SessionMascotState.working => _MascotPalette.fromTokens(
        tokens.mascotWorking,
      ),
      SessionMascotState.waiting => _MascotPalette.fromTokens(
        tokens.mascotWaiting,
      ),
      SessionMascotState.blocked => _MascotPalette.fromTokens(
        tokens.mascotError,
      ),
    };
  }

  IconData? get _badgeIcon {
    if (!widget.showBadge) {
      return null;
    }
    return switch (widget.state) {
      SessionMascotState.idle => Icons.nightlight_round,
      SessionMascotState.working => Icons.bolt_rounded,
      SessionMascotState.waiting => Icons.priority_high_rounded,
      SessionMascotState.blocked => Icons.close_rounded,
    };
  }

  @override
  Widget build(BuildContext context) {
    final palette = _palette(context);
    return RepaintBoundary(
      key: const ValueKey('session-mascot-repaint-boundary'),
      child: AnimatedBuilder(
        animation: _controller,
        builder: (context, child) {
          final progress = Curves.easeInOut.transform(_controller.value);
          final wave = math.sin(progress * math.pi * 2);
          final pulse = switch (widget.state) {
            SessionMascotState.idle => 0.94 + (wave + 1) * 0.035,
            SessionMascotState.working => 0.86 + (wave + 1) * 0.08,
            SessionMascotState.waiting => 0.9 + (wave + 1) * 0.06,
            SessionMascotState.blocked => 0.96 + (wave + 1) * 0.025,
          };
          final bobOffset = switch (widget.state) {
            SessionMascotState.idle => wave * widget.size * 0.025,
            SessionMascotState.working => wave * widget.size * 0.08,
            SessionMascotState.waiting => wave * widget.size * 0.055,
            SessionMascotState.blocked => wave * widget.size * 0.018,
          };
          final haloOpacity = switch (widget.state) {
            SessionMascotState.idle => 0.08 + (wave + 1) * 0.05,
            SessionMascotState.working => 0.12 + (wave + 1) * 0.1,
            SessionMascotState.waiting => 0.12 + (wave + 1) * 0.08,
            SessionMascotState.blocked => 0.07 + (wave + 1) * 0.05,
          };
          final eyeOffset = switch (widget.state) {
            SessionMascotState.idle => wave * widget.size * 0.006,
            SessionMascotState.working => wave * widget.size * 0.015,
            SessionMascotState.waiting => wave * widget.size * 0.012,
            SessionMascotState.blocked => widget.size * 0.02,
          };

          return SizedBox(
            width: widget.size * (widget.compact ? 1.15 : 1.4),
            height: widget.size * (widget.compact ? 1.15 : 1.4),
            child: Stack(
              alignment: Alignment.center,
              children: [
                Transform.scale(
                  scale: pulse,
                  child: Container(
                    width: widget.size * 1.16,
                    height: widget.size * 1.16,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: palette.halo.withValues(alpha: haloOpacity),
                    ),
                  ),
                ),
                Transform.translate(
                  offset: Offset(0, bobOffset),
                  child: _MascotBody(
                    size: widget.size,
                    compact: widget.compact,
                    palette: palette,
                    eyeOffset: eyeOffset,
                    badgeIcon: _badgeIcon,
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

class RunningMascotIndicator extends StatelessWidget {
  const RunningMascotIndicator({
    super.key,
    this.size = 36,
    this.compact = false,
    this.showBadge = false,
  });

  final double size;
  final bool compact;
  final bool showBadge;

  @override
  Widget build(BuildContext context) {
    return SessionMascotIndicator(
      state: SessionMascotState.working,
      size: size,
      compact: compact,
      showBadge: showBadge,
    );
  }
}

class _MascotPalette {
  const _MascotPalette({
    required this.halo,
    required this.start,
    required this.middle,
    required this.end,
    required this.shadow,
    required this.badge,
    required this.eye,
  });

  final Color halo;
  final Color start;
  final Color middle;
  final Color end;
  final Color shadow;
  final Color badge;
  final Color eye;

  factory _MascotPalette.fromTokens(AppMascotTokens tokens) {
    return _MascotPalette(
      halo: tokens.halo,
      start: tokens.start,
      middle: tokens.middle,
      end: tokens.end,
      shadow: tokens.shadow,
      badge: tokens.badge,
      eye: tokens.eye,
    );
  }
}

class _MascotBody extends StatelessWidget {
  const _MascotBody({
    required this.size,
    required this.compact,
    required this.palette,
    required this.eyeOffset,
    required this.badgeIcon,
  });

  final double size;
  final bool compact;
  final _MascotPalette palette;
  final double eyeOffset;
  final IconData? badgeIcon;

  @override
  Widget build(BuildContext context) {
    final surfaceColor = Theme.of(context).colorScheme.surface;
    final bodyColor = Color.alphaBlend(
      palette.start.withValues(alpha: 0.22),
      palette.middle,
    );
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: bodyColor,
        border: Border.all(
          color: palette.end.withValues(alpha: compact ? 0.14 : 0.18),
        ),
        boxShadow: [
          BoxShadow(
            color: palette.shadow.withValues(alpha: 0.14),
            blurRadius: compact ? 8 : 12,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Stack(
        alignment: Alignment.center,
        children: [
          Positioned(
            top: size * 0.18,
            left: size * 0.2,
            child: Container(
              width: size * 0.22,
              height: size * 0.12,
              decoration: BoxDecoration(
                color: surfaceColor.withValues(alpha: 0.35),
                borderRadius: BorderRadius.circular(size),
              ),
            ),
          ),
          Transform.translate(
            offset: Offset(0, eyeOffset),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                _MascotEye(size: size * 0.17, color: palette.eye),
                SizedBox(width: size * 0.1),
                _MascotEye(size: size * 0.17, color: palette.eye),
              ],
            ),
          ),
          if (badgeIcon != null)
            Positioned(
              right: size * 0.04,
              bottom: size * 0.04,
              child: Container(
                width: size * 0.28,
                height: size * 0.28,
                decoration: BoxDecoration(
                  color: palette.badge,
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: surfaceColor,
                    width: compact ? 1 : 2,
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: palette.shadow.withValues(alpha: 0.22),
                      blurRadius: 6,
                      offset: const Offset(0, 2),
                    ),
                  ],
                ),
                child: Icon(badgeIcon, size: size * 0.16, color: palette.eye),
              ),
            ),
        ],
      ),
    );
  }
}

class _MascotEye extends StatelessWidget {
  const _MascotEye({required this.size, required this.color});

  final double size;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final surfaceColor = Theme.of(context).colorScheme.surface;
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(color: surfaceColor, shape: BoxShape.circle),
      child: Align(
        alignment: const Alignment(0.15, 0.2),
        child: Container(
          width: size * 0.42,
          height: size * 0.42,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
      ),
    );
  }
}
