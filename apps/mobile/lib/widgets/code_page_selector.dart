import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import 'app_dialog.dart';

class CodePageSelector extends StatefulWidget {
  const CodePageSelector({super.key, required this.page, required this.count});
  final int page;
  final int count;

  @override
  State<CodePageSelector> createState() => _CodePageSelectorState();
}

class _CodePageSelectorState extends State<CodePageSelector> {
  late final _controller = TextEditingController(text: '${widget.page + 1}');
  bool _invalid = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() {
    final page = int.tryParse(_controller.text);
    if (page == null || page < 1 || page > widget.count) {
      setState(() => _invalid = true);
      return;
    }
    Navigator.pop(context, page - 1);
  }

  @override
  Widget build(BuildContext context) => AppDialog(
    title: Text(context.tr('跳转到页')),
    content: TextField(
      controller: _controller,
      autofocus: true,
      keyboardType: TextInputType.number,
      inputFormatters: [FilteringTextInputFormatter.digitsOnly],
      decoration: InputDecoration(
        hintText: AppText.codePageRange(widget.count),
        errorText: _invalid ? context.tr('请输入有效页码') : null,
      ),
      onSubmitted: (_) => _submit(),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: Text(context.tr('取消')),
      ),
      FilledButton(onPressed: _submit, child: Text(context.tr('跳转'))),
    ],
  );
}
