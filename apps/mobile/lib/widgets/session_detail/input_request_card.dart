import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/input_request.dart';
import '../../services/input_request_interaction_controller.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';

class InputRequestScope
    extends InheritedNotifier<InputRequestInteractionController> {
  const InputRequestScope({
    super.key,
    required InputRequestInteractionController controller,
    required this.onOpen,
    required super.child,
  }) : super(notifier: controller);
  final ValueChanged<InputRequestModel> onOpen;
  static InputRequestScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<InputRequestScope>();
}

String inputRequestStatusLabel(InputRequestModel request) =>
    AppText.current(switch (request.status) {
      'pending' => '待回答',
      'sending' => '正在确认发送',
      'uncertain' => '发送结果待确认',
      'submitted' => '已回答',
      'expired' => '本轮已结束',
      _ => '已关闭',
    });

class InputRequestCard extends StatelessWidget {
  const InputRequestCard({super.key, required this.request});
  final InputRequestModel request;

  @override
  Widget build(BuildContext context) {
    final scope = InputRequestScope.maybeOf(context);
    final current = scope?.notifier?.current(request) ?? request;
    final tokens = context.appThemeTokens;
    // 与助手消息共用时间线的完整内容宽度，避免卡片按内部文本收缩后被右侧截断。
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(right: 8),
      child: Material(
        key: ValueKey('input-request-card-${current.id}'),
        color: tokens.surfaceSoft,
        borderRadius: AppSettingsStyle.panelRadius,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(
                    Icons.question_answer_outlined,
                    size: 18,
                    color: tokens.primary,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      inputRequestStatusLabel(current),
                      style: Theme.of(context).textTheme.labelLarge,
                    ),
                  ),
                  if (scope != null)
                    TextButton(
                      onPressed: () => scope.onOpen(current),
                      // 紧凑视觉仍保留48dp触摸高度，窄屏大字号时状态可自然换行。
                      style: TextButton.styleFrom(
                        minimumSize: const Size(48, 48),
                      ),
                      child: Text(
                        context.tr(
                          current.isPending
                              ? '回答问题'
                              : current.canContinue
                              ? '继续回答'
                              : '查看回答',
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                current.questions.firstOrNull?.question ?? current.summary,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.bodyMedium,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
