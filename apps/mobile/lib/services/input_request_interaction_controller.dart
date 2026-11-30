import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../l10n/app_text.dart';
import '../models/input_request.dart';

enum InputAnswerMode { option, text, skip }

class InputAnswerField {
  InputAnswerMode? mode;
  String option = '';
  String text = '';
  final Set<String> options = {};
  bool includeText = false;
}

class InputAnswerSubmission {
  const InputAnswerSubmission(
    this.answers,
    this.skippedQuestionIds,
    this.submissionId, {
    this.cancel = false,
  });
  final Map<String, List<String>> answers;
  final List<String> skippedQuestionIds;
  final String submissionId;
  final bool cancel;
}

/// 草稿不持有控件，弹层销毁后仍可恢复；只有修改答案才更换提交标识。
class InputAnswerDraft {
  final fields = <String, InputAnswerField>{};
  String submissionId = _newId();
  static String _newId() {
    final random = Random.secure();
    return List.generate(
      16,
      (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
  }

  InputAnswerField field(String id) =>
      fields.putIfAbsent(id, InputAnswerField.new);
  void changed() => submissionId = _newId();

  InputAnswerSubmission collect(InputRequestModel request) {
    final answers = <String, List<String>>{};
    final skipped = <String>[];
    for (final question in request.questions) {
      final value = field(question.id);
      if (value.mode == InputAnswerMode.skip) {
        skipped.add(question.id);
        continue;
      }
      if (question.multiSelect) {
        final selected = question.options
            .where((o) => value.options.contains(o.label))
            .map((o) => o.label)
            .toList();
        if (value.includeText) {
          if (value.text.trim().isEmpty) {
            throw FormatException(AppText.current('填写你的回答'));
          }
          selected.add(value.text.trim());
        }
        if (selected.isEmpty) {
          throw FormatException(AppText.current('请回答每个问题，或明确选择暂不回答'));
        }
        answers[question.id] = selected.toSet().toList();
        continue;
      }
      final answer =
          (value.mode == InputAnswerMode.option ? value.option : value.text)
              .trim();
      if (answer.isEmpty) {
        throw FormatException(AppText.current('请回答每个问题，或明确选择暂不回答'));
      }
      answers[question.id] = [answer];
    }
    // 显式跳过也是有效选择；逐题校验已拒绝未填写且未跳过的题目。
    if (answers.isEmpty && skipped.isEmpty) {
      throw FormatException(AppText.current('请回答每个问题，或明确选择暂不回答'));
    }
    if (utf8
            .encode(
              jsonEncode({'answers': answers, 'skippedQuestionIds': skipped}),
            )
            .length >
        128 * 1024) {
      throw FormatException(AppText.current('回答内容过长，请精简后再提交'));
    }
    return InputAnswerSubmission(answers, skipped, submissionId);
  }
}

class InputRequestInteractionController extends ChangeNotifier {
  final _requests = <String, InputRequestModel>{};
  final _drafts = <String, InputAnswerDraft>{};
  bool sessionRunning = false;
  bool _disposed = false;

  InputRequestModel current(InputRequestModel fallback) {
    return fallback.latest(_requests[fallback.id] ?? fallback);
  }

  void updateRequests(Iterable<InputRequestModel> requests) {
    if (_disposed) return;
    var changed = false;
    for (final request in requests) {
      final previous = _requests[request.id];
      if (identical(previous, request) ||
          previous?.revision == request.revision &&
              previous?.status == request.status ||
          identical(previous?.latest(request), previous) && previous != null) {
        continue;
      }
      _requests.remove(request.id);
      _requests[request.id] = request;
      if (request.isSubmitted || request.status == 'cancelled') {
        _drafts.remove(request.id)?.fields.clear();
      }
      changed = true;
    }
    // 最新状态仅作当前页面覆盖；更早的历史由消息自身携带，不复制整份历史。
    while (_requests.length > 128) {
      _requests.remove(_requests.keys.first);
    }
    if (changed) notifyListeners();
  }

  void updateSessionStatus(String status) {
    if (_disposed) return;
    final running = const [
      'starting',
      'running',
      'waiting-approval',
    ].contains(status);
    if (running == sessionRunning) return;
    sessionRunning = running;
    notifyListeners();
  }

  InputAnswerDraft draftFor(InputRequestModel request) {
    final draft = _drafts.remove(request.id) ?? InputAnswerDraft();
    _drafts[request.id] = draft;
    while (_drafts.length > 32) {
      _drafts.remove(_drafts.keys.first);
    }
    return draft;
  }

  /// 密码题只在当前弹层保留，普通答案可在关闭后重新打开继续填写。
  void closeDraft(InputRequestModel request) {
    final draft = _drafts[request.id];
    for (final question in request.questions.where((q) => q.isSecret)) {
      draft?.fields.remove(question.id);
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _drafts.clear();
    _requests.clear();
    super.dispose();
  }
}
