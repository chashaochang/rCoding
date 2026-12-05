import 'package:flutter/material.dart';

import '../l10n/app_text.dart';

/// 会话重命名弹窗自行持有输入控制器，确保路由退场结束后再释放资源。
class RenameSessionDialog extends StatefulWidget {
  const RenameSessionDialog({
    super.key,
    required this.initialName,
    required this.canClearName,
  });

  final String initialName;
  final bool canClearName;

  @override
  State<RenameSessionDialog> createState() => _RenameSessionDialogState();
}

class _RenameSessionDialogState extends State<RenameSessionDialog> {
  late final TextEditingController _controller = TextEditingController(
    text: widget.initialName,
  );

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() {
    Navigator.of(context).pop(_controller.text.trim());
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(context.tr('重命名任务')),
      content: TextField(
        controller: _controller,
        autofocus: true,
        maxLength: 80,
        textInputAction: TextInputAction.done,
        decoration: InputDecoration(
          labelText: context.tr('任务名称'),
          helperText: context.tr('留空将恢复默认标题。'),
        ),
        onSubmitted: (_) => _submit(),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(null),
          child: Text(context.tr('取消')),
        ),
        if (widget.canClearName)
          TextButton(
            onPressed: () => Navigator.of(context).pop(''),
            child: Text(context.tr('清除名称')),
          ),
        FilledButton(onPressed: _submit, child: Text(context.tr('保存'))),
      ],
    );
  }
}
