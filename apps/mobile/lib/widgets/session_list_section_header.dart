import 'package:flutter/material.dart';

import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';

class SessionListSectionHeader extends StatelessWidget {
  const SessionListSectionHeader({
    super.key,
    required this.icon,
    required this.title,
    required this.count,
    required this.collapsed,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final int count;
  final bool collapsed;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 7),
          child: Row(
            children: [
              Icon(icon, size: 18, color: tokens.primary),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              Text(
                '$count',
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: tokens.textMuted,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(width: 4),
              AnimatedRotation(
                turns: collapsed ? -0.25 : 0,
                duration: AppMotion.resolve(context, AppMotion.standard),
                curve: AppMotion.stateCurve,
                child: Icon(
                  Icons.keyboard_arrow_down_rounded,
                  size: 20,
                  color: tokens.textMuted,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
