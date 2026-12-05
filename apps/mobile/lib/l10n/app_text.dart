import 'package:flutter/widgets.dart';

import 'app_locale_preset.dart';
import 'harmony_install_translations.dart';
import 'schedule_translations.dart';
import 'pi_model_translations.dart';

extension AppTextBuildContext on BuildContext {
  String tr(String source) => AppText.current(source);

  String trCompact(String source) => AppText.currentCompact(source);
}

class AppText {
  const AppText._();

  static AppLocalePreset _localePreset = AppLocalePreset.system;
  static Locale _resolvedLocale = const Locale('zh');

  static void setLocalePreset(AppLocalePreset preset) {
    _localePreset = preset;
  }

  static void setResolvedLocale(Locale locale) {
    _resolvedLocale = locale;
  }

  static String current(String source) {
    final locale = switch (_localePreset) {
      AppLocalePreset.en => const Locale('en'),
      AppLocalePreset.zh => const Locale('zh'),
      AppLocalePreset.system => _resolvedLocale,
    };
    return translate(source, locale);
  }

  static bool get isCurrentEnglish {
    return switch (_localePreset) {
      AppLocalePreset.en => true,
      AppLocalePreset.zh => false,
      AppLocalePreset.system => _resolvedLocale.languageCode == 'en',
    };
  }

  static String codePageRange(int count) => '1–$count';

  static String translate(String source, Locale locale) {
    if (locale.languageCode != 'en') {
      return source;
    }
    return _english[source] ??
        piModelEnglish[source] ??
        scheduleEnglish[source] ??
        harmonyInstallEnglish[source] ??
        source;
  }

  static String currentCompact(String source) {
    final locale = switch (_localePreset) {
      AppLocalePreset.en => const Locale('en'),
      AppLocalePreset.zh => const Locale('zh'),
      AppLocalePreset.system => _resolvedLocale,
    };
    return translateCompact(source, locale);
  }

  static String translateCompact(String source, Locale locale) {
    if (locale.languageCode != 'en') {
      return source;
    }
    return _englishCompact[source] ??
        _english[source] ??
        harmonyInstallEnglish[source] ??
        piModelEnglish[source] ??
        source;
  }

  static String authorizationActionTitle(int count) {
    if (isCurrentEnglish) {
      return count > 1 ? '$count actions need auth' : 'Auth needed';
    }
    return count > 1 ? '$count 个操作需要授权' : '需要你的授权';
  }

  static String modelFallbackNotice(String message) {
    return isCurrentEnglish
        ? '$message, showing default/current models'
        : '$message，暂显示默认和当前模型';
  }

  static String switchNamespaceTitle(String name) {
    return isCurrentEnglish ? 'Switch to “$name”?' : '切换到“$name”？';
  }

  static String deleteNamespaceTitle(String name) {
    return isCurrentEnglish ? 'Delete “$name”?' : '删除“$name”？';
  }

  static String get deleteActionLabel => isCurrentEnglish ? 'Delete' : '删除';

  static String boardPaired(String name) {
    return isCurrentEnglish
        ? '$name paired. Board can reconnect.'
        : '已绑定 $name，小看板可以自己回家了。';
  }

  static String boardWeatherCitySaved(String city) {
    return isCurrentEnglish ? 'Weather city saved: $city' : '天气城市已保存：$city';
  }

  static String missingField(String key) {
    return isCurrentEnglish ? 'Missing $key.' : '缺少 $key。';
  }

  static String versionManifestHttp(int statusCode) {
    return isCurrentEnglish
        ? 'Failed to load version manifest: HTTP $statusCode'
        : '加载版本清单失败：HTTP $statusCode';
  }

  static String foregroundApprovalAlert(String title, String summary) {
    if (summary.trim().isEmpty) {
      return isCurrentEnglish
          ? '$title has a new authorization action.'
          : '$title 出现新的待授权操作，请尽快处理。';
    }
    return isCurrentEnglish
        ? '$title needs confirmation: $summary'
        : '$title 需要你确认：$summary';
  }

  static String providerWaitingForApproval(String providerName) {
    return isCurrentEnglish
        ? '$providerName is waiting for confirmation and will continue after you respond.'
        : '$providerName 正在等待确认，处理后会继续当前任务。';
  }

  static String providerAuthorizationRequest(String providerName) {
    return isCurrentEnglish
        ? '$providerName requests authorization'
        : '$providerName 请求授权';
  }

  static String providerSessionUnavailable(String providerName) {
    final sessionName = providerName == current('AI 助手')
        ? '$providerName会话'
        : '$providerName 会话';
    return isCurrentEnglish
        ? 'The $providerName session is no longer valid. You can only review history.'
        : '$sessionName已失效，当前只能回看历史记录。';
  }

  static String providerSessionResumeFailed(
    String providerName, [
    String? reason,
  ]) {
    final detail = reason?.trim() ?? '';
    if (isCurrentEnglish) {
      return detail.isEmpty
          ? 'Failed to resume the $providerName session. You can only review history.'
          : 'Failed to resume the $providerName session: $detail';
    }
    final sessionName = providerName == current('AI 助手')
        ? '$providerName会话'
        : '$providerName 会话';
    return detail.isEmpty
        ? '$sessionName恢复失败，当前只能回看历史记录。'
        : '$sessionName恢复失败：$detail';
  }

  static String providerChoiceRequested(String providerName) {
    return isCurrentEnglish
        ? '$providerName needs one more choice before continuing.'
        : '$providerName 需要你补充一个选择项后才能继续。';
  }

  static String providerChoiceSubmitted(String providerName) {
    return isCurrentEnglish
        ? 'Your choice was submitted. $providerName will continue with it.'
        : '选择项已提交，$providerName 将按你的选择继续执行。';
  }

  static String providerSteeringMessage(String providerName) {
    return isCurrentEnglish
        ? 'Thinking...\nSending this note to $providerName.'
        : 'Thinking...\n正在把这句补充要求发送给 $providerName。';
  }

  static String pendingApprovalCount(int count) {
    return isCurrentEnglish ? '$count auth pending' : '$count 个授权待处理';
  }

  static String pendingChoiceCount(int count) {
    return isCurrentEnglish ? '$count choice pending' : '$count 个选择项待处理';
  }

  static String messageSearchResultCount(int count) {
    return isCurrentEnglish ? '$count results' : '$count 条结果';
  }

  static String cacheTotalDetail(String currentNamespaceSize) {
    return isCurrentEnglish
        ? 'Current space $currentNamespaceSize'
        : '当前空间 $currentNamespaceSize';
  }

  static String cacheImageDetail(int fileCount) {
    return isCurrentEnglish ? '$fileCount files' : '$fileCount 个文件';
  }

  static String memoryCitationSourceLabel(int count) {
    if (isCurrentEnglish) {
      return count > 0
          ? 'Used memory from $count prior session${count == 1 ? '' : 's'}'
          : 'Used prior memory';
    }
    return count > 0 ? '引用了历史记忆 · $count 个来源会话' : '引用了历史记忆';
  }

  static String executionProcessLabel(
    Duration? elapsed, {
    bool failed = false,
    bool cancelled = false,
  }) {
    final parts = <String>[
      isCurrentEnglish ? 'Execution details' : '执行过程',
      if (failed) isCurrentEnglish ? 'Failed' : '失败',
      if (cancelled) isCurrentEnglish ? 'Cancelled' : '已取消',
      if (elapsed != null) thinkingDuration(elapsed),
    ];
    return parts.join(' · ');
  }

  static String thinkingDuration(Duration duration) {
    final totalSeconds = duration.inSeconds < 0 ? 0 : duration.inSeconds;
    final hours = totalSeconds ~/ 3600;
    final minutes = (totalSeconds % 3600) ~/ 60;
    final seconds = totalSeconds % 60;
    if (isCurrentEnglish) {
      if (hours > 0) {
        return '${hours}h ${minutes}m ${seconds}s';
      }
      if (minutes > 0) {
        return '${minutes}m ${seconds}s';
      }
      return '${seconds}s';
    }
    if (hours > 0) {
      return '$hours小时$minutes分$seconds秒';
    }
    if (minutes > 0) {
      return '$minutes分$seconds秒';
    }
    return '$seconds秒';
  }

  static String executionProcessItemCount(int count) {
    return isCurrentEnglish ? '$count items' : '$count 项';
  }

  static String doneCount(int count) {
    return isCurrentEnglish ? 'Done ($count)' : '完成 ($count)';
  }

  static String outputStream(String stream) {
    return isCurrentEnglish ? 'Stream: $stream' : '输出通道：$stream';
  }

  static String recentLowLevelEvents(int count) {
    return isCurrentEnglish
        ? '$count events, summaries by default.'
        : '最近 $count 条底层事件，默认只看摘要。';
  }

  static String activeMinutesAgo(int minutes) {
    return isCurrentEnglish ? '${minutes}m ago' : '$minutes 分钟前活跃';
  }

  static String activeHoursAgo(int hours) {
    return isCurrentEnglish ? '${hours}h ago' : '$hours 小时前活跃';
  }

  static String homeWaitingTasks(int count) {
    return isCurrentEnglish
        ? '$count task${count == 1 ? '' : 's'} need confirm'
        : '有 $count 个任务等你确认';
  }

  static String homeRunningTasks(int count) {
    return isCurrentEnglish
        ? '$count task${count == 1 ? '' : 's'} running'
        : '正在处理 $count 个任务';
  }

  static String emptyFilteredTasks(String allLabel) {
    return isCurrentEnglish
        ? 'No tasks here. Switch to "$allLabel".'
        : '当前筛选下还没有任务，试试切换到“$allLabel”查看全部会话。';
  }

  static String hiddenTasks(int count) {
    return isCurrentEnglish ? 'Hidden ($count)' : '隐藏任务 ($count)';
  }

  static String hiddenTasksLoaded(int count, {required bool hasMore}) {
    final suffix = hasMore ? '+' : '';
    return isCurrentEnglish ? 'Hidden ($count$suffix)' : '隐藏任务 ($count$suffix)';
  }

  static String hiddenSelectedCount(int count) {
    return isCurrentEnglish ? '$count selected' : '已选 $count 项';
  }

  static String hiddenDeleteCount(int count) {
    return isCurrentEnglish ? 'Delete $count' : '删除 $count 项';
  }

  static String hiddenDeletedCount(int count) {
    return isCurrentEnglish
        ? '$count hidden task${count == 1 ? '' : 's'} deleted'
        : '已删除 $count 个隐藏任务';
  }

  static String hiddenDeleteFailedCount(int count) {
    return isCurrentEnglish
        ? '$count task${count == 1 ? '' : 's'} could not be deleted'
        : '$count 个任务删除失败，已保留选择';
  }

  static String hiddenDeleteConfirmMessage(int count) {
    return isCurrentEnglish
        ? 'Permanently delete $count selected task${count == 1 ? '' : 's'} and all related history? This cannot be undone.'
        : '将永久删除已选的 $count 个任务及其全部记录，且不能恢复。';
  }

  static String confirmPluginUninstall(String pluginName) {
    return isCurrentEnglish ? 'Uninstall $pluginName?' : '确认卸载 $pluginName？';
  }

  static String accountQuotaWindowWeeks(int count) {
    if (isCurrentEnglish) {
      return count == 1 ? 'Weekly limit' : '$count-week limit';
    }
    return count == 1 ? '周额度' : '$count 周额度';
  }

  static String accountQuotaWindowDays(int count) {
    return isCurrentEnglish ? '$count-day limit' : '$count 天额度';
  }

  static String accountQuotaWindowHours(int count) {
    return isCurrentEnglish ? '$count-hour limit' : '$count 小时额度';
  }

  static String accountQuotaWindowMinutes(int count) {
    return isCurrentEnglish ? '$count-minute limit' : '$count 分钟额度';
  }

  static String accountResetInDays(int count) {
    return isCurrentEnglish
        ? 'in $count day${count == 1 ? '' : 's'}'
        : '$count 天后';
  }

  static String accountResetInHours(int count) {
    return isCurrentEnglish
        ? 'in $count hour${count == 1 ? '' : 's'}'
        : '$count 小时后';
  }

  static String accountResetInMinutes(int count) {
    return isCurrentEnglish
        ? 'in $count minute${count == 1 ? '' : 's'}'
        : '$count 分钟后';
  }

  static String accountUsageDays(int count) {
    return isCurrentEnglish ? '$count day${count == 1 ? '' : 's'}' : '$count 天';
  }

  static String submittingAction(String actionLabel) {
    return isCurrentEnglish ? '$actionLabel...' : '$actionLabel中';
  }

  static String reasoningEffortDisplayName(String? value) {
    final source = _reasoningEffortSource(value);
    if (value != null && source == value) return source;
    if (isCurrentEnglish) {
      return current(source);
    }
    return '$source ${_reasoningEffortEnglishToken(value)}';
  }

  static String reasoningEffortCompactLabel(String? value) {
    final source = _reasoningEffortSource(value);
    if (value != null && source == value) return source;
    if (isCurrentEnglish) {
      return currentCompact(source);
    }
    return '$source ${_reasoningEffortEnglishToken(value)}';
  }

  static String reasoningEffortShortLabel(String? value) {
    return currentCompact(_reasoningEffortSource(value));
  }

  /// 对齐 Console 一体化选择器的紧凑档位标识（如 Low / Medium / High / XHigh / Max / Ultra）。
  static String reasoningEffortToken(String? value) {
    final normalized = value?.trim().toLowerCase() ?? '';
    if (normalized.isEmpty) {
      return currentCompact('默认');
    }
    switch (normalized) {
      case 'none':
      case 'off':
        return 'Off';
      case 'minimal':
        return 'Minimal';
      case 'low':
        return 'Low';
      case 'medium':
        return 'Medium';
      case 'high':
        return 'High';
      case 'xhigh':
        return 'XHigh';
      case 'max':
        return 'Max';
      case 'ultra':
        return 'Ultra';
      default:
        return currentCompact(value!);
    }
  }

  static String gatewaySessionSummaryStatus(String status, String fallback) {
    final source = switch (status) {
      'starting' => '启动中',
      'running' => '执行中',
      'waiting-approval' => '待授权',
      'completed' => '已完成',
      'failed' => '失败',
      'cancelled' => '已取消',
      _ => fallback,
    };
    return current(source);
  }

  static String gatewaySessionSummaryText(String source) {
    final normalized = source.trim();
    if (normalized.isEmpty) {
      return source;
    }

    final approvalMatch = RegExp(r'^先处理 (\d+) 个授权请求$').firstMatch(normalized);
    if (approvalMatch != null) {
      return isCurrentEnglish
          ? 'Handle ${approvalMatch.group(1)} authorization request(s) first'
          : normalized;
    }

    final inputMatch = RegExp(r'^先回答 (\d+) 个选择项$').firstMatch(normalized);
    if (inputMatch != null) {
      return isCurrentEnglish
          ? 'Answer ${inputMatch.group(1)} choice item(s) first'
          : normalized;
    }

    final fileCountMatch = RegExp(r'^更新 (\d+) 个文件$').firstMatch(normalized);
    if (fileCountMatch != null) {
      return isCurrentEnglish
          ? 'Updated ${fileCountMatch.group(1)} file(s)'
          : normalized;
    }

    return current(normalized);
  }

  static String gatewayCommandDetail(String source) {
    if (!isCurrentEnglish) {
      return source;
    }
    return source.replaceAllMapped(
      RegExp(r'，退出码 (\d+)'),
      (match) => ', exit ${match.group(1)}',
    );
  }

  static String _reasoningEffortSource(String? value) {
    switch (value) {
      case 'none':
        return '无推理';
      case 'minimal':
        return '极低';
      case 'low':
        return '低';
      case 'medium':
        return '中';
      case 'high':
        return '高';
      case 'xhigh':
        return '极高';
      case 'ultra':
        return '超高';
      case 'max':
        return '最高';
      default:
        return value?.isNotEmpty == true ? value! : '默认';
    }
  }

  static String _reasoningEffortEnglishToken(String? value) {
    switch (value) {
      case 'none':
        return 'None';
      case 'minimal':
        return 'Minimal';
      case 'low':
        return 'Low';
      case 'medium':
        return 'Medium';
      case 'high':
        return 'High';
      case 'xhigh':
        return 'XHigh';
      case 'ultra':
        return 'Ultra';
      case 'max':
        return 'Max';
      default:
        return 'Default';
    }
  }

  static String diagnosticsSessionStatus({
    required int total,
    required int running,
    required int pendingApproval,
  }) {
    return isCurrentEnglish
        ? 'Total $total · Run $running · Auth $pendingApproval'
        : '总 $total · 执行 $running · 授权 $pendingApproval';
  }

  static String exclusiveContinueRequests(int count) {
    return isCurrentEnglish ? '$count exclusive requests' : '排他中 $count 个';
  }

  static String useCurrentFolder(String path) {
    return isCurrentEnglish ? 'Use: $path' : '使用当前目录：$path';
  }

  static String currentFolder(String path) {
    return isCurrentEnglish ? 'Folder: $path' : '当前目录：$path';
  }

  static String deleteApprovalRuleMessage(String workspacePath) {
    return isCurrentEnglish
        ? 'After deletion, this authorization type under `$workspacePath` will no longer be auto-allowed.'
        : '删除后，项目 `$workspacePath` 下的这类授权将不再自动放行。';
  }

  static String rulesSummary(int totalRules, int projectCount) {
    return isCurrentEnglish
        ? '$totalRules rules · $projectCount projects'
        : '共 $totalRules 条规则 · $projectCount 个项目';
  }

  static String packageDownloadProgress(String packageLabel, int? percent) {
    if (isCurrentEnglish) {
      return percent == null
          ? 'Downloading $packageLabel'
          : 'Downloading $packageLabel $percent%';
    }
    return percent == null
        ? '正在下载 $packageLabel'
        : '正在下载 $packageLabel $percent%';
  }

  static String downloadPackage(String packageLabel) {
    return isCurrentEnglish ? 'Download $packageLabel' : '下载 $packageLabel';
  }

  static String packageUnavailable(String packageLabel) {
    return isCurrentEnglish
        ? 'No $packageLabel download available'
        : '暂无可下载 $packageLabel';
  }

  static String subagentFallbackName(String shortId) {
    return isCurrentEnglish ? 'Subagent $shortId' : '子智能体 $shortId';
  }

  static String localizeDefaultQuickPrompt(String prompt) {
    if (!isCurrentEnglish) {
      return prompt;
    }
    return switch (prompt) {
      '继续' => 'Continue',
      '开干' => 'Start working',
      '给我整理思路' => 'Organize the approach',
      '给我设计一下' => 'Design this for me',
      _ => prompt,
    };
  }

  static String tokenUsagePeriodComparison(double comparison) {
    if (comparison == 0) {
      return isCurrentEnglish
          ? 'No change from the previous period'
          : '与上一周期持平';
    }
    final value =
        '${comparison > 0 ? '+' : ''}${comparison.toStringAsFixed(1)}%';
    return isCurrentEnglish ? '$value vs previous period' : '较上一周期 $value';
  }

  static String tokenUsageYesterdayComparison(double comparison) {
    if (comparison == 0) {
      return isCurrentEnglish ? 'No change from yesterday' : '与昨日持平';
    }
    final value =
        '${comparison > 0 ? '+' : ''}${comparison.toStringAsFixed(1)}%';
    return isCurrentEnglish ? '$value vs yesterday' : '较昨日 $value';
  }

  static String tokenUsageUpdatedAt(String time) {
    return isCurrentEnglish ? 'Updated at $time' : '更新于 $time';
  }

  static String tokenUsageSessionCount(int count) {
    if (isCurrentEnglish) {
      return count == 1 ? '1 session' : '$count sessions';
    }
    return '$count 个会话';
  }

  static String tokenCountSemantics(int count) {
    if (isCurrentEnglish) {
      return count == 1 ? '1 token' : '$count tokens';
    }
    return '$count Token';
  }

  static String sessionWorkspacePath(String path) {
    return isCurrentEnglish ? 'Workspace: $path' : '工作区：$path';
  }

  static String notificationChannelCount(int count) {
    if (isCurrentEnglish) {
      return count == 1
          ? '1 notification channel'
          : '$count notification channels';
    }
    return '$count 个通知渠道';
  }

  static String scheduleIntervalDays(int count) {
    if (isCurrentEnglish) {
      return count == 1 ? 'Every day' : 'Every $count days';
    }
    return '每 $count 天';
  }

