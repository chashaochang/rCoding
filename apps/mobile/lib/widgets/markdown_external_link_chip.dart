import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../models/markdown_external_link.dart';

typedef MarkdownExternalLinkFaviconBuilder =
    Widget Function(BuildContext context, Uri uri);

class MarkdownExternalLinkChip extends StatelessWidget {
  const MarkdownExternalLinkChip({
    super.key,
    required this.link,
    required this.label,
    required this.onTap,
    this.faviconBuilder,
  });

  final MarkdownExternalLinkModel link;
  final String label;
  final VoidCallback onTap;
  final MarkdownExternalLinkFaviconBuilder? faviconBuilder;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final tone = _toneColor(colorScheme, link.tone);
    final textColor = Color.lerp(colorScheme.onSurface, tone, 0.72)!;
    final maxWidth = math.max(
      112.0,
      math.min(420.0, MediaQuery.sizeOf(context).width - 56),
    );
    final borderRadius = BorderRadius.circular(999);

    return Semantics(
      link: true,
      label: '$label，${link.host}',
      child: Tooltip(
        message: link.host,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: maxWidth),
          child: Material(
            color: Colors.transparent,
            child: Ink(
              decoration: BoxDecoration(
                color: tone.withValues(
                  alpha: theme.brightness == Brightness.dark ? 0.16 : 0.09,
                ),
                borderRadius: borderRadius,
              ),
              child: InkWell(
                onTap: onTap,
                borderRadius: borderRadius,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(5, 3, 8, 3),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _MarkdownLinkLogo(
                        link: link,
                        color: textColor,
                        faviconBuilder: faviconBuilder,
                      ),
                      const SizedBox(width: 5),
                      Flexible(
                        child: Text(
                          label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.bodyMedium?.copyWith(
                            color: textColor,
                            fontSize: 13,
                            height: 1.25,
                            fontWeight: FontWeight.w600,
                            decoration: TextDecoration.none,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _MarkdownLinkLogo extends StatelessWidget {
  const _MarkdownLinkLogo({
    required this.link,
    required this.color,
    required this.faviconBuilder,
  });

  final MarkdownExternalLinkModel link;
  final Color color;
  final MarkdownExternalLinkFaviconBuilder? faviconBuilder;

  @override
  Widget build(BuildContext context) {
    final faviconUri = link.faviconUri;
    return SizedBox.square(
      dimension: 16,
      child: Stack(
        alignment: Alignment.center,
        children: [
          Icon(
            Icons.public_rounded,
            key: ValueKey('markdown-link-fallback-${link.host}'),
            size: 14,
            color: color.withValues(alpha: 0.82),
          ),
          if (faviconUri != null)
            KeyedSubtree(
              key: ValueKey('markdown-link-favicon-${link.host}'),
              child:
                  faviconBuilder?.call(context, faviconUri) ??
                  Image.network(
                    faviconUri.toString(),
                    width: 14,
                    height: 14,
                    fit: BoxFit.contain,
                    filterQuality: FilterQuality.low,
                    loadingBuilder: (context, child, progress) =>
                        progress == null ? child : const SizedBox.shrink(),
                    errorBuilder: (context, error, stackTrace) =>
                        const SizedBox.shrink(),
                  ),
            ),
        ],
      ),
    );
  }
}

Color _toneColor(ColorScheme colorScheme, int tone) {
  return switch (tone % markdownLinkToneCount) {
    0 => colorScheme.primary,
    1 => colorScheme.tertiary,
    2 => Color.lerp(colorScheme.primary, Colors.green, 0.68)!,
    3 => Color.lerp(colorScheme.secondary, Colors.cyan, 0.62)!,
    _ => Color.lerp(colorScheme.tertiary, Colors.orange, 0.62)!,
  };
}
