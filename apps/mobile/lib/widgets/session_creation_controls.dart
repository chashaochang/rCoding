import 'package:flutter/material.dart';

/// 目录固定靠左，Provider 与运行参数靠右；窄屏只压缩名称，不缩小字号。
class SessionCreationControls extends StatelessWidget {
  const SessionCreationControls({
    super.key,
    this.workspace,
    required this.provider,
    required this.runtime,
  });

  final Widget? workspace;
  final Widget provider;
  final Widget runtime;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) => Row(
      key: const ValueKey('session-creation-controls'),
      children: [
        if (workspace != null)
          SizedBox(
            width: (constraints.maxWidth * 0.25).clamp(76.0, 180.0),
            child: Align(alignment: Alignment.centerLeft, child: workspace),
          ),
        const SizedBox(width: 4),
        Expanded(
          child: Align(
            alignment: Alignment.centerRight,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  flex: 2,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 140),
                    child: provider,
                  ),
                ),
                Flexible(flex: 5, child: runtime),
              ],
            ),
          ),
        ),
      ],
    ),
  );
}