  static String scheduleIntervalHours(int count) {
    if (isCurrentEnglish) {
      return count == 1 ? 'Every hour' : 'Every $count hours';
    }
    return '每 $count 小时';
  }

  static String scheduleIntervalMinutes(int count) {
    if (isCurrentEnglish) {
      return count == 1 ? 'Every minute' : 'Every $count minutes';
    }
    return '每 $count 分钟';
  }

  static String agentTimelineCommand(String command) {
    if (command.isEmpty) return current('命令执行');
    return isCurrentEnglish ? 'Run command: $command' : '执行命令: $command';
  }

  static String agentTimelineReadFile(String fileName) {
    if (fileName.isEmpty) return current('读取文件');
    return isCurrentEnglish ? 'Read file: $fileName' : '读取文件: $fileName';
  }

  static String agentTimelineWriteFile(String fileName, {required bool edit}) {
    final action = edit ? current('编辑文件') : current('写入文件');
    return fileName.isEmpty ? action : '$action: $fileName';
  }

  static String agentTimelineLineRange(int startLine, int? endLine) {
    final hasEnd = endLine != null && endLine > startLine;
    if (isCurrentEnglish) {
      return hasEnd ? 'lines $startLine-$endLine' : 'from line $startLine';
    }
    return hasEnd ? '第 $startLine-$endLine 行' : '从第 $startLine 行起';
  }

  static String agentTimelineElapsed(int seconds) {
    final minutes = seconds ~/ 60;
    final rest = seconds % 60;
    if (isCurrentEnglish) {
      return minutes > 0 ? '${minutes}m ${rest}s' : '${seconds}s';
    }
    return minutes > 0 ? '$minutes 分 $rest 秒' : '$seconds 秒';
  }

  static String agentTimelineSearch(String query) {
    if (query.isEmpty) return current('搜索代码');
    return isCurrentEnglish ? 'Search: $query' : '搜索: $query';
  }

  static String workspaceChangeSummary({
    required int fileCount,
    required int insertions,
    required int deletions,
    required bool hasLargeDiff,
  }) {
    if (isCurrentEnglish) {
      return '$fileCount files · +$insertions / -$deletions${hasLargeDiff ? ' · large diffs' : ''}';
    }
    return '$fileCount 个文件 · +$insertions / -$deletions${hasLargeDiff ? ' · 含大 diff' : ''}';
  }

  static String fileListSuffix(int count) {
    return isCurrentEnglish ? ' and $count files' : ' 等 $count 个文件';
  }

  static String fileChangeItems(int count) {
    return isCurrentEnglish ? 'File changes: $count items' : '文件变更 $count 项';
  }

  static String turnFileListTitle(int count) {
    return isCurrentEnglish ? 'Changes this turn · $count' : '本轮改动 · $count';
  }

  static String turnFileListExpandLabel(int count) {
    return isCurrentEnglish
        ? 'Show $count more file${count == 1 ? '' : 's'}'
        : '展开其余 $count 个文件';
  }

  static String get turnFileListCollapseLabel =>
      isCurrentEnglish ? 'Collapse files' : '收起文件清单';

  static String turnFileListRemainingLabel(int count) {
    return isCurrentEnglish
        ? '$count more file${count == 1 ? '' : 's'}'
        : '另有 $count 个文件';
  }

  static String get turnFileListReviewAllLabel =>
      isCurrentEnglish ? 'View all changes' : '查看全部改动';

  static String soundApprovalBody(String title, String? command) {
    final normalizedCommand = command?.trim();
    if (normalizedCommand == null || normalizedCommand.isEmpty) {
      return isCurrentEnglish
          ? '$title has a new auth request'
          : '$title 有新的授权请求等待处理';
    }
    return isCurrentEnglish
        ? 'Auth request: $normalizedCommand'
        : '授权请求：$normalizedCommand';
  }

  static String soundCompletedBody(String title) {
    return isCurrentEnglish ? '$title completed' : '$title 已处理完成';
  }

  static String soundFailedBody(String title) {
    return isCurrentEnglish
        ? '$title failed. Open the App.'
        : '$title 执行失败，请打开 App 查看';
  }

  static const Map<String, String> _englishCompact = <String, String>{
    '当前代码': 'Code',
    '版本与升级': 'Updates',
    '体验偏好': 'Prefs',
    '授权规则': 'Rules',
    '自动授权规则': 'Rules',
    '模型配置': 'Model',
    '模型 API': 'Model API',
    '配置 Codex 和 Claude Code': 'Configure Codex and Claude Code',
    '配置': 'Config',
    '模型': 'Model',
    '概览': 'View',
    '诊断': 'Diag',
    '文件': 'Files',
    '会话概览': 'Overview',
    '会话诊断': 'Diag',
    '浏览当前工作区文件': 'Files',
    '查看改动文件': 'Changes',
    '回到最新': 'Latest',
    '重新连接': 'Reconnect',
    '返回首页': 'Home',
    '重新刷新': 'Refresh',
    '重新登录': 'Sign in',
    '复制任务描述': 'Copy',
    '重新发起': 'Restart',
    '恢复到主列表': 'Restore',
    '彻底删除': 'Delete',
    '隐藏任务': 'Hide',
    '展开目录': 'Expand folder',
    '收起目录': 'Collapse folder',
    '导入已有会话': 'Import',
    '切换目录': 'Folder',
    '允许目录': 'Roots',
    '切换': 'Change',
    '推理': 'Reason',
    '推理强度': 'Reasoning',
    '推理等级': 'Reasoning',
    '默认模型': 'Default',
    '默认': 'Default',
    '由 Provider 决定': 'Provider default',
    '请先配置模型': 'Configure model',
    '使用 Provider 当前默认配置': 'Provider default',
    '当前 Provider 没有可用模型': 'No models available',
    '当前会话模型': 'Session',
    'Codex 模型列表': 'Codex',
    'Gateway 模型列表': 'Gateway',
    '历史会话模型': 'History',
    '模型列表': 'Models',
    '使用 Gateway 当前默认配置': 'Gateway default',
    '应用到后续轮次': 'Apply',
    '按此配置重建': 'Rebuild',
    '批准一次': 'Approve',
    '总是允许': 'Always',
    '重试': 'Retry',
    '下载 APK': 'APK',
    '下载 IPA': 'IPA',
    '正在下载': 'Downloading',
    '更新说明': 'Notes',
    'Gateway 升级说明': 'Gateway',
    '改动': 'Changes',
    '加载前 300 行': 'Load 300',
    '加载更多': 'More',
    '引用此文件追问': 'Reference',
    '刷新': 'Refresh',
    '上一级': 'Up',
    '桌面看板': 'Board',
    '看板绑定': 'Pairing',
    '陪伴信息': 'Ambient',
    '天气城市': 'Weather',
    '查找看板': 'Find',
    '界面语言': 'Language',
    '界面主题': 'Theme',
    '字体大小': 'Text',
    '先处理待办授权或选择项': 'Handle pending items',
    '补充一句插话，实时调整当前这轮执行': 'Steer this turn',
    '等待当前活动轮同步完成': 'Wait for sync',
    '当前会话仅支持历史回看': 'Read-only',
    '继续追问，补充新的任务要求': 'Follow up',
    '全部': 'All',
    '状态': 'Status',
    '命令': 'Cmd',
    '授权': 'Auth',
    '执行': 'Run',
    '继续': 'Resume',
    '历史': 'History',
    '原始': 'Raw',
    '低': 'Low',
    '中': 'Medium',
    '高': 'High',
    '极高': 'XHigh',
    '超高': 'Ultra',
    '最高': 'Max',
    '最大': 'Max',
    '无推理': 'None',
    '极低': 'Minimal',
  };

  static const Map<String, String> _english = <String, String>{
    '端到端加密握手失败，请确认 Gateway 已升级。':
        'End-to-end encryption handshake failed. Verify the Gateway is up to date.',
    'Gateway 返回了无效的端到端加密握手数据。':
        'Gateway returned invalid end-to-end encryption handshake data.',
    '端到端加密安全码校验不一致。': 'E2EE safety number verification mismatch.',
    'Gateway 身份签名校验失败，连接已拒绝。':
        'Gateway identity signature verification failed. Connection rejected.',
    '检测到 Gateway 身份密钥变更，已拦截当前远程连接。':
        'Gateway identity key changed. Remote connection was blocked.',
    '已取消安全码确认，远程加密连接未建立。':
        'Safety number verification was cancelled. Encrypted connection not established.',
    '收到无效或重放的加密响应信封。':
        'Received an invalid or replayed encrypted response envelope.',
    '确认远程 Gateway 安全码': 'Verify remote Gateway safety number',
    '首次通过中继连接此 Gateway，请核对本机控制台显示的端到端安全码一致后再继续。':
        'Connecting to this Gateway via Relay for the first time. Verify the E2EE safety number matches your local Gateway console before continuing.',
    '确认并信任': 'Verify and trust',
    '检测到 Gateway 身份密钥变更': 'Gateway identity key changed',
    '此 Gateway 的端到端加密公钥与此前记录不一致，可能存在中间人攻击或 Gateway 已被重新安装。如非您本人重装 Gateway，请立即取消。':
        'The E2EE identity key for this Gateway no longer matches the pinned key. This may indicate a MITM attack or a reinstalled Gateway. Cancel immediately unless you reinstalled the Gateway.',
    '原安全码': 'Previous safety number',
    '当前安全码': 'Current safety number',
    'Gateway ID': 'Gateway ID',
    '仍要更新信任': 'Update trust anyway',
    '插话已提交': 'Steering message submitted',
    '连接可用，模型已响应。': 'Connection available. The model responded.',
    '填写模型 API 地址，留空使用提供方默认地址。':
        'Enter the model API URL, or leave it blank to use the provider default.',
    '请先配置模型提供方。': 'Configure a model provider first.',
    '连接测试繁忙，请稍后重试。': 'Connection tests are busy. Try again later.',
    'PI Agent 组件加载失败，请检查网络连接和 Gateway 运行权限后重试。':
        'Could not load Pi Agent. Check the network and Gateway permissions, then try again.',
    '模型连接超时，请稍后重试。': 'The model connection timed out. Try again later.',
    '配置的模型不可用，请检查模型提供方和默认模型。':
        'The configured model is unavailable. Check the provider and default model.',
    '模型未返回内容，请检查所选模型后重试。':
        'The model returned no content. Check the selected model and try again.',
    '模型认证失败，请检查 API Key 和访问权限。':
        'Model authentication failed. Check the API key and permissions.',
    '模型连接失败，请检查模型提供方、地址和凭据后重试。':
        'The model connection failed. Check the provider, URL and credentials, then try again.',
    '插话引导当前任务': 'Steer the current task',
    '在当前操作结束后补充要求': 'Add instructions after the current operation',
    '当前任务完成后处理': 'Process after the current task',
    '输入已排队': 'Input queued',
    '输入已送入模型': 'Input sent to the model',
    '输入未处理，已取消': 'Unprocessed input cancelled',
    '输入未送入，请重试': 'Input not sent; please retry',
    '新建文件': 'New file',
    '文件内容未变化': 'File content unchanged',
    '文件已写入，无法提供可靠差异': 'File saved; a reliable diff is unavailable',
    '已保存，下次继续对话时生效；当前任务不变。':
        'Saved for the next conversation turn. The current task is unchanged.',
    'PI 会话模型不可用': 'The selected Pi session model is unavailable.',
    'PI 模型不支持所选推理档位':
        'The Pi model does not support the selected thinking level.',
    'PI 配置校验繁忙，请稍后重试':
        'Pi configuration validation is busy. Please retry shortly.',
    'PI 配置保存繁忙，请稍后重试': 'Pi configuration saving is busy. Please retry shortly.',
    'PI 组件未安装，请先启动会话':
        'The Pi component is not installed. Start a session first.',
    'PI 会话仅支持模型和推理档位配置':
        'Pi sessions support only model and thinking-level settings.',
    'PI Provider配置已变化，请重新保存':
        'The Pi provider configuration has changed. Save again.',
    '当前模型不支持图片，请选择支持图片的模型':
        'This model does not support images. Choose a vision model.',
    '本轮图片总量过大，请压缩到2MiB以内':
        'Images exceed the 2 MiB limit. Compress them before sending.',
    '本轮图片编码后过大，请减少图片': 'Encoded images are too large. Send fewer images.',
    '图片无法解码，请重新上传有效图片': 'Unable to decode the image. Upload a valid image.',
    '图片尺寸过大或无效': 'Image dimensions are too large or invalid.',
    '图片格式无效，仅支持 PNG、JPEG、WebP 和 GIF':
        'Invalid image format. Use PNG, JPEG, WebP or GIF.',
    '输入上下文过长，请减少引用内容':
        'Input context is too long. Reduce the referenced content.',
    '输入文件正在处理中，请稍后重试': 'Input files are being processed. Please retry shortly.',
    '输入文件不可读取，请重新选择或上传':
        'Unable to read the input file. Select or upload it again.',
    '附件大小已变化，请重新上传': 'Attachment size has changed. Upload it again.',
    '附件不属于当前会话': 'The attachment does not belong to this session.',
    '附件抽取文本路径无效': 'Invalid extracted attachment text path.',
    '输入文件路径无效': 'Invalid input file path.',
    '输入文件路径必须为普通文件，不能包含符号链接':
        'Select a regular file without symbolic links in its path.',
    '输入文件路径已变化': 'The input file path has changed.',
    '输入文件过大或已变化': 'The input file is too large or has changed.',
    '输入文件已变化，请重新选择': 'The input file has changed. Select it again.',
    '引用文件不是有效UTF-8文本': 'The referenced file is not valid UTF-8 text.',
    '引用文件不是普通文本': 'The referenced file is not plain text.',
    '每轮最多选择5个附件和5个引用': 'Select up to 5 attachments and 5 references per turn.',
    '当前SDK不支持图片预检，请更新组件':
        'Image validation is unavailable. Update the component.',
    '加载失败，请重试': 'Loading failed. Please retry.',
    '历史补丁': 'Historical patch',
    '查看历史补丁': 'View historical patch',
    '部分历史补丁已回收': 'Some historical patch content is no longer retained',
    '当前显示补丁原文分页': 'Showing a page of patch source text',
    '差异预览已截断': 'Diff preview truncated',
    '文件已写入，可在工作区查看': 'File saved; view it in the workspace',
    '正在重试请求': 'Retrying request',
    '重试成功': 'Retry succeeded',
    '重试失败': 'Retry failed',
    '不可用': 'Unavailable',
    '修改任务配置': 'Edit task configuration',
    '修改配置': 'Edit configuration',
    '保存配置': 'Save configuration',
    '确认后从下一次执行生效，正在运行的任务保持原配置。':
        'Changes apply to the next run after confirmation. Running tasks keep their current settings.',
    '此任务沿用目标会话的 Provider 和模型。':
        'This task uses the target session’s Provider and model.',
    '请选择可用的 Provider。': 'Select an available Provider.',
    '请选择该 Provider 下的可用模型。': 'Select an available model for this Provider.',
    '请选择一至五个已就绪的通知渠道。': 'Select one to five ready notification channels.',
    '请检查通知渠道的连接和接收人，或选择仅在会话中显示。':
        'Check the channel connection and recipient, or choose conversation only.',
    '模型能力已变化，请重新选择模型后保存。':
        'Model capabilities changed. Select a model again before saving.',
    '任务配置暂不可用，请重试。': 'Task configuration is unavailable. Try again.',
    '修改草稿已生成，请在会话中确认。':
        'An update draft is ready. Confirm it in the conversation.',
    '仅在会话中显示': 'Conversation only',
    '推送到通知渠道': 'Send to notification channels',
    '通知方式': 'Notifications',
    '没有可用通知渠道': 'No available notification channels',
    '原通知渠道': 'Previous notification channel',
    '原 Provider': 'Previous Provider',
    '待确认渠道': 'Channel to review',
    '待选择': 'Select an option',
    '等待重启': 'Awaiting restart',
    '校验安装': 'Verify installation',
    '检查更新': 'Check for updates',
    '更新 Gateway': 'Update Gateway',
    'Gateway 更新': 'Gateway update',
    '正在检查更新': 'Checking for updates',
    '正在下载并安装': 'Downloading and installing',
    '正在校验安装': 'Verifying installation',
    '安装完成，等待重启': 'Installed, waiting for restart',
    '正在重连 Gateway': 'Reconnecting to Gateway',
    '正在确认安装状态': 'Confirming installation status',
    '新版本已生效': 'New version is running',
    '更新未完成': 'Update incomplete',
    '请重新检查更新状态': 'Check the update status again',
    '请在部署设备上更新': 'Update on the host device',
    '发现新版本': 'Update available',
    '已是最新版本': 'Up to date',
    '当前运行版本': 'Running version',
    '目标版本': 'Target version',
    '重启并生效': 'Restart to apply',
    '下载并安装': 'Download and install',
    '重试安装': 'Retry installation',
    '安装已完成，点击“重启并生效”后启用新版本。':
        'Installation is complete. Tap “Restart to apply” to use the new version.',
    '重启会短暂断开连接，正在运行的任务可能中断。是否继续？':
        'Restarting briefly disconnects the Gateway and may interrupt running tasks. Continue?',
    '此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。':
        'This Gateway is not installed globally with npm. Update it on its host device.',
    '此 Gateway 暂不支持应用内更新，请先在部署设备上升级。':
        'This Gateway does not support in-app updates yet. Upgrade it on its host device first.',
    '查看更新状态': 'View update status',
    'Gateway 更新状态已变化，请重新检查。': 'Gateway update status has changed. Check again.',
    '无法获取可用更新，请稍后重新检查。': 'Could not check for updates. Try again later.',
    '没有 npm 安装权限，请在部署设备上检查安装目录权限。':
        'npm installation permission is missing. Check the installation directory permissions on the host device.',
    '更新校验失败，请重新安装。': 'Update verification failed. Install it again.',
    '安装超时，请检查网络后重试。':
        'Installation timed out. Check your connection and try again.',
    '无法重启 Gateway，请重试或在部署设备上重启服务。':
        'Could not restart Gateway. Retry or restart the service on its host device.',
    '安装失败，请检查网络和 npm 安装权限后重试。':
        'Installation failed. Check the network and npm permissions, then retry.',
    '无法读取更新状态，请检查连接后重新检查。':
        'Could not read update status. Check your connection and try again.',
    '尚未确认新版本生效，请检查 Gateway 服务后重新检查。':
        'The new version has not been confirmed. Check the Gateway service and try again.',
    '尚未确认安装是否开始，请检查连接后重新检查。':
        'Could not confirm whether installation started. Check your connection and try again.',
    '收起文件清单': 'Collapse file list',
    "网关返回了无法识别的文件操作结果。":
        "The gateway returned an unrecognized file operation result.",
    "当前网关暂不支持按轮撤销，请升级网关后重试。":
        "Upgrade the gateway to undo changes from a turn.",
    "文件操作失败，请重新检查后重试。":
        "The file operation failed. Check the files and try again.",
    "已撤销本轮文件修改。": "File changes from this turn have been undone.",
    "已恢复本轮文件修改。": "File changes from this turn have been restored.",
    "已恢复到上次操作前的文件状态。":
        "Files have been restored to their state before the interrupted operation.",
    "无法确认操作结果，请检查连接后重新查询。":
        "The result could not be confirmed. Check your connection and check again.",
    "恢复修改": "Restore changes",
    "恢复操作前状态": "Restore previous state",
    "撤销本轮修改": "Undo this turn",
    "恢复本轮修改": "Restore this turn",
    "将重新应用本轮的文件修改，聊天记录保留。":
        "Reapply the file changes from this turn. Chat history is kept.",
    "上次操作未完成，将恢复到该操作开始前的文件状态。":
        "The previous operation was interrupted. Restore files to their state before it started.",
    "将撤销以下文件在本轮的修改，聊天记录保留。":
        "Undo this turn’s changes to the following files. Chat history is kept.",
    "本轮文件修改": "File changes from this turn",
    "正在检查文件状态…": "Checking file state…",
    "查看全部文件": "Show all files",
    "重新检查": "Check again",
    "重试操作": "Retry operation",
    "本轮没有可用的撤销记录，无法还原当时的文件内容。": "No undo record is available for this turn.",
    "当前 Agent 尚未提供可安全撤销的完整轮次记录。":
        "This agent does not yet provide complete records for safely undoing a turn.",
    "本轮修改记录不完整，暂时无法撤销。":
        "This turn’s change record is incomplete and cannot be undone.",
    "本轮包含暂不支持撤销的文件或差异格式。":
        "This turn contains files or diff formats that cannot be undone.",
    "本轮修改超出撤销记录容量，暂时无法撤销。": "This turn exceeds the undo record capacity.",
    "本轮包含无法安全访问的文件路径。":
        "This turn contains file paths that cannot be safely accessed.",
    "文件已有后续修改或与记录不匹配，请先处理冲突。":
        "Files have changed since this turn. Resolve the conflicts before continuing.",
    "这个工作区还有任务或文件操作正在进行，请稍后重试。":
        "A task or file operation is running in this workspace. Try again later.",
    "正在保存本轮修改记录，请稍后重试。":
        "This turn’s changes are still being saved. Try again shortly.",
    "文件状态或预览已变化，请重新检查后确认。":
        "The file state or preview has changed. Check again before confirming.",
    "操作请求与上次记录不同，请重新打开确认。":
        "This request differs from the previous operation. Reopen the confirmation.",
    "无法保存撤销记录，请检查磁盘空间与文件权限。":
        "Unable to save the undo record. Check disk space and file permissions.",
    "上次文件操作未完成，请先恢复到操作前状态。":
        "The previous file operation was interrupted. Restore its original state first.",
    "撤销请求无效，请重新打开确认。": "The undo request is invalid. Reopen the confirmation.",
    '差异': 'Diff',
    '更多': 'More',
    '查看详情': 'View details',
    '当前代码': 'Current code',
    '工作区当前文件': 'Current workspace file',
    '复制全文': 'Copy all',
    '复制差异': 'Copy diff',
    '已复制全文': 'Content copied',
    '旧行号 / 新行号': 'Old / new lines',
    '纯文本': 'Plain text',
    '接上页': 'Continued',
    '跳转到页': 'Go to page',
    '跳转': 'Go',
    '请输入有效页码': 'Enter a valid page number',
    '加载失败，点击重试': 'Loading failed. Tap to retry',
    '此文件不支持代码预览': 'Code preview is unavailable for this file',
    '暂无差异内容': 'No diff available',
    '文件不在当前工作区内': 'This file is outside the current workspace',
    '无法读取文件': 'Unable to read file',
    '差异加载失败': 'Unable to load diff',
    '差异较大，可分段阅读': 'This large diff can be read in sections',
    '加载差异': 'Load diff',
    '加载更多差异': 'Load more diff',
    '加载失败，查看详情': 'Loading failed. View details',
    '当前文件暂时无法读取，可切回差异查看改动':
        'The current file is unavailable. Switch to Diff to review the changes.',
    '待回答': 'Awaiting answer',
    '正在确认发送': 'Confirming delivery',
    '发送结果待确认': 'Delivery unconfirmed',
    '已回答': 'Answered',
    '本轮已结束': 'This turn has ended',
    '已关闭': 'Closed',
    '自己填写': 'Write your own',
    '暂不回答': 'Skip this question',
    '取消提问': 'Cancel question',
    '填写你的回答': 'Enter your answer',
    '提交回答': 'Submit answers',
    '继续回答': 'Answer and continue',
    '回答问题': 'Answer questions',
    '查看回答': 'View answers',
    '发送中…': 'Sending…',
    '回答后会继续此会话': 'Your answer will continue this conversation.',
    '请回答每个问题，或明确选择暂不回答': 'Answer every question or explicitly skip it.',
    '请至少填写一个回答': 'Provide at least one answer.',
    '回答内容过长，请精简后再提交': 'Your answer is too long. Shorten it and try again.',
    '回答可能已发送，请先检查会话消息，避免重复发送':
        'Your answer may have been sent. Check the conversation before sending it again.',
    '当前任务仍在进行，请在任务结束后继续回答':
        'The task is still running. Answer after it finishes.',
    '回答发送失败，请重试': 'Could not send your answer. Try again.',
    '分支到新聊天': 'Branch in new chat',
    '沿用当前 Provider': 'Keep current provider',
    '创建分支': 'Create branch',
    '使用对话摘录？': 'Use conversation excerpts?',
    '使用对话摘录': 'Use excerpts',
    '原 Provider 未能整理上下文。可以把截至这条回复的对话摘录交给所选模型。':
        'The original provider could not summarize this chat. You can send excerpts through this reply to the selected model instead.',
    '新聊天会带上截至这条回复的摘要，等你发言再继续。':
        'The new chat will include a summary through this reply and wait for your next message.',
    '没有可接手的 Provider，请先配置并启用模型。':
        'No provider is available to take over. Configure and enable a model first.',
    '从这里分支': 'Branch from here',
    '正在创建分支': 'Creating branch',
    '承接最近完成的上下文': 'Continue from the last finished turn',
    '分支自': 'Branched from',
    '原聊天': 'Original chat',
    '返回原聊天': 'Open original chat',
    '查看分支来源': 'View the source conversation',
    '共用当前工作目录': 'Shares the current working directory',
    '分支聊天': 'Branched chat',
    '消息操作': 'Message actions',
    '创建分支失败': 'Failed to create branch',
    '当前网关暂不支持分支到新聊天，请升级网关后重试。':
        'This gateway does not support branching yet. Upgrade it and try again.',
    '原聊天暂时无法打开，当前分支可以继续使用。':
        'The original chat is unavailable. You can still continue this branch.',
    '请等第一轮回复完成后再分支': 'Wait for the first reply to finish before branching.',
    '这轮回复尚未完成，请选择之前的回复': 'This turn is still running. Choose an earlier reply.',
    '这段历史缺少完整轮次记录，暂时无法分支，请刷新后重试':
        'This history has no complete turn record. Refresh and try again.',
    '正在创建分支，请稍后重试': 'A branch is being created. Please try again shortly.',
    '未能完整继承上下文，请稍后重试':
        'The context could not be fully inherited. Please try again.',
    '对话': 'Conversations',
    '研发': 'Development',
    '验证码': 'Verification code',
    '请输入验证码': 'Enter the verification code',
    '算术验证': 'Math check',
    '请输入答案': 'Enter the answer',
    '刷新验证码': 'Refresh verification code',
    '获取验证码失败': 'Failed to load verification code',
    '验证码响应缺少必要信息，请刷新后重试。':
        'The verification response is missing required fields. Refresh and try again.',
    '获取验证码超时，请检查网关连接后重试。':
        'Loading the verification code timed out. Check the Gateway connection and try again.',
    '验证码已刷新，请重新输入后登录。':
        'The verification code was refreshed. Enter it again before signing in.',
    '专业浅色': 'Professional Light',
    'Codex 风格': 'Codex Style',
    '清爽白底与简洁列表，专注对话与代码。':
        'A clean white canvas and simple lists for focused work.',
    '清爽、可信，适合产品截图和日常使用。':
        'Clean and trustworthy, suitable for product screenshots and daily use.',
    '开发者深色': 'Developer Dark',
    '低眩光工作台，适合长任务监控和夜间使用。':
        'A low-glare workspace for long-running tasks and night use.',
    '小': 'Small',
    '更紧凑，适合小屏或信息密度优先。':
        'More compact, suitable for small screens or dense information.',
    '标准': 'Standard',
    '使用 rCoding 默认字号。': 'Use the default rCoding text size.',
    '大': 'Large',
    '提高会话正文和设置页阅读舒适度。': 'Improve readability for conversations and settings.',
    '特大': 'Extra large',
    '适合长文本阅读，界面会保留换行空间。':
        'Better for long text, with extra space reserved for wrapping.',
    '界面语言': 'Interface language',
    '跟随系统': 'Follow system',
    '自动匹配手机的浅色或深色外观。':
        'Match the phone light or dark appearance automatically.',
    '自动使用手机系统语言，暂不支持时回退中文。':
        'Use the phone system language automatically, falling back to Chinese when unsupported.',
    '中文': 'Chinese',
    '固定使用简体中文界面。': 'Always use the Simplified Chinese interface.',
    'English': 'English',
    'Use the English interface.': 'Use the English interface.',
    '选择后立即生效，会同时影响系统菜单、按钮和固定提示文案。':
        'Changes take effect immediately and apply to system menus, buttons, and fixed prompts.',
    '界面主题': 'Interface theme',
    '两套主题共享同一套页面结构，只切换色调和明暗关系。':
        'Both themes share the same layout and only change colors and lightness.',
    '字体大小': 'Text size',
    '会话正文预览': 'Conversation preview',
    'Agent 正在处理任务，等待授权时会在这里展示清晰的操作提示。':
        'The agent is working on a task. When authorization is needed, clear action prompts appear here.',
    '已开启关键状态提示音，并播放系统通知音。':
        'Critical status sounds are enabled and the system notification sound has been played.',
    '已播放系统通知音，请确认通知音量和系统通知权限。':
        'The system notification sound has been played. Check notification volume and permissions.',
    '后台守候切换失败：': 'Failed to switch background guard: ',
    '授权申请、完成、失败会使用系统通知音提醒。':
        'Authorization requests, completions, and failures use system notification sounds.',
    '当前系统无需单独授权，提醒会使用系统通知音。':
        'This system does not require separate permission; alerts will use system notification sounds.',
    '通知权限已开启，锁屏和通知栏可收到系统通知音提醒。':
        'Notification permission is enabled. Lock screen and notification shade alerts can play system sounds.',
    '通知权限未开启，只能尽量播放前台系统音，锁屏提醒可能不可用。':
        'Notification permission is off. Foreground sounds may play, but lock screen alerts may not work.',
    '正在切换后台守候状态...': 'Switching background guard status...',
    '正在更新系统悬浮状态...': 'Updating system overlay status...',
    '开启后通知栏会常驻任务状态，锁屏后继续同步 Gateway。':
        'When enabled, task status stays in notifications and keeps syncing with the Gateway after lock.',
    '离开 rCoding 后也能快速查看和打开近期会话。':
        'Quickly view and open recent sessions while rCoding is in the background.',
    '无法读取体验偏好': 'Unable to read experience preferences',
    '重新加载': 'Reload',
    '展开目录': 'Expand folder',
    '收起目录': 'Collapse folder',
    '显示': 'Display',
    '提醒': 'Alerts',
    '关键状态提示音': 'Critical status sounds',
    '后台守候': 'Background guard',
    '会话切换': 'Session switching',
    '会话快速切换': 'Quick session switch',
    '在会话页边缘显示进行中和最近使用的会话。':
        'Show active and recently used sessions along the edge of the conversation screen.',
    '显示在其他应用上层': 'Display over other apps',
    '通知权限': 'Notification permission',
    '重新检查或申请系统通知权限。': 'Recheck or request system notification permission.',
    '试听通知音': 'Preview notification sound',
    '播放一次系统通知音，确认音量和提醒通道。':
        'Play the system notification sound once to confirm volume and alert channel.',
    '调试': 'Debug',
    '详细原始事件': 'Detailed raw events',
    '隐私': 'Privacy',
    '匿名使用统计': 'Anonymous usage statistics',
    '每天发送一次 App 版本和手机型号，不含会话内容、账号或设备标识。':
        'Sends the app version and phone model once a day. No conversations, accounts, or device identifiers.',
    '会话详情会加载完整底层事件，方便排查问题，但流量消耗更高。':
        'Session details will load all low-level events for debugging, with higher data usage.',
    '只加载聊天、命令、授权等阅读内容，减少底层调试数据传输。':
        'Only load readable chat, command, and authorization content to reduce debug data transfer.',
    '体验偏好': 'Experience preferences',
    '请先填写域名或 IP，再执行连接自检。':
        'Enter a domain or IP address before running the connection self-test.',
    '请先填写 Gateway 地址，再执行连接自检。':
        'Enter the Gateway address before running the connection self-test.',
    '连接网关': 'Connect to Gateway',
    '连接你的开发空间，随时继续当前任务。':
        'Connect to your workspace and continue where you left off.',
    '支持局域网、HTTPS 域名和 Relay 地址。':
        'Supports local networks, HTTPS domains, and Relay addresses.',
    '输入 Gateway 地址和账号信息，连接后即可进入任务列表。':
        'Enter the Gateway address and account details to open your tasks.',
    '登录后可查看任务状态并继续会话。':
        'Sign in to review task status and continue your sessions.',
    '等待确认': 'Detecting',
    '局域网直连': 'Direct via LAN',
    '中继连接': 'Relay connection',
    '主地址直连': 'Direct via primary address',
    '已使用中继连接': 'Using relay connection',
    '测试版默认连接 8788，用于验证 Claude Code 新运行时。':
        'Test builds connect to port 8788 by default for the new Claude Code runtime.',
    '先确认网关可连通，再输入账号密码进入会话控制台。':
        'Confirm the Gateway is reachable, then enter your credentials to open the session console.',
    '域名或 IP': 'Domain or IP',
    '请输入域名或 IP': 'Enter a domain or IP',
    'Gateway 地址': 'Gateway address',
    '请输入 Gateway 地址': 'Enter the Gateway address',
    '支持域名、局域网 IP 和 Relay 地址。':
        'Supports domains, LAN IPs, and Relay addresses.',
    '只填写域名或 IP，端口单独填写':
        'Enter only the domain or IP. Put the port in its own field.',
    '端口': 'Port',
    '通常留空': 'Usually empty',
    '端口必须是 1-65535': 'Port must be 1-65535',
    '扫码登录': 'Scan to sign in',
    '扫码登录失败': 'QR sign-in failed',
    '扫码登录响应缺少认证信息。': 'The QR sign-in response is missing authentication data.',
    '扫码登录超时，请检查网络或重新刷新二维码。':
        'QR sign-in timed out. Check the network or refresh the QR code.',
    '这不是 rCoding Gateway 登录二维码':
        'This is not an rCoding Gateway sign-in QR code.',
    '检查中...': 'Checking...',
    '检测中...': 'Testing...',
    '连接自检': 'Self-test',
    '已填入 Gateway 地址和账号，请继续登录。':
        'Gateway address and account filled. Continue signing in.',
    '账号': 'Account',
    '请输入账号': 'Enter account',
    '密码': 'Password',
    '请输入密码': 'Enter password',
    '图形验证码': 'Captcha',
    '验证码加载中...': 'Loading captcha...',
    '暂无验证码': 'No captcha',
    '请输入图形验证码': 'Enter captcha',
    '请先刷新验证码': 'Refresh captcha first',
    '登录中...': 'Signing in...',
    '登录并进入': 'Sign in',
    '如果自检失败，通常先检查地址格式、8788 测试端口和远端测试网关进程是否已启动。':
        'If the self-test fails, check the address format, test port 8788, and whether the remote test Gateway is running.',
    '如果自检失败，通常先检查地址格式、8787 端口和远端网关进程是否已启动。':
        'If the self-test fails, check the address format, port 8787, and whether the remote Gateway is running.',
    'APK 下载完成，请继续安装。': 'APK downloaded. Continue installation.',
    '请允许安装应用后重试': 'Allow app installation and try again',
    '安装器打开失败': 'Failed to open installer',
    '当前平台不支持直接安装 APK': 'This platform cannot install APKs directly',
    'APK 地址无效': 'Invalid APK URL',
    '无法准备下载目录': 'Unable to prepare the download folder',
    'APK 下载失败': 'APK download failed',
    'APK 下载超时，请检查网络后重试。':
        'APK download timed out. Check the network and try again.',
    '连接详情': 'Connection details',
    '当前通过 rCoding 中继服务器连接 Gateway。':
        'Connected to Gateway through the rCoding relay server.',
    '当前连接': 'Current connection',
    '实际地址': 'Actual address',
    '本次连接时间': 'Connected at',
    '检查 Gateway 服务和当前连接状态':
        'Check the Gateway service and current connection status',
    '登录后可以在首页查看任务进展，并进入会话详情继续追问。':
        'After signing in, you can review task progress on the home screen and continue in session details.',
    '扫描 Console 登录二维码': 'Scan the Console sign-in QR code',
    '扫码后会自动写入主地址和局域网地址，并完成登录。':
        'Scanning fills the primary and LAN addresses, then signs you in.',
    '正在登录...': 'Signing in...',
    '自动优先局域网': 'Prefer LAN automatically',
    '只用主地址': 'Primary address only',
    '只用局域网': 'LAN only',
    '自动': 'Auto',
    '主地址': 'Primary',
    '局域网': 'LAN',
    '只用局域网时，需要先填写局域网地址。': 'Enter a LAN address before using LAN-only mode.',
    '当前推荐：': 'Recommended now: ',
    '可达': 'Reachable',
    '不可达': 'Unreachable',
    '网关连接': 'Gateway connection',
    'Gateway Web 管理台': 'Gateway Web Console',
    '在 App 内打开 Gateway 网页': 'Open the Gateway webpage in the app',
    '正在打开 Gateway Web 管理台': 'Opening Gateway Web Console',
    'Gateway Web 管理台加载失败': 'Failed to load Gateway Web Console',
    '页面加载失败，请重试。': 'The page failed to load. Try again.',
    '空间': 'Space',
    '默认空间': 'Default space',
    '当前空间连接': 'Current space connection',
    '空间名称': 'Space name',
    '添加空间': 'Add space',
    '最多可以保存 20 个空间。': 'You can save up to 20 spaces.',
    '当前没有可编辑的空间。': 'There is no space to edit.',
    '找不到要编辑的空间。': 'The space to edit could not be found.',
    '正在处理空间，请稍后重试。': 'A space operation is in progress. Try again shortly.',
    '找不到要切换的空间。': 'The selected space could not be found.',
    '找不到要删除的空间。': 'The space to delete could not be found.',
    '找不到要打开的空间。': 'The requested space could not be found.',
    '切换空间': 'Switch space',
    '切换空间失败，请重试。': 'Unable to switch spaces. Try again.',
    '请填写空间名称。': 'Enter a space name.',
    '空间名称已存在。': 'That space name already exists.',
    '暂时无法创建空间，请重试。': 'Unable to create the space right now. Try again.',
    '会话暂不可用，可能已被移除。': 'This session is unavailable and may have been removed.',
    '系统悬浮状态未知。': 'System overlay status is unavailable.',
    '当前平台暂不支持系统悬浮。': 'System overlays are not supported on this platform.',
    '系统悬浮切换失败，请稍后重试。':
        'Unable to change system overlay settings. Try again later.',
    '切换后将加载该空间的会话和配置。': 'Sessions and settings from this space will be loaded.',
    '切换到此空间': 'Switch to this space',
    '删除空间': 'Delete space',
    '正在删除...': 'Deleting...',
    '删除空间失败，请重试。': 'Unable to delete the space. Try again.',
    '将清除这个空间在手机上的登录信息和本地缓存，不会删除 Gateway 上的会话与数据。':
        'This removes the sign-in data and local cache for this space from your phone. Sessions and data on the Gateway will not be deleted.',
    '例如：家庭电脑': 'For example: Home computer',
    '每个空间保存独立的 Gateway 地址、账号和登录信息。':
        'Each space keeps separate Gateway addresses, account, and sign-in data.',
    '扫描二维码添加': 'Add with QR code',
    '手动登录 Gateway': 'Sign in manually',
    '移除当前空间': 'Remove current space',
    '将清除这个空间保存在手机上的登录信息。':
        'This removes the sign-in data for this space from your phone.',
    '移除': 'Remove',
    '正在移除...': 'Removing...',
    '清除当前空间在手机上的登录信息': 'Remove this space’s sign-in data from your phone',
    '同一局域网内可优先使用内网地址，外出时自动回到主地址。':
        'Use the LAN address first on the same network and fall back to the primary address when away.',
    '局域网地址': 'LAN address',
    '连接方式': 'Connection mode',
    '保存中...': 'Saving...',
    '保存': 'Save',
    '网关在线，可以继续登录。': 'Gateway is online. You can continue signing in.',
    '健康检查接口不存在，请确认网关版本和地址是否正确。':
        'The health check endpoint does not exist. Check the Gateway version and address.',
    '网关有响应，但状态异常（HTTP ': 'Gateway responded with an abnormal status (HTTP ',
    '）。': ').',
    '无法连接到网关，请检查地址、端口或远端服务是否已启动。':
        'Unable to connect to the Gateway. Check the address, port, or whether the remote service is running.',
    '无法连接到网关，请检查地址、端口或确认远端服务是否已启动。':
        'Unable to connect to the Gateway. Check the address, port, or confirm the remote service is running.',
    '连接网关超时，请检查网络或确认远端服务是否已启动。':
        'Gateway connection timed out. Check the network or whether the remote service is running.',
    '登录失败': 'Sign-in failed',
    '验证码加载失败': 'Failed to load captcha',
    '验证码加载超时，请检查网络或确认远端服务是否已启动。':
        'Captcha loading timed out. Check the network or whether the remote service is running.',
    '网关返回了无法识别的验证码数据。': 'Gateway returned unrecognized captcha data.',
    '登录超时，请检查网络或确认远端服务是否已启动。':
        'Sign-in timed out. Check the network or whether the remote service is running.',
    '已选择只用局域网，但还没有填写局域网地址。':
        'LAN-only mode is selected, but no LAN address has been entered.',
    '网关地址格式不正确，请只填写域名或端口，例如 https://rcoding.hmos.site 或 http://192.0.2.10:8787':
        'Invalid Gateway address. Enter only a domain or endpoint, such as https://rcoding.hmos.site or http://192.0.2.10:8787.',
    '网关地址格式不正确，请填写 Gateway 根地址或 Relay 地址，例如 http://192.0.2.10:8787 或 https://relay.rcodex.org/gw-1234567890abcdef':
        'Invalid Gateway address. Enter a Gateway root URL or Relay address, such as http://192.0.2.10:8787 or https://relay.rcodex.org/gw-1234567890abcdef.',
    '创建会话需要工作区路径和任务描述。':
        'Creating a session requires a workspace path and task description.',
    '当前 Codex 版本不支持日常助手，请升级后再试。':
        'This Codex version does not support Daily Assistant. Upgrade Codex and try again.',
    '暂时无法确认 Codex 版本，不能创建日常助手。':
        'The Codex version cannot be verified right now, so Daily Assistant cannot be created.',
    '当前 Gateway 暂不支持日常助手。':
        'This Gateway does not support Daily Assistant yet.',
    '正在确认日常助手能力。': 'Checking Daily Assistant support.',
    '日常助手仅支持 png、jpg、jpeg、gif 和 webp 图片。':
        'Daily Assistant supports only png, jpg, jpeg, gif, and webp images.',
    '请输入任务描述。': 'Enter a task description.',
    '创建研发会话需要工作区路径。': 'A workspace path is required for a development session.',
    '执行会话尚未同步，请稍后再试。':
        'The execution session has not synced yet. Try again shortly.',
    '研发会话': 'Development session',
    '日常助手': 'Daily Assistant',
    '新建会话配置': 'New session settings',
    '应用到新会话': 'Apply to new session',
    '导入已有会话': 'Import existing session',
    '按工作区目录整理，每个目录显示最近 10 个会话。可回放 Codex 和 Claude Code 的主要历史。':
        'Grouped by workspace. Each folder shows its 10 most recent sessions, with key Codex and Claude Code history available for replay.',
    '搜索目录或会话': 'Search folders or sessions',
    '清除搜索': 'Clear search',
    '未指定目录': 'Unspecified folder',
    '复制完整路径': 'Copy full path',
    '路径已复制': 'Path copied',
    '会尝试回放 Codex 和 Claude Code 的最近 5 轮主要历史；Claude Code 历史当前只支持回看。':
        'Attempts to replay the last 5 major turns from Codex and Claude Code. Claude Code history is currently read-only.',
    '当前没有可导入的已有会话。': 'No existing sessions are available to import.',
    '导入来源': 'Import sources',
    '按来源筛选': 'Filter by source',
    '全部来源': 'All sources',
    '导入说明': 'About importing',
    '来源是创建历史会话的 Agent，例如 Codex 或 Claude Code。':
        'The source is the agent that created the session, such as Codex or Claude Code.',
    '每个目录显示最近 10 条，搜索仅查找当前已加载的会话。':
        'Each folder shows its 10 most recent sessions. Search covers loaded sessions only.',
    '长按目录可复制完整路径。': 'Long-press a folder to copy its full path.',
    '每个目录最近 10 条': '10 most recent sessions per folder',
    '没有匹配的会话': 'No matching sessions',
    '当前列表中没有此来源的会话': 'No sessions from this source in the current list',
    '查看来源状态': 'View source status',
    '可查看历史': 'History available',
    '仅关联会话': 'Link session only',
    '可导入': 'Importable',
    '暂无历史': 'No history',
    '暂不支持导入': 'Import not supported',
    '可以选择并导入此运行时的历史会话。':
        'You can select and import session history from this runtime.',
    '当前没有可导入的历史会话。': 'No importable session history is currently available.',
    '当前不支持导入此运行时的外部历史会话。':
        'Importing external session history from this runtime is not supported yet.',
    '请先在模型管理中启用此 Provider。': 'Enable this provider in Models first.',
    'Claude 历史': 'Claude history',
    '可回放历史': 'Replayable history',
    '仅导入 thread': 'Import thread only',
    '已复制任务描述，可重新发起新会话。':
        'Task description copied. You can start a new session from it.',
    '已回填工作区和任务描述，可直接创建新会话继续处理。':
        'Workspace and task description filled in. You can create a new session to continue.',
    '取消': 'Cancel',
    '隐藏任务': 'Hide task',
    '隐藏后，这条任务会从主列表移到“隐藏任务”区域，但历史和详情仍会保留。':
        'After hiding, this task moves from the main list to Hidden Tasks. History and details are kept.',
    '确认隐藏': 'Hide',
    '删除任务': 'Delete task',
    '删除后，这条任务的会话记录、审批记录、选择题记录和事件历史都会一起清掉，且不能恢复。':
        'Deleting removes this session, approvals, choices, and event history. This cannot be undone.',
    '确认删除': 'Delete',
    '管理': 'Manage',
    '关闭管理': 'Close management',
    '全选': 'Select all',
    '取消全选': 'Clear all',
    '彻底删除所选任务': 'Delete selected tasks',
    '收起隐藏任务': 'Collapse hidden tasks',
    '展开隐藏任务': 'Expand hidden tasks',
    '时间未知': 'Unknown time',
    '刚刚活跃': 'Active just now',
    '默认工作区': 'Default workspace',
    '正在刷新': 'Refreshing',
    '连接异常': 'Connection issue',
    '待你确认': 'Needs confirmation',
    '正在处理': 'Processing',
    '已连接': 'Connected',
    '连接遇到问题': 'Connection problem',
    '空闲中，可以开始新任务': 'Idle. You can start a new task.',
    '空闲中': 'Idle',
    '等待子 Agent': 'Waiting for sub-agents',
    '请检查网关连接。': 'Check the Gateway connection.',
    '优先处理等待授权的任务。': 'Handle tasks waiting for authorization first.',
    '任务正在执行。': 'Tasks are running.',
    '可以开始新任务。': 'You can start a new task.',
    '桌面看板': 'Desktop board',
    '扫码绑定 ESP32 小屏': 'Scan to pair an ESP32 display',
    '服务诊断': 'Service diagnostics',
    '版本与升级': 'Versions and updates',
    '查看 App / Gateway 版本': 'View App / Gateway versions',
    '提示音、后台守候、原始事件': 'Sounds, background guard, raw events',
    '授权规则': 'Authorization rules',
    '管理本机自动确认范围': 'Manage local auto-approval scope',
    '退出登录': 'Sign out',
    '清除当前登录状态': 'Clear current sign-in state',
    '已配置局域网': 'LAN configured',
    '未配置局域网': 'LAN not configured',
    '设置': 'Settings',
    '连接、版本、偏好和授权': 'Connection, versions, preferences, and authorization',
    '优先处理': 'Priority',
    '正在执行': 'Running',
    '不可恢复': 'Not recoverable',
    '现在可继续': 'Can continue',
    '有一个会话': 'A session',
    '查看': 'View',
    '正在加载文档': 'Loading document',
    '退出后会清除当前登录状态，重新使用需要再次连接网关。':
        'Signing out clears the current sign-in state. You will need to reconnect to the Gateway.',
    '等待你的授权，处理后会继续执行。':
        'Waiting for your authorization. It will continue after you respond.',
    '正在继续执行上一轮任务，现在更适合先观察输出。':
        'Continuing the previous turn. It is better to watch the output for now.',
    '最近一轮执行失败，建议进入详情回看原因。':
        'The latest turn failed. Open details to review the reason.',
    '原始线程已失效，当前只能回看历史记录。':
        'The original thread is no longer valid. This is read-only history now.',
    '可以继续追问，接着推进之前的任务。':
        'You can ask a follow-up and continue the previous task.',
    '当前只适合回看历史，不再继续执行。':
        'This is only suitable for reviewing history and will not continue.',
    '全部': 'All',
    '待授权': 'Pending',
    '执行中': 'Running',
    '可继续': 'Resumable',
    '新建会话': 'New session',
    'Agent 模式': 'Agent mode',
    '选择 Agent 模式': 'Choose agent mode',
    '正在加载 Agent 模式...': 'Loading agent modes...',
    '默认模式': 'Default mode',
    '跟随 Harness 默认模式': 'Use the Harness default mode',
    'Agent 模式暂时不可用': 'Agent modes are temporarily unavailable',
    'Harness 原生 Agent 模式': 'Harness native agent mode',
    '请选择 DeepSeek Harness Provider。': 'Choose a DeepSeek Harness provider.',
    '加载 Agent 模式失败': 'Failed to load agent modes',
    '网关返回了无法识别的 Agent 模式数据。':
        'The Gateway returned unrecognized agent mode data.',
    '推理': 'Reasoning',
    '配置': 'Config',
    '模型配置': 'Model config',
    '模型 API': 'Model API',
    '配置 Codex API 和模型': 'Configure Codex API and models',
    'Codex 官方': 'Official Codex',
    'OpenAI 兼容 API': 'OpenAI-compatible API',
    '原 Provider 不可用，请重新选择':
        'The selected provider is unavailable. Choose another provider',
    '原 Provider 不可用，请重新选择。':
        'The selected provider is unavailable. Choose another provider.',
    '使用 ChatGPT 账号登录官方 Codex，无需填写 API Key。':
        'Sign in to official Codex with your ChatGPT account. No API key is required.',
    '登录官方账号': 'Sign in to official account',
    '刷新账号状态': 'Refresh account status',
    '取消授权': 'Cancel authorization',
    '退出官方账号': 'Sign out of official account',
    '退出': 'Sign out',
    '官方账号已登录': 'Official account signed in',
    '官方账号': 'Official account',
    '暂时无法读取账号状态，请重试。': 'Could not read account status. Try again.',
    '打开授权页面': 'Open authorization page',
    '打开授权页面并输入以下代码：': 'Open the authorization page and enter this code:',
    '复制授权码': 'Copy authorization code',
    '授权已超时，请重新登录。': 'Authorization timed out. Sign in again.',
    '无法发起官方登录，请确认没有正在执行的任务后重试。':
        'Could not start sign-in. Finish active tasks and try again.',
    '官方 Codex 未启用，请先开启“启用 Provider”并点击保存。':
        'Official Codex is disabled. Enable the provider switch and tap Save first.',
    '启用设置尚未保存，请先点击下方“保存”后再登录。':
        'Provider enable change is not saved yet. Tap Save below before signing in.',
    '官方 Codex 未启用，请先启用并保存配置后再试。':
        'Official Codex is disabled. Enable and save the provider configuration first.',
    '官方 Codex 正在使用，请结束当前任务后再修改登录状态。':
        'Official Codex is in use. Finish the current task before changing sign-in state.',
    '未安装 Codex 运行时，请先在 Provider 页面安装后重试。':
        'Codex runtime is not installed. Install it from the Provider page and try again.',
    '运行中的 Codex 实例已达上限，请结束空闲会话后重试。':
        'Maximum active Codex instances reached. End an idle session and try again.',
    '官方 Codex 运行端口被占用，请检查端口冲突后重试。':
        'Official Codex runtime port is already in use. Resolve the port conflict and try again.',
    '官方 Codex 服务响应超时，请稍后重试。': 'Official Codex timed out. Try again shortly.',
    '官方登录返回了无效的授权信息，请重试。':
        'Official sign-in returned invalid authorization data. Try again.',
    '官方登录暂不可用，请稍后重试。':
        'Official sign-in is temporarily unavailable. Try again later.',
    '取消授权失败，请稍后重试。': 'Could not cancel authorization. Try again later.',
    '退出后，官方 Codex 需要重新登录才能使用。':
        'Official Codex will require sign-in after you sign out.',
    '退出失败，请结束当前任务后重试。':
        'Could not sign out. Finish the current task and try again.',
    '无法打开授权页面，请在浏览器中完成授权。':
        'Could not open the authorization page. Complete authorization in your browser.',
    '保存后即可登录官方 Codex 账号。': 'Save to sign in to the official Codex account.',
    '账号授权': 'Account authorization',
    '保存后即可登录 Antigravity 账号。': 'Save to sign in to your Antigravity account.',
    'Antigravity 账号操作失败': 'Antigravity account action failed',
    '使用 Google 账号登录 Antigravity CLI。':
        'Sign in to Antigravity CLI with your Google account.',
    '尚未安装 Antigravity CLI，请先安装后再登录。':
        'Antigravity CLI is not installed yet. Install it first before signing in.',
    'Antigravity 账号已登录': 'Antigravity account signed in',
    'Antigravity CLI 未启用，请先开启“启用 Provider”并点击保存。':
        'Antigravity CLI is disabled. Enable the provider switch and tap Save first.',
    'Antigravity CLI 未启用，请先启用并保存配置后再试。':
        'Antigravity CLI is disabled. Enable and save the configuration first.',
    'Antigravity CLI 正在执行任务，请结束当前任务后再修改登录状态。':
        'Antigravity CLI has an active task. Finish it before changing sign-in state.',
    '未安装 Antigravity CLI，请先在 Provider 页面安装后重试。':
        'Antigravity CLI is not installed. Install it from the Provider page and try again.',
    '打开授权页面完成 Google 登录后，将页面显示的授权码或完整回调链接粘贴到下方并提交。':
        'Open the authorization page, complete Google sign-in, then paste the displayed code or full callback URL below.',
    '复制授权链接': 'Copy authorization link',
    '授权码或回调链接': 'Authorization code or callback URL',
    '粘贴授权码或授权落地页链接': 'Paste the authorization code or callback URL',
    '提交授权码': 'Submit code',
    '登录 Google 账号': 'Sign in with Google',
    '切换账号': 'Switch account',
    '退出账号': 'Sign out',
    '退出后，Antigravity CLI 需要重新登录才能使用。':
        'Antigravity CLI will require sign-in after you sign out.',
    '无法发起授权登录，请确认没有正在执行的任务后重试。':
        'Could not start authorization. Finish active tasks and try again.',
    '请粘贴完整的授权码或授权落地页链接。':
        'Paste the full authorization code or callback URL.',
    '授权验证失败，请重新发起授权。':
        'Authorization verification failed. Start sign-in again.',
    '登录授权会话已失效或超时，请重新发起授权。':
        'Authorization session expired. Start sign-in again.',
    '授权码无效或已过期，请重新获取授权链接后再试。':
        'Authorization code is invalid or expired. Generate a new link and try again.',
    'Antigravity 授权操作超时，请稍后重试。':
        'Antigravity authorization timed out. Try again shortly.',
    'Antigravity 授权失败，请重试。': 'Antigravity authorization failed. Try again.',
    'Antigravity 账号服务暂不可用，请稍后重试。':
        'Antigravity account service is temporarily unavailable. Try again later.',
    '当前账号备注': 'Account note',
    '可选：当前账号备注（如个人号/工作号）': 'Optional: account note (e.g. Personal / Work)',
    '保存备注': 'Save note',
    '账号备注已保存': 'Account note saved',
    '保存账号备注失败，请重试。': 'Could not save account note. Try again.',
    '账号备注需为单行文本且不超过 64 个字符。':
        'Account note must be a single line of at most 64 characters.',
    '配置 Codex 和 Claude Code': 'Configure Codex and Claude Code',
    'Agent Provider': 'Agent providers',
    '管理会话使用的模型与运行时': 'Manage models and runtimes used by sessions',
    'OpenAI 通用 API': 'OpenAI-compatible API',
    '选择 Provider 类型': 'Choose provider type',
    '使用 Codex CLI 官方或自定义 API':
        'Use Codex CLI with the official or a custom API',
    '接入 OpenAI 协议兼容服务': 'Connect an OpenAI-compatible service',
    '使用本机 Claude Code CLI': 'Use the local Claude Code CLI',
    '使用本机 Antigravity CLI': 'Use the local Antigravity CLI',
    '使用本机 DevEco Code CLI': 'Use the local DevEco Code CLI',
    'DevEco Code': 'DevEco Code',
    'DevEco Code CLI 连接成功；登录状态将在首次会话时验证。':
        'DevEco Code CLI is reachable. Sign-in will be checked when starting a session.',
    '文件读取': 'File read',
    'Antigravity CLI 连接成功；登录状态将在首次会话时验证。':
        'Antigravity CLI is reachable. Sign-in will be checked when starting a session.',
    '使用 PI Agent 多模型运行时': 'Use the PI Agent multi-model runtime',
    '使用 DeepSeek Harness 运行时': 'Use the DeepSeek Harness runtime',
    '新增 Provider': 'Add provider',
    '从 Codex 导入': 'Import from Codex',
    '使用已有的 Provider 配置': 'Use an existing provider configuration',
    'Gateway 主机': 'Gateway host',
    '粘贴配置片段': 'Paste configuration',
    '粘贴已移除密钥的 TOML 片段': 'Paste a TOML snippet without secrets',
    '预览配置': 'Preview configuration',
    '另存为': 'Save as',
    '同时导入此服务的密钥': "Includes this provider's key",
    '未导入密钥，可在导入后填写': 'No key included. You can add one after import.',
    '未发现自定义 Provider': 'No custom providers found',
    '确认导入': 'Confirm import',
    '导入 Provider 失败': 'Could not import provider',
    '当前': 'Current',
    '正在加载 Provider...': 'Loading providers...',
    '无法加载 Provider': 'Unable to load providers',
    '会话独立绑定': 'Per-session binding',
    '新建研发会话时可以选择具体 Provider，已有会话继续使用原配置。':
        'Choose a provider for each new development session. Existing sessions keep their original provider.',
    '还没有 Provider': 'No providers yet',
    '添加后即可在新建研发会话时选择。':
        'Add one to select it when creating a development session.',
    '基本信息': 'Basic information',
    '认证与模型': 'Authentication and models',
    '清除已保存密钥': 'Clear saved key',
    '每行一个模型，最多保留 256 个。': 'One model per line, up to 256 models.',
    'Provider 已保存。': 'Provider saved.',
    '连接可用。': 'Connection available.',
    '连接测试失败。': 'Connection test failed.',
    '模型列表已刷新。': 'Model list refreshed.',
    '删除 Provider': 'Delete provider',
    '删除后，新会话将不能再使用这个 Provider。':
        'New sessions cannot use this provider after it is deleted.',
    '请填写 Provider 名称。': 'Enter a provider name.',
    '测试中...': 'Testing...',
    '刷新中...': 'Refreshing...',
    '刷新模型': 'Refresh models',
    'Provider 标识': 'Provider ID',
    '运行目录': 'Runtime directory',
    '启用 Provider': 'Enable provider',
    '模型厂商': 'Model provider',
    '会话目录': 'Session directory',
    '信任模式': 'Trust mode',
    '允许工具': 'Allowed tools',
    '每行一个工具。': 'One tool per line.',
    '每行一个插件。': 'One plugin per line.',
    '选择 Provider': 'Choose provider',
    'Provider 加载失败': 'Failed to load providers',
    '没有可用的 Provider': 'No available providers',
    '正在确认这个会话绑定的 Provider 配置，历史内容仍可正常查看。':
        'Checking this session\'s provider configuration. History remains available.',
    '这个会话绑定的 Provider 配置已不存在，当前仅可回看历史。':
        'This session\'s provider configuration no longer exists. History is read-only.',
    '这个会话绑定的 Provider 配置已停用，启用后才能继续执行。':
        'This session\'s provider configuration is disabled. Enable it to continue.',
    '暂时无法确认这个会话的 Provider 配置，历史内容仍可查看，请稍后重试。':
        'Unable to verify this session\'s provider configuration. History remains available; try again later.',
    '配置检查中': 'Checking config',
    '配置缺失': 'Config missing',
    '配置已停用': 'Config disabled',
    '配置不可用': 'Config unavailable',
    '局域网连接失败': 'Local network connection failed',
    '登录已失效': 'Sign-in expired',
    '权限不足': 'Permission denied',
    '网关版本不兼容': 'Gateway version incompatible',
    '网关服务异常': 'Gateway service error',
    'Provider 数据异常': 'Provider data error',
    '仍有可继续的会话正在使用这个 Provider，请先保留该配置。':
        'Resumable sessions still use this provider. Keep this configuration for now.',
    '网关返回了无法识别的 Provider 数据。':
        'The Gateway returned unrecognized provider data.',
    '网关返回了无法识别的 Provider 测试结果。':
        'The Gateway returned an unrecognized provider test result.',
    'API 服务': 'API service',
    'Provider 名称': 'Provider name',
    '显示名称': 'Display name',
    '例如 GLM、OpenRouter': 'For example GLM or OpenRouter',
    '输入新的 API Key': 'Enter a new API key',
    '已保存密钥，留空会继续使用。': 'A key is saved. Leave this blank to keep using it.',
    '每行一个模型。测试连接成功后会自动填充。':
        'One model per line. A successful test fills this automatically.',
    '每行一个模型。': 'One model per line.',
    '连接可用，已读取模型列表。': 'Connection available. Model list loaded.',
    '没有读取到模型列表，可以手动填写模型后保存。':
        'No model list was loaded. You can enter models manually and save.',
    '模型 API 配置已保存。': 'Model API config saved.',
    '测试连接': 'Test connection',
    '启用 Claude Code': 'Enable Claude Code',
    'Claude 命令': 'Claude command',
    'Claude Home': 'Claude Home',
    '权限': 'Permissions',
    '权限模式': 'Permission mode',
    '请求批准': 'Ask for approval',
    '帮我批准': 'Auto approve',
    '完全访问': 'Full access',
    '选择权限模式': 'Choose permission mode',
    '当前 Provider 的权限由其自身配置管理':
        'Permissions for this provider are managed in its own configuration',
    'Claude Code 权限由其配置管理':
        'Claude Code permissions are managed in its configuration',
    '编辑外部文件和使用网络时询问。':
        'Ask before editing external files or using the network.',
    '风险操作交给 Codex 自动审查。': 'Let Codex automatically review risky actions.',
    '风险操作由当前 AI 助手自动审查。':
        'Let the current AI assistant automatically review risky actions.',
    '可访问网络和服务器上的文件。': 'Allow network access and access to files on the server.',
    '将在下一轮任务生效': 'Takes effect on the next turn',
    '权限已更新': 'Permission updated',
    '自动批准': 'Auto approve',
    '接受编辑': 'Accept edits',
    '跳过确认': 'Skip permissions',
    '计划': 'Plan',
    '不询问': 'Do not ask',
    'Claude Code 可用。': 'Claude Code is available.',
    'Claude Code 不可用，请检查配置。':
        'Claude Code is unavailable. Check the configuration.',
    'Claude Code 配置已保存。': 'Claude Code config saved.',
    '加载 Claude Code 配置失败': 'Failed to load Claude Code config',
    '测试 Claude Code 连接失败': 'Failed to test Claude Code connection',
    '保存 Claude Code 配置失败': 'Failed to save Claude Code config',
    '网关返回了无法识别的 Claude Code 配置。':
        'Gateway returned an unrecognized Claude Code config.',
    '描述你的需求…': 'Describe what you need…',
    '描述一下你现在要做什么': 'Describe what you want to do now',
    '切换': 'Change',
    '切换目录': 'Change folder',
    '导入中': 'Importing',
    '等待导入': 'Waiting',
    '读取历史': 'Reading history',
    '写入历史': 'Saving history',
    '导入完成': 'Import complete',
    '导入失败': 'Import failed',
    '导入进度': 'Import progress',
    '加载会话导入进度失败': 'Failed to load session import progress',
    '网关返回了无法识别的导入进度。':
        'The Gateway returned an invalid session import progress response.',
    '导入': 'Import',
    '等待授权': 'Pending authorization',
    '启动中': 'Starting',
    '历史回看': 'History',
    '仅回看': 'Read-only',
    '失败': 'Failed',
    '当前刷新失败': 'Refresh failed',
    '重新刷新': 'Refresh again',
    '重新登录': 'Sign in again',
    '收起任务': 'Collapse task',
    '展开任务': 'Expand task',
    '已隐藏': 'Hidden',
    '复制任务描述': 'Copy task description',
    '重新发起': 'Restart',
    '恢复到主列表': 'Restore to main list',
    '彻底删除': 'Delete permanently',
    '任务列表': 'Task list',
    '当前还没有任务。': 'There are no tasks yet.',
    '运行中': 'Running',
    '可继续追问': 'Can continue',
    '正在加载任务': 'Loading tasks',
    '请稍等。': 'Please wait.',
    '较久的任务可以先收起；需要时可恢复或彻底删除。':
        'Older tasks can be folded away. Restore or delete them when needed.',
    '正在刷新列表': 'Refreshing list',
    '刷新列表': 'Refresh list',
    '无推理': 'No reasoning',
    '极低': 'Minimal',
    '低': 'Low',
    '中': 'Medium',
    '高': 'High',
    '极高': 'XHigh',
    '超高': 'Ultra',
    '最高': 'Max',
    '最大': 'Max',
    '默认': 'Default',
    '准备执行': 'Starting',
    '已完成': 'Completed',
    '进行中': 'Active',
    '执行失败': 'Failed',
    '已取消': 'Cancelled',
    '状态未知': 'Unknown status',
    'AI 助手': 'AI assistant',
    '原会话不可恢复': 'Original session unavailable',
    '底层 Codex 线程已失效，当前只能回看历史记录。':
        'The underlying Codex thread is no longer valid. You can only review history.',
    '底层 Codex 线程恢复失败：': 'Failed to resume the underlying Codex thread: ',
    '底层 Codex 线程恢复失败，当前只能回看历史记录。':
        'Failed to resume the underlying Codex thread. You can only review history.',
    '这个会话还可以继续追问，接着推进之前的任务。':
        'This session can continue with follow-up prompts.',
    '当前只保留了历史记录，暂时不能继续执行。':
        'Only history is kept for this session; it cannot continue for now.',
    '网关返回了无法识别的响应，可能正在重启或代理异常。请稍后重试，必要时回到首页刷新服务状态。':
        'The Gateway returned an unrecognized response. It may be restarting or behind a proxy issue. Try again later or return home to refresh service status.',
    '先处理底部待办条里的授权或选择项，处理完成后会继续执行。':
        'Handle the authorization or choice in the bottom pending bar first. The task will continue afterward.',
    '当前这轮仍在执行中，你可以继续插话补充要求，或直接中断本轮。':
        'This turn is still running. You can steer it with an extra note or interrupt it.',
    '当前这轮仍在执行中，这个 Provider 支持中断，但不支持插话。':
        'This turn is still running. This provider can be interrupted but does not support steering.',
    '当前这轮仍在执行中，请等待任务完成。': 'This turn is still running. Wait for it to finish.',
    '当前轮正在执行，但活动 turn 尚未同步完成，请稍等片刻再操作。':
        'The current turn is running, but the active turn has not synced yet. Wait a moment before acting.',
    '原会话已经不可恢复，当前只能回看历史；如需继续处理，可以基于这个任务开新会话。':
        'The original session cannot be resumed and is read-only. Start a new session from this task to continue.',
    '这个会话当前仅支持历史回看，暂时不能继续追问。':
        'This session is currently read-only and cannot accept follow-ups.',
    '这个 Provider 不支持继续追问，可以按当前配置重建会话。':
        'This provider cannot continue the session. You can rebuild it with the current configuration.',
    '这个 Provider 不支持继续追问，当前仅可回看历史。':
        'This provider cannot continue the session. History remains read-only.',
    '这个会话可以继续追问，接着推进之前的任务。': 'This session can continue with a follow-up.',
    '先处理待办授权或选择项': 'Handle pending authorization or choices first',
    '补充一句插话，实时调整当前这轮执行': 'Add a steering note to adjust the current turn',
    '等待当前活动轮同步完成': 'Wait for the active turn to sync',
    '当前会话仅支持历史回看': 'This session is read-only',
    '继续追问，补充新的任务要求': 'Continue with a new follow-up',
    '插话': 'Steer',
    '发送': 'Send',
    '会话概览': 'Session overview',
    '关闭': 'Close',
    '任务概览': 'Task overview',
    '本地数据': 'Local data',
    '改动文件': 'Changed files',
    '增 / 删': 'Add / del',
    '待输入': 'Pending input',
    '最近命令': 'Latest command',
    '最近测试': 'Latest test',
    '查看改动文件': 'View changed files',
    '任务信息': 'Task info',
    '工作区': 'Workspace',
    '恢复状态': 'Resume status',
    '运行时': 'Runtime',
    '推理强度': 'Reasoning effort',
    '推理等级': 'Reasoning Level',
    '刷新模型列表': 'Refresh models',
    '速度': 'Speed',
    '快速': 'Fast',
    '运行配置': 'Runtime settings',
    '默认用量': 'Default usage',
    '响应更快，用量更高': 'Faster responses with higher usage',
    '选择模型、速度和推理强度': 'Choose model, speed, and reasoning effort',
    '查看上下文用量': 'View context usage',
    '上下文已用': 'Context used',
    '选择模型和推理强度': 'Choose model and reasoning effort',
    '选择模型': 'Choose model',
    '选择推理强度': 'Choose reasoning effort',
    '不指定': 'Unspecified',
    '请选择模型。': 'Please choose a model.',
    '请选择推理强度。': 'Please choose a reasoning effort.',
    '正在加载模型': 'Loading models',
    '重新加载模型': 'Reload models',
    '搜索模型': 'Search models',
    '没有匹配的模型': 'No matching models',
    '返回': 'Back',
    '正在加载推理强度': 'Loading reasoning levels',
    '当前进展': 'Current progress',
    '助手回复': 'Assistant replies',
    '命令/变更': 'Commands/changes',
    '继续处理': 'Continue',
    '正在新建': 'Creating',
    '基于历史开新会话': 'Start new session from history',
    '已复制任务描述，可返回首页新建会话继续处理。':
        'Task description copied. Return home to start a new session and continue.',
    '刚刚更新': 'Updated just now',
    '更新': 'updated',
    '待处理': 'Pending',
    '同步中': 'Syncing',
    '已阻塞': 'Blocked',
    '回看中': 'Reviewing',
    '模型同步中': 'Syncing model',
    '会话模型配置': 'Session model settings',
    '会话运行配置': 'Session runtime settings',
    '应用到后续轮次': 'Apply to future turns',
    '按此配置重建': 'Rebuild with this config',
    '已更新后续轮次模型配置。': 'Model settings for future turns have been updated.',
    '已更新后续轮次运行配置。': 'Runtime settings for future turns have been updated.',
    '用量': 'Usage',
    '单轮最多引用 5 个工作区文件。': 'A single turn can reference up to 5 workspace files.',
    '单轮最多上传 5 个附件，超出的文件已忽略。':
        'A single turn can upload up to 5 attachments. Extra files were ignored.',
    '引用工作区文件': 'Reference workspace file',
    '按文件名或路径搜索当前会话工作区':
        'Search the current session workspace by file name or path',
    '上传手机文件': 'Upload phone file',
    '从本机选择文件作为本轮附件':
        'Choose files from this device as attachments for this turn',
    'Thinking...\n正在把这句插话送给 Codex。':
        'Thinking...\nSending this steering note to Codex.',
    'Working...\n正在发起新一轮需求。': 'Working...\nStarting a new turn.',
    '正在终止当前轮次...\n已发送中断请求，请等待当前 turn 结束。':
        'Stopping the current turn...\nInterrupt request sent. Wait for the current turn to finish.',
    '回到顶部': 'Back to top',
    '回到最新': 'Latest',
    '重试': 'Retry',
    '交互式 HTML 可视化': 'Interactive HTML visualization',
    '打开可视化预览': 'Open visualization preview',
    '正在加载可视化预览': 'Loading visualization preview',
    '可视化页面加载失败。': 'Failed to load the visualization.',
    '加载可视化预览失败': 'Failed to load visualization preview',
    '网关返回了无法识别的可视化内容。': 'The Gateway returned invalid visualization content.',
    '可视化内容为空。': 'The visualization is empty.',
    '正在等待当前轮终止': 'Waiting for current turn to stop',
    '中断当前轮': 'Interrupt current turn',
    '中断当前任务？': 'Interrupt the current task?',
    '已生成的内容会保留，当前执行将停止。':
        'Generated content will be kept, and the current run will stop.',
    '终止中': 'Stopping',
    '中断': 'Interrupt',
    '概览': 'Overview',
    '会话诊断': 'Session diagnostics',
    '诊断': 'Diagnostics',
    '浏览当前工作区文件': 'Browse current workspace files',
    '文件': 'Files',
    '会话连接失败': 'Session connection failed',
    '重新连接': 'Reconnect',
    '返回首页': 'Back home',
    '等待会话输出...': 'Waiting for session output...',
    '网关接口不存在，请检查网关地址只填写到域名或端口，不要带 /auth/login 等额外路径。':
        'Gateway endpoint not found. Check that the Gateway address only includes the domain or port, without extra paths such as /auth/login.',
    '会话不存在，可能已经被清理或重启后丢失。建议返回首页刷新后重新打开。':
        'Session not found. It may have been cleaned up or lost after restart. Return home, refresh, and reopen it.',
    '授权请求不存在，可能已被处理或重置。建议先刷新当前会话状态。':
        'Authorization request not found. It may have been handled or reset. Refresh the session first.',
    '选择项请求不存在，可能已被处理或重置。建议先刷新当前会话状态。':
        'Choice request not found. It may have been handled or reset. Refresh the session first.',
    '登录已失效，请重新登录后再试。': 'Sign-in expired. Sign in again and retry.',
    '请求的内容不存在，可能已经被删除或重启后丢失。建议返回上一页刷新。':
        'Requested content does not exist. It may have been deleted or lost after restart. Go back and refresh.',
    '当前会话暂时不能继续操作，请先处理完正在进行的任务或等待本轮执行结束。':
        'This session cannot continue right now. Finish the current task or wait for this turn to end.',
    '网关内部出错，请稍后重试；如果持续出现，请重启网关服务后再试。':
        'Gateway internal error. Retry later; if it persists, restart the Gateway service.',
    '网关暂时不可用，可能正在重启或连接异常。请稍后重试，或先确认远端服务已经启动。':
        'Gateway is temporarily unavailable. It may be restarting or disconnected. Retry later or confirm the remote service is running.',
    '加载会话失败': 'Failed to load sessions',
    '加载 Token 用量失败': 'Failed to load token usage',
    '创建看板配对失败': 'Failed to create board pairing',
    '写入看板配置失败：HTTP ': 'Failed to write board config: HTTP ',
    '加载会话详情失败': 'Failed to load session details',
    '加载会话概览失败': 'Failed to load session overview',
    '加载文件改动失败': 'Failed to load file changes',
    '加载文件 diff 失败': 'Failed to load file diff',
    '加载模型列表失败': 'Failed to load model list',
    '加载允许目录失败': 'Failed to load allowed folders',
    '创建会话失败': 'Failed to create session',
    '加载自动授权规则失败': 'Failed to load auto-approval rules',
    '加载诊断信息失败': 'Failed to load diagnostics',
    '删除自动授权规则失败': 'Failed to delete auto-approval rule',
    '加载文档失败': 'Failed to load document',
    '加载工作区文档失败': 'Failed to load workspace document',
    '加载可导入会话失败': 'Failed to load importable sessions',
    '导入已有会话失败': 'Failed to import existing session',
    '加载审批失败': 'Failed to load approvals',
    '加载会话事件失败': 'Failed to load session events',
    '加载会话时间线失败': 'Failed to load the session timeline',
    '提交审批失败': 'Failed to submit approval',
    '加载选择项失败': 'Failed to load choices',
    '继续会话失败': 'Failed to continue session',
    '新建延续会话失败': 'Failed to create continuation session',
    '更新会话模型配置失败': 'Failed to update session model settings',
    '更新会话运行配置失败': 'Failed to update session runtime settings',
    '附件上传失败': 'Failed to upload attachment',
    '中断会话失败': 'Failed to interrupt session',
    '隐藏会话失败': 'Failed to hide session',
    '取消隐藏会话失败': 'Failed to unhide session',
    '删除会话失败': 'Failed to delete session',
    '插话失败': 'Failed to steer session',
    '加载目录列表失败': 'Failed to load directory list',
    '加载工作区文件失败': 'Failed to load workspace files',
    '搜索工作区文件失败': 'Failed to search workspace files',
    '提交选择项失败': 'Failed to submit choice',
    '任务确认信息暂不可用，请刷新会话后重试。':
        'Task confirmation details are unavailable. Refresh the session and try again.',
    '执行会话正在创建，请稍后再试。':
        'The execution session is being created. Try again shortly.',
    '草稿已过期，请让助手重新生成。':
        'This draft has expired. Ask the assistant to generate it again.',
    '任务已被修改，请重新生成操作草稿。': 'The task has changed. Generate a new action draft.',
    '草稿状态已变化，请刷新后查看。': 'The draft status has changed. Refresh to view it.',
    '任务确认信息已失效，请刷新会话后重试。':
        'Task confirmation details are no longer valid. Refresh the session and try again.',
    '操作失败，请稍后重试。': 'The action failed. Try again later.',
    '定时任务': 'Scheduled task',
    '模式': 'Mode',
    '时区': 'Time zone',
    '目标会话': 'Target session',
    '自动审查': 'Automatic review',
    '通知': 'Notification',
    '任务内容': 'Task details',
    '请刷新会话后再操作。': 'Refresh the session before continuing.',
    '确认': 'Confirm',
    '查看执行会话': 'View execution session',
    '待确认': 'Pending confirmation',
    '已确认': 'Confirmed',
    '已过期': 'Expired',
    '已失效': 'Invalid',
    '新建定时任务': 'Create scheduled task',
    '修改定时任务': 'Update scheduled task',
    '暂停定时任务': 'Pause scheduled task',
    '恢复定时任务': 'Resume scheduled task',
    '删除定时任务': 'Delete scheduled task',
    '立即执行任务': 'Run task now',
    '定时任务变更': 'Scheduled task change',
    '定时任务结果': 'Scheduled task result',
    '任务已结束。': 'The task has finished.',
    '已跳过': 'Skipped',
    '需处理': 'Needs attention',
    '已结束': 'Finished',
    '研发任务': 'Development task',
    '单次执行': 'Run once',
    '单次': 'Once',
    '固定间隔': 'Fixed interval',
    '网关返回了无法识别的会话列表数据。': 'Gateway returned unrecognized session list data.',
    '网关返回了无法识别的 Token 用量数据。': 'Gateway returned unrecognized token usage data.',
    '网关返回了无法识别的看板配对数据。': 'Gateway returned unrecognized board pairing data.',
    '网关返回了无法识别的会话详情数据。': 'Gateway returned unrecognized session detail data.',
    '网关返回了无法识别的会话概览数据。': 'Gateway returned unrecognized session overview data.',
    '网关返回了无法识别的文件改动数据。': 'Gateway returned unrecognized file change data.',
    '网关返回了无法识别的文件 diff 数据。': 'Gateway returned unrecognized file diff data.',
    '网关返回了无法识别的模型列表数据。': 'Gateway returned unrecognized model list data.',
    '网关返回了无法识别的允许目录数据。': 'Gateway returned unrecognized allowed folder data.',
    '网关返回了无法识别的会话创建结果。':
        'Gateway returned an unrecognized session creation result.',
    '网关返回了无法识别的自动授权规则数据。':
        'Gateway returned unrecognized auto-approval rule data.',
    '网关返回了无法识别的诊断信息。': 'Gateway returned unrecognized diagnostics data.',
    '网关返回了无法识别的文档内容。': 'Gateway returned unrecognized document content.',
    '网关返回了无法识别的工作区文档内容。':
        'Gateway returned unrecognized workspace document content.',
    '网关返回了无法识别的工作区文件内容。':
        'Gateway returned unrecognized workspace file content.',
    '网关返回了无法识别的可导入会话数据。':
        'Gateway returned unrecognized importable session data.',
    '网关返回了无法识别的导入结果。': 'Gateway returned an unrecognized import result.',
    '网关返回了无法识别的审批数据。': 'Gateway returned unrecognized approval data.',
    '网关返回了无法识别的任务草稿结果。': 'Gateway returned an unrecognized task draft result.',
    '网关返回了无法识别的任务草稿数据。': 'Gateway returned unrecognized task draft data.',
    '网关返回了无法识别的会话事件数据。': 'Gateway returned unrecognized session event data.',
    '网关返回了无法识别的会话时间线数据。':
        'Gateway returned unrecognized session timeline data.',
    '网关返回了无法识别的子 Agent 数据。': 'Gateway returned unrecognized subagent data.',
    '网关返回了无法识别的审批结果。': 'Gateway returned an unrecognized approval result.',
    '网关返回了无法识别的选择项数据。': 'Gateway returned unrecognized choice data.',
    '网关返回了无法识别的继续会话结果。':
        'Gateway returned an unrecognized session continuation result.',
    '网关返回了无法识别的新会话结果。': 'Gateway returned an unrecognized new session result.',
    '网关返回了无法识别的会话配置结果。':
        'Gateway returned an unrecognized session settings result.',
    '网关返回了无法识别的附件上传结果。':
        'Gateway returned an unrecognized attachment upload result.',
    '网关返回了无法识别的会话中断结果。':
        'Gateway returned an unrecognized session interrupt result.',
    '网关返回了无法识别的隐藏结果。': 'Gateway returned an unrecognized hide result.',
    '网关返回了无法识别的取消隐藏结果。': 'Gateway returned an unrecognized unhide result.',
    '网关返回了无法识别的会话插话结果。': 'Gateway returned an unrecognized steering result.',
    '目录接口不存在，请检查网关地址是否只填写到域名或端口。':
        'Directory endpoint not found. Check that the Gateway address only includes the domain or port.',
    '工作区文件浏览接口不存在，请升级 gateway。':
        'Workspace file browser endpoint not found. Upgrade the Gateway.',
    '工作区文件搜索接口不存在，请升级 gateway。':
        'Workspace file search endpoint not found. Upgrade the Gateway.',
    '网关返回了无法识别的选择项结果。': 'Gateway returned an unrecognized choice result.',
    '命令': 'Command',
    '暂无变更明细': 'No change details',
    '未知文件': 'Unknown file',
    '时间': 'Time',
    '会话 ID': 'Session ID',
    '底层事件类型': 'Low-level event type',
    '原始事件': 'Raw event',
    '本次会话已完成': 'This session has completed',
    '本次会话执行失败': 'This session failed',
    '本次会话已取消': 'This session was cancelled',
    '本次会话已结束': 'This session has ended',
    '输出流': 'Output stream',
    '命令执行中': 'Command running',
    '实时输出': 'Live output',
    '上下文注入': 'Context injection',
    '来源类型': 'Source type',
    '路径': 'Path',
    '执行工具': 'Run tool',
    '工具执行': 'Tool execution',
    '工具执行结果': 'Tool result',
    '暂无输出': 'No output yet',
    '未知命令': 'Unknown command',
    '输出': 'Output',
    '无输出': 'No output',
    '无输入': 'No input',
    '等待输出': 'Waiting for output',
    '思考': 'Reasoning',
    '提示': 'Notice',
    '建议': 'Tip',
    '重要': 'Important',
    '警告': 'Warning',
    '注意': 'Caution',
    '网页预览': 'Web preview',
    '无法预览此网页，请查看源码。': 'Preview unavailable. View the source instead.',
    '复制代码': 'Copy code',
    '已复制': 'Copied',
    '代码': 'Code',
    '加载失败': 'Loading failed',
    '退出码': 'Exit code',
    '阶段': 'Phase',
    '文件变更': 'File change',
    '未知路径': 'Unknown path',
    '代码变更': 'Code changes',
    '摘要': 'Summary',
    '变更详情': 'Change details',
    '无明细': 'No details',
    'Diff 详情': 'Diff details',
    '无 diff 内容': 'No diff content',
    '文件内容': 'File content',
    '写入内容': 'Written content',
    '修改前': 'Before',
    '修改后': 'After',
    '结果': 'Result',
    '获取网页': 'Fetch page',
    '网址': 'URL',
    '状态码': 'Status code',
    '子代理': 'Subagent',
    '任务': 'Task',
    '进度': 'Progress',
    '运行钩子': 'Run hook',
    '详情': 'Details',
    '失败原因': 'Failure reason',
    '已运行': 'Elapsed',
    '检测到新的待授权操作，请先完成确认后再继续执行。':
        'New authorization action detected. Confirm it before continuing.',
    '待确认内容：': 'Pending content: ',
    '触发原因：': 'Reason: ',
    '检测到新的授权申请，请先确认后再继续执行。':
        'New authorization request detected. Confirm it before continuing.',
    '工作目录': 'Working directory',
    '授权类型': 'Authorization type',
    '来源事件': 'Source event',
    '该授权已按当前项目规则自动放行。':
        'This authorization was automatically allowed by the current project rule.',
    '该授权已处理，并已加入当前项目的自动允许规则。':
        'This authorization was handled and added to the current project auto-allow rules.',
    '该授权已批准，本轮继续执行。':
        'This authorization was approved. The turn will continue.',
    '该授权已拒绝，本轮已停止继续执行。': 'This authorization was rejected. The turn stopped.',
    '该授权状态已更新。': 'Authorization status updated.',
    '处理内容：': 'Handled content: ',
    '处理时间': 'Handled time',
    '未命名问题': 'Untitled question',
    '可选项：': 'Options: ',
    'Codex 需要你补充一个选择项后才能继续。': 'Codex needs a choice before it can continue.',
    '问题详情': 'Question details',
    '无题目明细': 'No question details',
    '选择项已提交，Codex 将按你的选择继续执行。':
        'Choice submitted. Codex will continue with your selection.',
    '已提交答案': 'Submitted answers',
    '无答案明细': 'No answer details',
    '添加上下文': 'Add context',
    '移除引用': 'Remove reference',
    '移除附件': 'Remove attachment',
    '生成中...': 'Generating...',
    '复制这条消息': 'Copy this message',
    '已复制消息内容': 'Message content copied',
    '本轮': 'This turn',
    '总用量': 'Total usage',
    '输入 / 输出': 'Input / output',
    '缓存 / 推理': 'Cache / reasoning',
    'Context 上限': 'Context limit',
    '任务描述': 'Task description',
    '授权申请': 'Authorization request',
    '授权结果': 'Authorization result',
    '事件': 'Event',
    '默认模型': 'Default model',
    '由 Provider 决定': 'Use provider default',
    '请先配置模型': 'Configure a model first',
    '使用 Provider 当前默认配置': 'Use the current provider default',
    '当前 Provider 没有可用模型': 'This provider has no available models',
    '当前会话模型': 'Current session model',
    'Codex 模型列表': 'Codex model list',
    'Gateway 模型列表': 'Gateway model list',
    '历史会话模型': 'Historical session model',
    '模型列表': 'Model list',
    '使用 Gateway 当前默认配置': 'Use the current Gateway default',
    '正在读取模型列表': 'Loading model list',
    'Codex 正在等待确认，处理后会继续当前任务。':
        'Codex is waiting for confirmation and will continue after you respond.',
    '命令执行': 'Command execution',
    '授权请求': 'Authorization request',
    'Codex 请求授权': 'Codex requests authorization',
    '这个请求已按当前项目规则自动允许。':
        'This request was automatically allowed by the current project rule.',
    '查看技术细节': 'View technical details',
    '调试字段': 'Debug fields',
    '批准一次': 'Approve once',
    '总是允许': 'Always allow',
    '未获授权': 'Permission denied',
    '处理权限': 'Review permissions',
    '查看设置': 'View settings',
    '此工具未获授权，当前没有待处理的授权请求。请检查 Provider 的权限模式与允许规则。修改设置后，请新建会话或切换 Provider，再重新发起任务；已有会话可能仍使用原配置。此操作不会自动重试工具。':
        'This tool was denied permission and has no pending approval request. Check the Provider permission mode and allow rules. After changing settings, start a new session or switch Provider and submit the task again; existing sessions may retain their original configuration. This action does not retry the tool.',
    '工具授权由权限模式与允许规则决定。需要确认时，请在会话中处理授权请求。修改后请新建会话或切换 Provider，再重新发起任务。':
        'Tool access follows the permission mode and allow rules. Respond to approval requests in the session when confirmation is needed. After changing settings, start a new session or switch Provider and submit the task again.',
    '拒绝': 'Reject',
    '待处理选择项': 'Pending choices',
    '附加属性：': 'Extra attributes: ',
    '搜索文件名或路径': 'Search file name or path',
    '搜索整个工作区': 'Search the entire workspace',
    '清空搜索': 'Clear search',
    '当前目录没有可引用的文件。': 'This folder has no files to reference.',
    '搜索当前会话': 'Search this session',
    '输入关键词搜索消息': 'Search messages',
    '继续搜索更早记录': 'Search earlier messages',
    '正在搜索更早记录...': 'Searching earlier messages...',
    '搜索失败，请重试': 'Search failed. Try again.',
    '加载更早记录失败，请重试': 'Failed to load earlier messages. Try again.',
    '加载子 Agent 记录失败': 'Failed to load subagent history',
    '没有找到相关消息': 'No matching messages',
    '查看选中消息': 'View selected message',
    '上一条结果': 'Previous result',
    '下一条结果': 'Next result',
    '存储与缓存': 'Storage & cache',
    '查看并清理本机生成图片缓存': 'Review and clear cached generated images',
    '存储概览': 'Storage overview',
    '当前空间': 'Current space',
    '全部缓存': 'All cache',
    '缓存清理': 'Cache cleanup',
    '会话历史': 'Session history',
    '最近清理': 'Last cleared',
    '从未清理': 'Never',
    '清理当前空间缓存': 'Clear current space cache',
    '清理全部缓存': 'Clear all cache',
    '只清理当前空间的生成图片缓存。': 'Clear cached generated images only for this space.',
    '清理本机所有空间的生成图片缓存。':
        'Clear cached generated images for every space on this device.',
    '清理': 'Clear',
    '正在清理...': 'Clearing...',
    '缓存已清理': 'Cache cleared',
    '部分缓存未能清理，请重试': 'Some cache could not be cleared. Try again.',
    '无法读取缓存信息': 'Unable to load cache information',
    '将清理当前空间的生成图片缓存，不会删除 Gateway 会话、账号、设置、相册或下载文件。':
        'This clears cached generated images for the current space. Gateway sessions, accounts, settings, photos, and downloads are not deleted.',
    '将清理本机所有空间的生成图片缓存，不会删除 Gateway 会话、账号、设置、相册或下载文件。':
        'This clears cached generated images for every space on this device. Gateway sessions, accounts, settings, photos, and downloads are not deleted.',
    '输入关键词搜索当前会话工作区文件': 'Enter keywords to search this session workspace',
    '搜索中...': 'Searching...',
    '没有匹配的文件': 'No matching files',
    '下拉刷新': 'Pull to refresh',
    '完整项目': 'Full project',
    '来源命令': 'Source command',
    '匹配范围': 'Match scope',
    '删除规则': 'Delete rule',
    '当前项目没有规则': 'No rules for this project',
    '还没有自动授权规则': 'No auto-approval rules yet',
    '切换到其他项目，或在会话里为这个项目重新选择“总是允许”。':
        'Switch to another project, or choose "Always allow" for this project again in a session.',
    '以后在授权弹层里选择“总是允许”，规则会出现在这里，方便随时清理。':
        'Rules appear here after you choose "Always allow" in an authorization sheet, so you can clean them up later.',
    '正在加载更早内容': 'Loading earlier content',
    '加载失败，点按重试': 'Loading failed. Tap to retry',
    '加载失败，请下拉重试': 'Loading failed. Pull to retry',
    '下拉加载更早内容': 'Pull to load earlier content',
    '点按或下拉加载更早内容': 'Tap or pull to load earlier content',
    '没有更早内容': 'No earlier content',
    '轻触或下拉，回看更早消息': 'Tap or pull to view earlier messages',
    '正在加载更早消息…': 'Loading earlier messages…',
    '正在加载消息…': 'Loading messages…',
    '已到最早消息': "You've reached the first message",
    '助手回复片段': 'Assistant reply fragment',
    '命令输出片段': 'Command output fragment',
    '代码变更记录': 'Code change record',
    '用量更新': 'Usage update',
    '选择题请求': 'Choice request',
    '选择题结果': 'Choice result',
    '输出内容更新': 'Output content updated',
    '检测到代码变更；日常审阅请到 文件 > 改动。':
        'Code changes detected; review them under Files > Changes.',
    '展开后查看完整数据': 'Expand to view full data',
    '按时间倒序查看最近的底层事件。': 'View recent low-level events in reverse time order.',
    '确认会话是否开始、运行、等待或结束。':
        'Check whether the session started, is running, waiting, or finished.',
    '排查命令输出和执行片段；代码审阅请到 文件 > 改动。':
        'Inspect command output and execution fragments; review code under Files > Changes.',
    '确认授权、选择题和处理结果是否到达。':
        'Check whether authorization, choice requests, and results arrived.',
    '查看原始事件 payload，仅用于深入排查。':
        'View raw event payloads for deeper diagnostics only.',
    '状态': 'Status',
    '授权': 'Authorization',
    '原始': 'Raw',
    '用于排查显示、授权、用量和连接问题；代码变更的日常审阅请到 文件 > 改动。':
        'Use this to diagnose display, authorization, usage, and connection issues; review code changes under Files > Changes.',
    '当前分类下暂无记录': 'No records in this category',
    '记录类型': 'Record type',
    '数据类型': 'Data type',
    '原始数据': 'Raw data',
    '链接地址无效。': 'Invalid link.',
    '打开链接失败。': 'Failed to open link.',
    '未配置兼容性规则': 'No compatibility rules configured',
    '当前 gateway 版本低于最低兼容要求，建议尽快升级':
        'The current Gateway version is below the minimum compatible version. Upgrade soon.',
    '当前 gateway 满足最低兼容要求':
        'The current Gateway meets the minimum compatible version.',
    '兼容性状态未知': 'Compatibility status unknown',
    '暂未读取 App 最新版本信息': 'Latest App version information has not been loaded yet',
    '当前 App 版本低于最低兼容要求，建议优先升级':
        'The current App version is below the minimum compatible version. Upgrade the App first.',
    '发现新版 App，可下载安装包更新':
        'A new App version is available. Download the package to update.',
    '发现新版 App，可下载 APK 更新':
        'A new App version is available. Download the APK to update.',
    '发现新版 App，可下载 IPA 更新':
        'A new App version is available. Download the IPA to update.',
    '发现新版 App，可下载 HAP 更新':
        'A new App version is available. Download the HAP to update.',
    '当前 App 已是最新版本或暂未发布更新':
        'The current App is up to date, or no update has been published yet.',
    '暂时无法获取最新版本清单': 'Unable to fetch the latest version manifest for now',
    'App 版本': 'App version',
    '当前版本未知': 'Current version unknown',
    '最低 App': 'Minimum App',
    '检查时间': 'Check time',
    '兼容状态': 'Compatibility',
    '推荐镜像': 'Recommended image',
    '版本源': 'Version source',
    '下载 APK': 'Download APK',
    '下载 IPA': 'Download IPA',
    '更新说明': 'Release notes',
    '查看本次 App 版本变化': 'View changes in this App version',
    'Gateway 升级说明': 'Gateway upgrade guide',
    '查看网关部署和回滚说明': 'View Gateway deployment and rollback guide',
    'Gateway 已是最新版本': 'Gateway is up to date',
    '下载 Gateway': 'Download Gateway',
    '下载最新版 Gateway': 'Download latest Gateway',
    '正在下载 Gateway': 'Downloading Gateway',
    '正在准备 Gateway 更新': 'Preparing Gateway update',
    '立即更新 Gateway': 'Update Gateway now',
    '重试下载 Gateway': 'Retry Gateway download',
    '重试更新 Gateway': 'Retry Gateway update',
    'Gateway 正在重启': 'Gateway is restarting',
    'Gateway 新版本已下载，可以立即更新。':
        'The new Gateway version is ready. You can update now.',
    '更新并重启 Gateway': 'Update and restart Gateway',
    '更新期间 Gateway 会短暂断开，请等待应用自动恢复连接。':
        'Gateway will disconnect briefly during the update. Wait for the App to reconnect automatically.',
    '立即更新': 'Update now',
    'Gateway 已更新到': 'Gateway updated to',
    '当前 Gateway 版本不支持应用内更新，请先按升级说明手动更新一次。':
        'This Gateway version does not support in-app updates. Follow the upgrade guide once to update it manually.',
    'Gateway 返回了无法识别的更新状态。': 'Gateway returned an unrecognized update status.',
    'Gateway 更新失败': 'Gateway update failed',
    'Gateway 更新失败，请稍后重试。': 'Gateway update failed. Try again later.',
    'Gateway 尚未完成下载，请稍后重试。':
        'Gateway has not finished downloading. Try again shortly.',
    'Gateway 更新时间较长，请稍后刷新状态。':
        'The Gateway update is taking longer than expected. Refresh the status later.',
    '暂无可下载 APK': 'No downloadable APK available',
    '暂无可下载 IPA': 'No downloadable IPA available',
    '当前已是最新版本': 'Already up to date',
    '无法读取版本信息': 'Unable to read version information',
    '正在读取版本信息': 'Loading version information',
    '这里只查看目录列表，不预览文件内容。':
        'This only shows the directory list and does not preview file content.',
    '选择工作区目录': 'Choose workspace folder',
    '上一级': 'Parent folder',
    '目录路径': 'Folder path',
    '这个目录下没有可显示的文件或子目录。': 'This folder has no visible files or subfolders.',
    '已复制路径': 'Path copied',
    '引用': 'Reference',
    '复制路径': 'Copy path',
    '正在加载文件': 'Loading file',
    '文件为空': 'The file is empty',
    '新增': 'Added',
    '删除': 'Deleted',
    '重命名': 'Renamed',
    '修改': 'Modified',
    '变更': 'Changed',
    ' · 大 diff': ' · large diff',
    '目录': 'Folder',
    '当前会话还没有可审阅的文件改动。': 'This session has no file changes to review yet.',
    'Markdown 文档可直接查看，其他文件可引用给会话。':
        'Markdown documents can be opened directly. Other files can be referenced in the conversation.',
    '文件可直接查看，也可引用给会话。':
        'Files can be opened directly or referenced in the conversation.',
    '当前目录没有可浏览的子目录或文件。':
        'The current folder has no browsable subfolders or files.',
    '改动': 'Changes',
    '文件改动': 'File changes',
    '引用此文件追问': 'Reference this file in a follow-up',
    '大 diff': 'Large diff',
    '这个 diff 较大，默认不自动加载。':
        'This diff is large and is not loaded automatically.',
    '点开后只加载前 300 行，避免公网访问时一次拉取过多内容。':
        'Only the first 300 lines load initially to avoid fetching too much over the public network.',
    '加载中': 'Loading',
    '加载前 300 行': 'Load first 300 lines',
    '暂无 diff 内容': 'No diff content',
    '加载更多': 'Load more',
    '删除自动授权规则': 'Delete auto-approval rule',
    '自动授权规则已删除。': 'Auto-approval rule deleted.',
    '全部项目': 'All projects',
    '无法读取自动授权规则': 'Unable to read auto-approval rules',
    '自动授权规则': 'Auto-approval rules',
    '正在读取授权规则': 'Loading authorization rules',
    '我在整理本机已记住的自动确认范围。':
        'Organizing the auto-confirmation scopes remembered on this device.',
    '连接诊断': 'Connection diagnostics',
    '高级设置': 'Advanced settings',
    '模型名称': 'Model name',
    '添加模型': 'Add model',
    '删除模型': 'Remove model',
    '删除默认模型': 'Remove default model',
    '请先更改默认模型': 'Change the default model first',
    '设为默认': 'Set as default',
    '展开全部': 'Show all',
    '尚未设置默认模型': 'No default model set',
    '请先设置默认模型': 'Set a default model first',
    '请先设置默认模型或选择本次模型': 'Set a default model or choose a model for this session',
    '请输入模型名称': 'Enter a model name',
    '请一次添加一个模型，名称最多 256 个字符':
        'Add one model at a time, with a name of up to 256 characters',
    '这个模型已在列表中': 'This model is already listed',
    '最多支持 256 个模型': 'Up to 256 models are supported',
    '删除后会按当前模型顺序选择默认模型。':
        'After removal, the current model order determines the default.',
    '使用运行时默认': 'Use runtime default',
    '暂无模型，添加模型或刷新模型列表': 'No models. Add a model or refresh the list.',
    '放弃修改': 'Discard changes',
    '放弃未保存修改': 'Discard unsaved changes',
    '当前修改尚未保存，确定返回吗？': 'You have unsaved changes. Leave this page?',
    '替换模型': 'Replace models',
    '替换模型列表': 'Replace model list',
    '模型列表将被替换，其他未保存修改会保留。刷新使用已保存的服务地址和密钥。':
        'The model list will be replaced; other unsaved changes are kept. Refresh uses the saved endpoint and key.',
    '模型能力': 'Model capabilities',
    '查看模型': 'Select model',
    '暂时无法读取模型能力': 'Unable to read model capabilities right now',
    '尚未提供这个模型的能力信息': 'Capabilities have not been provided for this model',
    '规则来源': 'Rule source',
    '已收录规则': 'Model rule',
    '通用规则': 'General rule',
    '运行时限制': 'Runtime restriction',
    '未提供来源': 'Source not provided',
    '推理档位': 'Reasoning levels',
    '不可配置': 'Not configurable',
    '默认档位': 'Default level',
    '未声明默认档位': 'No default level declared',
    'Fast': 'Fast',
    '支持，需主动开启': 'Supported; opt-in required',
    '当前未提供 Fast': 'Fast not provided',
    '能力按当前网关规则显示，不代表连接测试结果。':
        'Capabilities follow the current Gateway rules and are not connection test results.',
    '刷新能力': 'Refresh capabilities',
    '配置完整': 'Configuration complete',
    '未提供': 'Not provided',
    '无法读取': 'Unavailable',
    '刷新失败，当前显示上次读取的数据。': 'Refresh failed. Showing the last retrieved data.',
    '网关运行与存储': 'Gateway runtime and storage',
    '主机 CPU': 'Host CPU',
    '主机内存占用': 'Host memory usage',
    'Gateway 进程内存': 'Gateway process memory',
    'Gateway 运行时长': 'Gateway uptime',
    '资源采样时间': 'Resource sample time',
    '磁盘余量': 'Free disk space',
    '磁盘显示剩余 / 总容量；以上为网关主机资源。':
        'Disks show free / total capacity. These are Gateway host resources.',
    '查看手机生成图片缓存': 'View generated image cache on this device',
    '天': 'd',
    '小时': 'h',
    '分钟': 'min',
    '在线客户端': 'Online clients',
    'App 客户端': 'App clients',
    'Web 客户端': 'Web clients',
    '客户端总数': 'Total clients',
    'WebSocket 连接数': 'WebSocket connections',
    '客户端采样时间': 'Client sample time',
    '一个客户端可有多条连接；客户端数量不是用户或绑定设备数量。':
        'A client can have multiple connections. Client count is not a count of users or paired devices.',
    '连接质量': 'Connection quality',
    '最近请求失败': 'Last request failed',
    '尚无记录': 'No records yet',
    '未建立实时连接': 'No live connection established',
    '请求成功': 'Request succeeded',
    '请求返回错误': 'Request returned an error',
    '请求连接失败': 'Request connection failed',
    '实时连接建立': 'Live connection established',
    '实时连接断开': 'Live connection disconnected',
    '实时连接恢复': 'Live connection restored',
    '实时连接未成功': 'Live connection attempt failed',
    '本次未读取到文件状态。': 'No file status was read in this sample.',
    '当前没有文件变化。': 'No file changes.',
    '类型变更': 'Type changed',
    '其他变化': 'Other changes',
    '运行时默认': 'Runtime default',
    '最近普通请求耗时': 'Latest regular request duration',
    '最近 20 次平均耗时': 'Average of the last 20 samples',
    '尚无样本': 'No samples yet',
    '最近成功请求': 'Last successful request',
    '最近收到响应': 'Last response received',
    '最近网络状态': 'Last network status',
    '实时连接': 'Live connection',
    '异常断线 / 自动重连': 'Unexpected disconnects / automatic reconnects',
    '统计仅来自本机本次运行；请求耗时不代表模型回答速度。':
        'Statistics cover this device and app run only. Request duration is not model response speed.',
    '实时连接记录已达上限': 'Live connection record limit reached',
    '诊断摘要': 'Diagnostics summary',
    '复制诊断摘要': 'Copy diagnostics summary',
    '诊断摘要（已脱敏）': 'Diagnostics summary (redacted)',
    '复制摘要': 'Copy summary',
    '诊断摘要已复制': 'Diagnostics summary copied',
    '复制失败，请重试': 'Copy failed. Please try again.',
    '摘要已截断': 'Summary truncated',
    '分支': 'Branch',
    '游离 HEAD': 'Detached HEAD',
    '仓库状态（只读）': 'Repository status (read-only)',
    '最近提交': 'Latest commit',
    '提交记录': 'Commits',
    '只读': 'Read-only',
    '时间未提供': 'Time unavailable',
    '无提交说明': 'No commit message',
    '正在读取提交记录': 'Loading commits',
    '无法读取提交记录': 'Unable to read commits',
    '仓库暂无提交记录。': 'This repository has no commits yet.',
    '本次未读取到提交记录。': 'No commits were read.',
    '正在加载更多': 'Loading more',
    '上滑加载更多': 'Swipe up to load more',
    '已显示文件': 'Files shown',
    '已显示提交': 'Commits shown',
    '已显示全部提交': 'All commits shown',
    '已显示全部文件变更': 'All file changes shown',
    '已达到本次读取上限，部分文件未显示。':
        'The reading limit was reached. Some files are not shown.',
    '已达到本次读取上限，部分提交未显示。':
        'The reading limit was reached. Some commits are not shown.',
    'Git 提交记录接口不存在，请升级 Gateway。':
        'Commit history is unavailable. Please upgrade Gateway.',
    '读取 Git 提交记录失败': 'Failed to read commit history',
    '提交记录已变化，请下拉刷新。': 'Commit history changed. Pull to refresh.',
    '提交记录分页无效，请下拉刷新。': 'Commit history pagination is invalid. Pull to refresh.',
    '文件状态已更新，请下拉刷新。': 'File status changed. Pull to refresh.',
    '提交记录游标无效，请下拉刷新。': 'The commit history cursor is invalid. Pull to refresh.',
    '提交记录已过期，请下拉刷新。': 'Commit history expired. Pull to refresh.',
    'Git 记录读取繁忙，请稍后重试。': 'Commit history is busy. Please try again later.',
    '读取 Git 提交记录超时，请稍后重试。':
        'Reading commit history timed out. Please try again later.',
    '仓库包含无法安全读取的 Git 设置，暂不提供提交记录。':
        'Commit history is unavailable because the Git settings cannot be read safely.',
    '无法读取 Git 提交记录，请稍后重试。':
        'Unable to read commit history. Please try again later.',
    '暂存': 'Staged',
    '未暂存': 'Unstaged',
    '未跟踪': 'Untracked',
    '冲突': 'Conflict',
    '采样时间': 'Sample time',
    '结果已截断，数量仅代表已读取的文件。':
        'Results are truncated. Counts cover only the files read.',
    '已读取文件': 'Files read',
    '上一页': 'Previous page',
    '下一页': 'Next page',
    '无法读取 Git 状态': 'Unable to read Git status',
    'Git 状态接口不存在，请升级 Gateway。':
        'Git status is unavailable. Please upgrade Gateway.',
    '读取 Git 状态失败': 'Failed to read Git status',
    '工作区不存在或路径无效。': 'The workspace is missing or its path is invalid.',
    '请提供有效工作区和分页参数。': 'Provide a valid workspace and pagination parameters.',
    '工作区、仓库或 Git 元数据不在允许访问范围内。':
        'The workspace, repository, or Git metadata is outside the allowed paths.',
    'Git 状态读取繁忙，请稍后重试。': 'Git status is busy. Please try again later.',
    '读取 Git 状态超时，请稍后重试。':
        'Reading Git status timed out. Please try again later.',
    'Gateway 未找到可用的 Git，请安装 Git 后重试。':
        'Git was not found on Gateway. Install Git and try again.',
    '仓库包含内容过滤规则或无法安全读取的 Git 设置，暂不提供文件状态。':
        'File status is unavailable because the repository contains content filters or Git settings that cannot be read safely.',
    '无法读取 Git 状态，请确认仓库可正常访问。':
        'Unable to read Git status. Check that the repository is accessible.',
    '正在读取 Git 状态': 'Loading Git status',
    '该工作区不是可访问的 Git 仓库。': 'This workspace is not an accessible Git repository.',
    '网关名称': 'Gateway name',
    '网关版本': 'Gateway version',
    '网关地址': 'Gateway address',
    '当前账号': 'Current account',
    '连接状态': 'Connection status',
    '会话状态': 'Session status',
    '会话锁': 'Session lock',
    '无排他中的继续请求': 'No exclusive continue requests',
    '可用': 'Available',
    '已就绪': 'Ready',
    '需要配置': 'Needs configuration',
    '首次使用时准备': 'Prepared on first use',
    '未就绪': 'Not ready',
    '未启用': 'Disabled',
    '最近刷新': 'Last refresh',
    '尚未成功刷新': 'No successful refresh yet',
    '诊断时间': 'Diagnostics time',
    '当前无法读取网关诊断信息': 'Unable to read Gateway diagnostics right now',
    '正在准备服务诊断': 'Preparing service diagnostics',
    '正在连接网关并读取运行状态，稍后就会展示连接和 provider 诊断结果。':
        'Connecting to the Gateway and reading runtime status. Connection and provider diagnostics will appear shortly.',
    '选择桌面看板': 'Choose desktop board',
    '看板绑定': 'Board pairing',
    '陪伴信息': 'Ambient info',
    '天气城市': 'Weather city',
    '城市': 'City',
    '例如：杭州': 'Example: Hangzhou',
    '清空': 'Clear',
    '已保存': 'Saved',
    '需要处理': 'Needs attention',
    '正在读取设置': 'Loading settings',
    '未配置，待机屏会显示天气待配置':
        'Not configured. The standby screen will show weather setup pending.',
    '已清空天气城市': 'Weather city cleared',
    '绑定桌面看板': 'Pair desktop board',
    '查找看板': 'Find board',
    '正在查找看板...': 'Finding board...',
    '正在绑定...': 'Pairing...',
    '扫描小看板上的二维码': 'Scan the QR code on the board',
    '扫码后会把当前 Gateway 地址写入看板。扫不到时可以点查找看板，在同一局域网内自动完成绑定。':
        'Scanning writes the current Gateway address to the board. If scanning fails, use Find board to pair it on the same LAN.',
    '正在查找看板': 'Finding board',
    '绑定完成': 'Pairing complete',
    '绑定失败': 'Pairing failed',
    '加载桌面看板设置失败': 'Failed to load desktop board settings',
    '保存桌面看板设置失败': 'Failed to save desktop board settings',
    '网关返回了无法识别的桌面看板设置。':
        'Gateway returned unrecognized desktop board settings.',
    '没有找到桌面看板。请确认手机、Gateway 和看板在同一个局域网，并且看板已经连上 WiFi。':
        'No desktop board was found. Make sure the phone, Gateway, and board are on the same LAN, and the board is connected to Wi-Fi.',
    '扫码组件初始化失败。请点“查找看板”，App 会在局域网内自动找到小看板并完成绑定。':
        'The scanner failed to initialize. Tap "Find board" so the App can discover and pair the board on the LAN.',
    '相机权限未开启。请在系统设置里允许 rCoding 使用相机，或使用“查找看板”完成绑定。':
        'Camera permission is off. Allow rCoding to use the camera in system settings, or use "Find board" to pair.',
    '扫码暂不可用。请使用“查找看板”完成绑定。':
        'Scanning is unavailable for now. Use "Find board" to pair.',
    '文档说明': 'Document',
    '命令执行授权': 'Command execution authorization',
    '文件修改授权': 'File modification authorization',
    '通用授权请求': 'General authorization request',
    '未记录具体命令': 'No specific command recorded',
    '命中条件：': 'Match condition: ',
    '命中条件：同项目 + 同类型请求': 'Match condition: same project + same request type',
    '会命中当前项目里后续的命令执行请求，常见如 `git status`、`git pull`、`npm run build`、`flutter analyze`、`curl ...`。重点是“命令执行”这一类请求，不要求和来源命令全文一致。':
        'Matches future command execution requests in the current project, such as `git status`, `git pull`, `npm run build`, `flutter analyze`, or `curl ...`. The scope is command execution, not an exact command text match.',
    '会命中当前项目里后续的文件改动请求，常见如创建文件、修改代码、写入补丁、删除文件。这一条只覆盖文件变更，不会放行普通命令执行。':
        'Matches future file change requests in the current project, such as creating files, editing code, applying patches, or deleting files. It only covers file changes and does not allow regular command execution.',
    '会命中当前项目里后续同类型的授权请求。':
        'Matches future authorization requests of the same type in the current project.',
    '二维码内容为空。': 'QR code content is empty.',
    '这不是 rCoding 桌面看板配对二维码。':
        'This is not an rCoding desktop board pairing QR code.',
    '看板设备 ID 为空。': 'Board device ID is empty.',
    '看板地址格式不正确。': 'Board address format is invalid.',
    '版本清单不是合法 JSON。': 'The version manifest is not valid JSON.',
    '后台守候状态未知。': 'Background guard status is unknown.',
    '当前平台暂不支持后台守候。': 'Background guard is not supported on this platform.',
    '后台守候启动失败，请稍后重试。': 'Failed to start background guard. Try again later.',
    '当前会话': 'Current session',
    'rCoding 需要授权': 'rCoding needs authorization',
    'rCoding 已完成': 'rCoding completed',
    'rCoding 执行失败': 'rCoding failed',
    '没有可用于查找看板的局域网地址。请先在连接设置里配置 Gateway 局域网地址。':
        'No LAN address is available for board discovery. Configure the Gateway LAN address in connection settings first.',
    '看板地址为空。': 'Board address is empty.',
    '等待处理授权': 'Waiting for authorization',
    '等待补充输入': 'Waiting for input',
    '本轮生成了文件改动，可到文件 > 改动查看':
        'This turn generated file changes. Review them under Files > Changes.',
    '更新了文件': 'Updated files',
    '等待当前轮完成，必要时可插话调整':
        'Wait for this turn to finish, or interrupt with an update if needed.',
    '等待活动轮同步': 'Waiting for active turn sync',
    '可继续追问或审阅改动': 'Continue with a follow-up or review changes',
    '任务已完成，可回看历史': 'The task is complete. You can review history.',
    '先查看诊断事件，再决定是否继续追问':
        'Review diagnostics first, then decide whether to continue.',
    '本轮已取消，可继续追问重启任务':
        'This turn was cancelled. Send a follow-up to restart the task.',
    '查看最新进展': 'Review latest progress',
    '模型': 'Model',
    '会话列表': 'Session list',
    '更多操作': 'More actions',
    '文件引用': 'File references',
    '浏览或搜索工作区文件': 'Browse or search workspace files',
    '附件上传': 'Upload attachment',
    '选择手机文件': 'Choose a file from this device',
    '模型设置': 'Model settings',
    '调整后续轮次': 'Configure future turns',
    '查看状态和用量': 'View status and usage',
    '查看工作区变更': 'Review workspace changes',
    '诊断事件': 'Diagnostic events',
    '查看原始事件': 'View raw events',
    '当前工作台': 'Current workspace',
    '网关': 'Gateway',
    '服务状态': 'Service status',
    '状态与维护': 'Status and maintenance',
    '会话': 'Session',
    '正在退出...': 'Signing out...',
    '刷新': 'Refresh',
    '选择后立即生效。': 'Changes apply immediately.',
    '两套主题共享同一套页面结构。': 'Both themes use the same layout.',
    '跟随系统，或固定使用浅色、深色主题。':
        'Follow the system or always use the light or dark theme.',
    '只影响移动端 App。选择后立即生效。':
        'Only affects the mobile app. Changes apply immediately.',
    '无法识别': 'Not recognized',
    '相机权限未开启。请在系统设置里允许 rCoding 使用相机。':
        'Camera permission is off. Allow rCoding to use the camera in system settings.',
    '扫码暂不可用。请手动填写 Gateway 地址。':
        'Scanning is unavailable. Enter the Gateway address manually.',
    '重命名任务': 'Rename task',
    '任务名称': 'Task name',
    '留空将恢复默认标题。': 'Leave blank to restore the default title.',
    '清除名称': 'Clear name',
    '执行': 'Run',
    '继续': 'Resume',
    '历史': 'History',
    '收起键盘': 'Hide keyboard',
    '新会话': 'New session',
    '在此目录新建': 'Create in this folder',
    '任务操作': 'Task actions',
    '选择或新建一个会话': 'Select or create a session',
    '会话列表在左侧。新会话创建后会直接显示在这里。':
        'The session list is on the left. New sessions appear here after creation.',
    '打开会话列表': 'Open session list',
    '搜索 Provider 或模型': 'Search providers or models',
    '没有可用的模型': 'No models available',
    '模型加载失败，请重试': 'Could not load models. Please retry.',
    '展开计划': 'Expand plan',
    '收起计划': 'Collapse plan',
    '管理常用指令': 'Manage quick prompts',
    '添加': 'Add',
    '请输入常用指令': 'Enter a quick prompt',
    '常用指令已存在': 'This quick prompt already exists',
    '常用指令最多 12 条': 'You can save up to 12 quick prompts',
    '常用指令': 'Quick prompts',
    '系统预设已全部隐藏': 'All preset prompts are hidden',
    '自定义指令': 'Custom prompts',
    '暂无自定义指令': 'No custom prompts yet',
    '上移': 'Move up',
    '下移': 'Move down',
    '编辑': 'Edit',
    '完成': 'Done',
    '子智能体': 'Subagents',
    '系统异常事件': 'System error event',
    'rCoding 需要回复': 'rCoding needs a response',
    '有新的问题等待你处理': 'A new question needs your response',
    '网关响应超时，请稍后重试；如果持续出现，请重启网关服务。':
        'The Gateway timed out. Try again later. Restart the Gateway service if the issue continues.',
    '网关返回了无法识别的模型 API 配置。':
        'The Gateway returned an unrecognized model API configuration.',
    '网关返回了无法识别的测试结果。': 'The Gateway returned an unrecognized test result.',
    '网关返回了无法识别的置顶结果。': 'The Gateway returned an unrecognized pin result.',
    '网关返回了无法识别的取消置顶结果。': 'The Gateway returned an unrecognized unpin result.',
    '网关返回了无法识别的重命名结果。': 'The Gateway returned an unrecognized rename result.',
    '图片': 'Image',
    '生成图片': 'Generated image',
    '图片无法预览': 'Image preview unavailable',
    '会话图片': 'Session images',
    '收起图片': 'Collapse images',
    '展开图片': 'Expand images',
    '该文件不是支持的图片格式。': 'This file is not a supported image format.',
    '图片加载失败，点击重试': 'Image failed to load. Tap to retry.',
    '图片预览': 'Image preview',
    '保存到相册': 'Save to Photos',
    '已保存到相册': 'Saved to Photos',
    '未获得相册写入权限，请授权后重试':
        'Photo access was not granted. Allow access and try again.',
    '相册权限已关闭，请在系统设置中允许后重试':
        'Photo access is off. Enable it in system settings and try again.',
    '图片过大，无法保存到相册': 'This image is too large to save.',
    '图片不可用，无法保存': 'This image is unavailable and cannot be saved.',
    '当前设备不支持保存到相册': 'This device cannot save images to Photos.',
    '图片保存失败，请重试': 'Failed to save the image. Try again.',
    '未设置目录': 'Folder not set',
    '处理失败': 'Failed',
    '已中断': 'Interrupted',
    '最近活动': 'Last activity',
    'Agent 任务': 'Agent tasks',
    '查看 Agent 任务关系': 'View agent tasks',
    '本轮 Agent 任务': 'Agents in this turn',
    '工具调用': 'Tool calls',
    '最近工具活动': 'Last tool activity',
    '主 Agent': 'Main agent',
    '停止': 'Stop',
    '正在停止': 'Stopping',
    '查看流水': 'View activity',
    '停止全部子 Agent': 'Stop all subagents',
    '停止此 Agent？': 'Stop this agent?',
    '停止全部子 Agent？': 'Stop all subagents?',
    '只停止所选子 Agent，主会话将继续运行。':
        'Only the selected subagents will stop. The main session will continue.',
    '停止请求已发送，正在等待确认。': 'Stop requested. Waiting for confirmation.',
    '部分 Agent 未能停止，请检查状态后重试。':
        'Some agents could not be stopped. Check their status and retry.',
    '停止请求未能确认，请刷新状态后重试。':
        'The stop request could not be confirmed. Refresh the status and retry.',
    '加载 Agent 停止状态失败': 'Failed to load agent stop status',
    '停止 Agent 失败': 'Failed to stop agents',
    '暂无执行记录': 'No execution records yet',
    '子 Agent 正在启动': 'Subagent is starting',
    '子 Agent 已完成': 'Subagent completed',
    '加载模型 API 配置失败': 'Failed to load the model API configuration',
    '测试模型 API 连接失败': 'Failed to test the model API connection',
    '保存模型 API 配置失败': 'Failed to save the model API configuration',
    '刷新模型列表失败': 'Failed to refresh the model list',
    '置顶会话失败': 'Failed to pin the session',
    '取消置顶会话失败': 'Failed to unpin the session',
    '重命名会话失败': 'Failed to rename the session',
    'Codex 扩展': 'Codex extensions',
    '扩展': 'Extensions',
    '扩展来源': 'Extension source',
    '查看并管理各运行时的扩展能力': 'View and manage extension capabilities for each runtime',
    '账号与额度': 'Account & limits',
    'Codex 账号与 Provider 额度': 'Codex account & provider quota',
    '查看 Codex 登录账号和当前 Provider 可用额度':
        'View the Codex account and quota available from the current provider',
    '查看 Codex 套餐、额度窗口和使用摘要':
        'View the Codex plan, rate limits, and usage summary',
    '认证方式': 'Authentication',
    '未知': 'Unknown',
    '套餐': 'Plan',
    '更新时间': 'Updated',
    '无法读取账号额度': 'Unable to load account limits',
    '当前认证方式不提供额度信息':
        'Rate limit details are unavailable for this authentication method',
    '请在 Codex 中完成 ChatGPT 登录后再刷新。':
        'Sign in to ChatGPT in Codex, then refresh.',
    'API Key 或第三方 Provider 暂不提供账号额度查询。':
        'API Key and third-party providers do not currently expose account limits.',
    '当前 Provider 暂不支持额度查询。':
        'The current provider does not expose quota information.',
    'Provider 可用额度': 'Provider quota',
    'Provider': 'Provider',
    '当前 Provider': 'Current provider',
    'Codex 账号': 'Codex account',
    '可用额度': 'Quota',
    '不限额': 'Unlimited',
    '已用': 'Used',
    '剩余': 'Remaining',
    '到期时间': 'Expires',
    '额度窗口': 'Rate limits',
    '当前账号没有返回可展示的额度窗口。': 'No rate limit window is available for this account.',
    '这个额度没有返回时间窗口。': 'This limit has no time window.',
    '额度重置次数': 'Limit resets available',
    '使用摘要': 'Usage summary',
    '重置于': 'Resets',
    '累计 Token': 'Lifetime tokens',
    '单日峰值': 'Peak daily tokens',
    '最长任务': 'Longest task',
    '当前连续使用': 'Current streak',
    '最长连续使用': 'Longest streak',
    '已到重置时间': 'Reset time reached',
    '当前账号已触发消费限制。': 'The account spending control is active.',
    '当前额度已到达限制。': 'The current rate limit has been reached.',
    '读取 Codex 账号额度失败': 'Failed to load Codex account limits',
    '读取 Provider 额度失败': 'Failed to load provider quota',
    '网关返回了无法识别的账号额度信息。':
        'The Gateway returned unrecognized account limit data.',
    '网关返回了无法识别的 Provider 额度信息。':
        'The Gateway returned unrecognized provider quota data.',
    '管理插件、Skills 和 MCP': 'Manage plugins, Skills, and MCP',
    '管理 Skills、插件、Apps、MCP 和 Hooks':
        'Manage Skills, plugins, Apps, MCP, and Hooks',
    '当前没有可用的扩展来源': 'No extension sources are available',
    '网关返回了无法识别的扩展来源。': 'The Gateway returned unrecognized extension sources.',
    '网关返回了无法识别的扩展列表。': 'The Gateway returned an unrecognized extension list.',
    '当前运行时不支持这个扩展分类': 'This runtime does not support this extension category',
    '当前分类暂无扩展': 'No extensions in this category',
    '未知运行时': 'Unknown runtime',
    '暂不可用': 'Unavailable',
    '来源隔离': 'Source isolated',
    '列表较长，仅显示部分结果': 'Only part of this long list is shown',
    '修订': 'Revision',
    '支持创作': 'Authoring supported',
    '可由模型调用': 'Model invocable',
    '部署级': 'Deployment',
    '全局': 'Global',
    '包资源': 'Package resource',
    '内置': 'Built-in',
    '所属插件': 'Plugin',
    '连接失败': 'Connection failed',
    '需要授权': 'Authorization required',
    '等待连接': 'Waiting to connect',
    '查看当前工作区的 Skills': 'View Skills for the current workspace',
    '插件': 'Plugins',
    '搜索扩展': 'Search extensions',
    '正在加载扩展...': 'Loading extensions...',
    '扩展加载失败': 'Failed to load extensions',
    '列表较长，仅显示前 500 项': 'Showing the first 500 items',
    '请先选择工作目录': 'Select a workspace folder first',
    '没有找到插件': 'No plugins found',
    '没有找到 Skill': 'No Skills found',
    '没有可用的 MCP Server': 'No MCP servers available',
    '安装': 'Install',
    '卸载': 'Uninstall',
    '卸载插件': 'Uninstall plugin',
    '输入插件名称以确认卸载': 'Enter the plugin name to confirm uninstalling it.',
    '已启用': 'Enabled',
    '已停用': 'Disabled',
    '已安装': 'Installed',
    '未安装': 'Not installed',
    '插件已卸载': 'Plugin uninstalled',
    '插件已安装': 'Plugin installed',
    '有依赖': 'Dependencies',
    '工具': 'tools',
    '资源': 'resources',
    'OAuth 已连接': 'OAuth connected',
    '令牌已配置': 'Token configured',
    '未登录': 'Not signed in',
    '无需登录': 'No sign-in required',
    '此插件没有提供 Skills': 'This plugin does not provide Skills.',
    '此插件没有提供 MCP Server': 'This plugin does not provide an MCP server.',
    '此插件没有提供 App': 'This plugin does not provide an app.',
    '此插件没有配置 Hooks': 'This plugin does not configure hooks.',
    '默认提示词': 'Default prompts',
    '此插件没有默认提示词': 'This plugin does not provide default prompts.',
    '网关返回了无法识别的 Skill 列表。': 'The Gateway returned an unrecognized Skill list.',
    '网关返回了无法识别的 Skill 状态。':
        'The Gateway returned an unrecognized Skill status.',
    '网关返回了无法识别的插件列表。': 'The Gateway returned an unrecognized plugin list.',
    '网关返回了无法识别的插件详情。': 'The Gateway returned unrecognized plugin details.',
    '网关返回了无法识别的 MCP 状态。': 'The Gateway returned unrecognized MCP status data.',
    '加载 Codex Skills 失败': 'Failed to load Codex Skills',
    '更新 Skill 状态失败': 'Failed to update the Skill status',
    '加载 Codex 插件失败': 'Failed to load Codex plugins',
    '加载插件详情失败': 'Failed to load plugin details',
    '安装插件失败': 'Failed to install the plugin',
    '卸载插件失败': 'Failed to uninstall the plugin',
    '加载 MCP 状态失败': 'Failed to load MCP status',
    '插件已安装，需要连接外部服务':
        'Plugin installed. Connect the required external services.',
    '未连接': 'Not connected',
    '连接': 'Connect',
    '复制': 'Copy',
    '此 App 没有可用的连接地址': 'This app does not have a connection URL.',
    '打开连接页面失败': 'Could not open the connection page.',
    '连接页面已打开，完成后请返回刷新':
        'The connection page is open. Return and refresh when finished.',
    '打开授权页面失败': 'Could not open the authorization page.',
    '授权页面已打开，完成后请返回刷新':
        'The authorization page is open. Return and refresh when finished.',
    '已复制默认提示词': 'Default prompt copied.',
    '网关返回了无法识别的插件安装结果。':
        'The Gateway returned an unrecognized plugin installation result.',
    '加载 Codex Apps 失败': 'Failed to load Codex Apps',
    '网关返回了无法识别的 App 列表。': 'The Gateway returned an unrecognized app list.',
    '创建 MCP 授权失败': 'Failed to start MCP authorization',
    '网关没有返回 MCP 授权地址。': 'The Gateway did not return an MCP authorization URL.',
    '搜索 Skill': 'Search Skills',
    '没有可用的 Skill': 'No available Skills',
    '没有可用的 App': 'No Apps available',
    '没有匹配的 App': 'No matching Apps',
    '当前 Codex 不支持 Apps': 'This Codex version does not support Apps',
    '请更新 Codex 后刷新此页面': 'Update Codex, then refresh this page.',
    '当前 Codex 账号没有可访问的 Apps':
        'The current Codex account has no accessible Apps',
    'Apps 取决于当前 Codex 登录账号和工作区权限':
        'Apps depend on the current Codex account and workspace access.',
    '当前没有可用的 Apps': 'No Apps are currently available',
    '当前账号或工作区暂未提供 Apps':
        'The current account or workspace does not provide Apps yet.',
    '本地': 'Local',
    '最新': 'Latest',
    '本地来源': 'Local source',
    '远程来源': 'Remote source',
    '来源未知': 'Unknown source',
    '没有配置 Hooks': 'No Hooks configured',
    '可调用': 'Callable',
    '已启用，暂不可调用': 'Enabled, not callable yet',
    '可访问': 'Accessible',
    '刷新 MCP 状态失败': 'Failed to refresh MCP status',
    '加载 Codex Hooks 失败': 'Failed to load Codex Hooks',
    '网关返回了无法识别的 Hooks 列表。': 'The Gateway returned an unrecognized Hooks list.',
    '记忆管理': 'Memory',
    '清空会话记忆': 'Clear session memory',
    '启用会话记忆': 'Enable session memory',
    '此 Provider 的新会话默认使用并生成记忆':
        'New sessions for this provider use and generate memory by default',
    '会话记忆已清空。': 'Session memory cleared.',
    '运行时能力': 'Runtime capabilities',
    '会话记忆': 'Session memory',
    '管理此 Provider 的记忆策略': 'Manage memory for this provider',
    'Provider 已停用': 'Provider disabled',
    '记忆仅用于此 Provider，不会同步到其他配置。':
        'Memory is scoped to this provider and is not shared with other configurations.',
    '这会删除此 Provider 的全部记忆，不会删除会话记录。':
        'This deletes all memory for this provider without deleting conversations.',
    'Codex 会话记忆': 'Codex session memory',
    '管理 Codex 新会话和当前空间的记忆策略':
        'Manage memory for new Codex sessions and this workspace',
    '管理当前空间与新会话的记忆策略': 'Manage memory for this workspace and new sessions',
    '记忆设置已保存。': 'Memory settings saved.',
    '清空空间记忆': 'Clear workspace memory',
    '这会删除当前 Gateway 中由 Codex 整理的全部记忆，不会删除会话记录。':
        'This removes all Codex memories from the current Gateway. Session history is not deleted.',
    '空间记忆已清空。': 'Workspace memory cleared.',
    '当前 Gateway 不支持记忆管理，请先升级 Gateway。':
        'This Gateway does not support memory management. Upgrade the Gateway first.',
    '启用空间记忆': 'Enable workspace memory',
    '新建 Codex 会话默认使用并生成记忆':
        'New Codex sessions use and generate memory by default',
    '使用已有记忆': 'Use existing memory',
    '在新会话中引用之前整理的相关信息': 'Use relevant information from prior sessions',
    '从新会话生成记忆': 'Generate memory from new sessions',
    'Codex 在后台自动整理符合条件的会话':
        'Codex organizes eligible sessions in the background',
    '排除使用外部上下文的会话': 'Exclude sessions with external context',
    '使用 MCP 或网页搜索的会话不参与记忆生成':
        'Sessions using MCP or web search are excluded from memory generation',
    '记忆保存在当前 Gateway，不会同步到其他空间。':
        'Memory stays on this Gateway and is not synced to other workspaces.',
    '加载记忆设置失败': 'Failed to load memory settings',
    '保存记忆设置失败': 'Failed to save memory settings',
    '清空空间记忆失败': 'Failed to clear workspace memory',
    '更新会话记忆设置失败': 'Failed to update session memory settings',
    '网关返回了无法识别的记忆设置。': 'The Gateway returned unrecognized memory settings.',
    '网关返回了无法识别的会话记忆设置。':
        'The Gateway returned unrecognized session memory settings.',
    '记忆设置': 'Memory settings',
    '控制本会话记忆': 'Control memory for this session',
    '本会话记忆': 'Session memory',
    '开启后，本会话可以使用已有记忆，也可以参与后续记忆整理。':
        'When enabled, this session can use existing memory and contribute to future memory.',
    '空间记忆总开关关闭时，本设置不会生效。':
        'This setting has no effect while workspace memory is disabled.',
    '本会话使用记忆': 'Use memory in this session',
    '应用': 'Apply',
    '会话记忆设置已更新。': 'Session memory settings updated.',
    '保存文件': 'Save file',
    '文件已保存。': 'File saved.',
    '当前消息缺少会话连接信息，无法打开本地文件。':
        'This message is missing its session connection, so the local file cannot be opened.',
    '无法打开该文件链接': 'Could not open this file link',
    '网关返回了无法识别的文件链接信息。': 'The Gateway returned unrecognized file link data.',
    '网关返回的文件路径为空。': 'The Gateway returned an empty file path.',
    '该文件无法作为文本预览。': 'This file cannot be previewed as text.',
    '加载文件内容失败': 'Failed to load the file content',
    '下载文件失败': 'Failed to download the file',
    '正在下载': 'Downloading',
    '文件已变化或下载响应无效，请重新下载。':
        'The file changed or the download response is invalid. Please download it again.',
    '文件下载不完整，请重试。': 'The download is incomplete. Please try again.',
    '文件已变化，请重新下载。': 'The file changed. Please download it again.',
    '/new 暂不支持携带附件或引用文件，请先移除后再新建会话。':
        '/new does not support attachments or referenced files yet. Remove them before creating a new session.',
    'Token 用量': 'Token usage',
    '今日': 'Today',
    '近 7 天': 'Last 7 days',
    '消耗趋势': 'Usage trend',
    '总 Token': 'Total tokens',
    'Token 构成': 'Token breakdown',
    '升级前的历史数据仅保留总量，新的消耗会逐步补全构成。':
        'Older data only includes totals. New usage will gradually include a full breakdown.',
    '消耗排行': 'Usage ranking',
    '效率观察': 'Efficiency',
    '暂时无法加载 Token 用量': 'Token usage is temporarily unavailable',
    '今日消耗': "Today's usage",
    '近 7 天消耗': 'Last 7 days usage',
    '累计消耗': 'All-time usage',
    '输入': 'Input',
    '缓存输入': 'Cached input',
    '推理输出': 'Reasoning output',
    '暂无消耗': 'No usage',
    '总量': 'Total',
    '今日 Token': "Today's tokens",
    '活跃会话': 'Active sessions',
    '平均每会话': 'Average per session',
    '峰值时段': 'Peak period',
    '缓存命中': 'Cache hit rate',
    '输出占比': 'Output share',
    '缓存节省': 'Cache savings',
    '单会话中位数': 'Median per session',
    'Top 3 占比': 'Top 3 share',
    '这个周期还没有可展示的会话消耗。': 'No session usage is available for this period.',
    '这个周期还没有可展示的排行。': 'No ranking data is available for this period.',
    'Token 消耗趋势': 'Token usage trend',
    '暂无趋势数据': 'No trend data',
    '正在加载会话...': 'Loading conversation...',
    '正在连接最新会话状态和最近消息。':
        'Connecting to the latest session state and recent messages.',
    '正在思考...': 'Reasoning...',
    '上下文': 'Context',
    '上下文已压缩': 'Context compacted',
    '上下文已自动压缩': 'Context automatically compacted',
    '正在压缩上下文…': 'Compacting context…',
    '上下文压缩失败': 'Context compaction failed',
    '上下文压缩已中断': 'Context compaction interrupted',
    '对话较长，回答准确性可能下降': 'Long conversations may reduce answer accuracy',
    '较长的对话和多次压缩可能影响回答准确性。需要时可新建会话。':
        'Long conversations and repeated compaction may reduce answer accuracy. Start a new conversation when needed.',
    '压缩详情': 'Compaction details',
    "压缩摘要": "Compaction summary",
    "压缩前": "Before compaction",
    "摘要较长，已显示预览": "Showing a preview of the long summary",
    "摘要预览已截断，完整内容未保留":
        "Summary preview truncated; full content was not retained",
    "正文较长，已显示预览": "Showing a preview of the long message",
    "正文预览已截断，完整内容未保留":
        "Message preview truncated; full content was not retained",
    "输出预览已截断，可加载完整内容": "Output preview truncated; load the full content",
    "输出预览已截断，完整内容未保留":
        "Output preview truncated; full content was not retained",
    "思考较长，已显示预览": "Showing a preview of the long reasoning",
    "思考预览已截断，完整内容未保留":
        "Reasoning preview truncated; full content was not retained",
    "思考已中断": "Reasoning interrupted",
    "思考未完成": "Reasoning unfinished",
    "查看完整内容": "View full content",
    "完整回复": "Full response",
    "部分内容已回收": "Some content has been removed",
    "当前显示内容分页": "Showing a page of the content",
    "重试已取消": "Retry cancelled",
    '说明': 'Note',
    '思考完成': 'Reasoning completed',
    '思考过程': 'Reasoning details',
    '执行出错': 'Execution failed',
    '执行命令': 'Run command',
    '处理文件': 'Handle files',
    '搜索内容': 'Search content',
    '获取信息': 'Fetch information',
    '协作 Agent': 'Collaborate with Agent',
    '分析任务': 'Analyze task',
    '等待用户确认': 'Waiting for confirmation',
    '处理任务': 'Process task',
    '读取文件': 'Read file',
    '写入文件': 'Write file',
    '编辑文件': 'Edit file',
    '搜索代码': 'Search code',
    '移动会话切换条': 'Move session switcher',
    'Codex（Gateway 环境）': 'Codex (Gateway environment)',
    '搜索': 'Search',
    '模型额度': 'Model quota',
    '查看已启用 Provider 的实时可用额度': 'View live quota for enabled providers',
    '余额': 'Balance',
    '满额': 'Full',
    '主窗口': 'Primary window',
    '次窗口': 'Secondary window',
    '已登录，暂无窗口限额数据': 'Signed in, no rate-limit window data yet',
    '当前没有可查询额度的已启用 Provider': 'No enabled providers with quota support',
    '正在获取最新额度…': 'Fetching latest quota…',
    '获取额度失败，请点击刷新重试': 'Failed to fetch quota, tap refresh to retry',
    '读取模型额度失败': 'Failed to load model quota',
    '网关返回了无法识别的模型额度信息。': 'The Gateway returned unrecognized model quota data.',
    '请先完成官方授权登录或配置额度查询': 'Sign in or configure quota query first',
    '周额度': 'Weekly quota',
    '总耗时': 'Total time',
    '工具与等待': 'Tools & wait',
    '当前没有有限额度的 Provider': 'No quota-limited providers available',
    '使用小技巧': 'Quick tips',
    '下拉顶部可加载更早历史；点击「执行过程」可展开命令与思考明细。':
        'Pull down at the top for older history; tap Process to view command and reasoning details.',
    '长按或打开回复菜单可「从这里分支」新开会话，互不干扰继续探索。':
        'Open a reply menu to branch into a new exploration session anytime.',
    'Git 分支': 'Git branch',
    '执行计划': 'Execution plan',
    '重置': 'Reset',
    '文件读取': 'File read',
  };
}
