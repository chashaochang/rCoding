import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';

import '../l10n/app_locale_preset.dart';
import '../l10n/app_localizations.dart';
import '../l10n/app_text.dart';
import '../services/android_session_overlay_service.dart';
import '../services/app_appearance_settings_service.dart';
import '../services/background_guard_service.dart';
import '../services/app_usage_report_service.dart';
import '../services/session_detail_settings_service.dart';
import '../services/session_edge_settings_service.dart';
import '../services/sound_cue_service.dart';
import '../services/sound_cue_settings_service.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/paseo_light_theme.dart';
import '../widgets/app_toast.dart';
import '../widgets/settings_ui.dart';

class ExperiencePreferencesScreen extends StatefulWidget {
  const ExperiencePreferencesScreen({super.key});

  @override
  State<ExperiencePreferencesScreen> createState() =>
      _ExperiencePreferencesScreenState();
}

class _ExperiencePreferencesScreenState
    extends State<ExperiencePreferencesScreen>
    with WidgetsBindingObserver {
  final AndroidSessionOverlayService _androidSessionOverlayService =
      AndroidSessionOverlayService.instance;
  final AppAppearanceSettingsService _appearanceSettingsService =
      AppAppearanceSettingsService.instance;
  final BackgroundGuardService _backgroundGuardService =
      BackgroundGuardService.instance;
  final SessionDetailSettingsService _sessionDetailSettingsService =
      SessionDetailSettingsService.instance;
  final SessionEdgeSettingsService _sessionEdgeSettingsService =
      SessionEdgeSettingsService.instance;
  final SoundCueService _soundCueService = SoundCueService.instance;
  final SoundCueSettingsService _soundCueSettingsService =
      SoundCueSettingsService.instance;

  bool _loading = true;
  AppLocalePreset _localePreset = AppLocalePreset.system;
  AppThemePreset _themePreset = AppThemePreset.system;
  AppTextScalePreset _textScalePreset = AppTextScalePreset.standard;
  bool _soundCuesEnabled = true;
  bool _sessionEdgeEnabled = true;
  bool _showRawEvents = false;
  bool _usageReportEnabled = true;
  bool _updatingBackgroundGuard = false;
  bool _updatingSessionOverlay = false;
  NotificationPermissionStatus? _notificationPermissionStatus;
  BackgroundGuardStatus? _backgroundGuardStatus;
  AndroidSessionOverlayStatus? _sessionOverlayStatus;
  String? _errorMessage;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _loadPreferences();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  bool get _supportsSystemOverlay {
    return defaultTargetPlatform == TargetPlatform.android;
  }

  Future<void> _loadPreferences() async {
    setState(() {
      _loading = true;
      _errorMessage = null;
    });

    try {
      final soundCuesEnabled = await _soundCueSettingsService.loadEnabled();
      final localePreset = await _appearanceSettingsService.loadLocalePreset();
      final themePreset = await _appearanceSettingsService.loadThemePreset();
      final textScalePreset = await _appearanceSettingsService
          .loadTextScalePreset();
      final showRawEvents = await _sessionDetailSettingsService
          .loadShowRawEvents();
      final sessionEdgeEnabled = await _sessionEdgeSettingsService
          .loadEnabled();
      final usageReportEnabled = await AppUsageReportService.instance
          .loadEnabled();
      final notificationPermissionStatus = await _soundCueService
          .getNotificationPermissionStatus();
      final backgroundGuardStatus = await _backgroundGuardService.getStatus();
      final sessionOverlayStatus = _supportsSystemOverlay
          ? await _androidSessionOverlayService.getStatus()
          : null;

      if (!mounted) {
        return;
      }

      setState(() {
        _localePreset = localePreset;
        _themePreset = themePreset;
        _textScalePreset = textScalePreset;
        _soundCuesEnabled = soundCuesEnabled;
        _sessionEdgeEnabled = sessionEdgeEnabled;
        _showRawEvents = showRawEvents;
        _usageReportEnabled = usageReportEnabled;
        _notificationPermissionStatus = notificationPermissionStatus;
        _backgroundGuardStatus = backgroundGuardStatus;
        _sessionOverlayStatus = sessionOverlayStatus;
      });
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
        });
      }
    }
  }

  Future<void> _selectThemePreset(AppThemePreset preset) async {
    setState(() {
      _themePreset = preset;
    });
    await _appearanceSettingsService.saveThemePreset(preset);
  }

  Future<void> _selectLocalePreset(AppLocalePreset preset) async {
    setState(() {
      _localePreset = preset;
    });
    await _appearanceSettingsService.saveLocalePreset(preset);
  }

  Future<void> _toggleSoundCues(bool enabled) async {
    NotificationPermissionStatus? permissionStatus;
    if (enabled) {
      permissionStatus = await _soundCueService.ensureNotificationPermission();
    }

    if (!mounted) {
      await _soundCueSettingsService.saveEnabled(enabled);
      return;
    }

    setState(() {
      _soundCuesEnabled = enabled;
      if (permissionStatus != null) {
        _notificationPermissionStatus = permissionStatus;
      }
    });

    await _soundCueSettingsService.saveEnabled(enabled);
  }

  Future<void> _toggleRawEvents(bool enabled) async {
    setState(() {
      _showRawEvents = enabled;
    });
    await _sessionDetailSettingsService.saveShowRawEvents(enabled);
  }

  Future<void> _toggleUsageReport(bool enabled) async {
    setState(() {
      _usageReportEnabled = enabled;
    });
    await AppUsageReportService.instance.saveEnabled(enabled);
  }

  Future<void> _toggleSessionEdge(bool enabled) async {
    setState(() {
      _sessionEdgeEnabled = enabled;
    });
    await _sessionEdgeSettingsService.saveEnabled(enabled);
  }

  Future<void> _toggleSessionOverlay(bool enabled) async {
    if (!_supportsSystemOverlay || _updatingSessionOverlay) {
      return;
    }
    setState(() {
      _updatingSessionOverlay = true;
    });
    try {
      final status = enabled
          ? await _androidSessionOverlayService.requestEnable()
          : await _androidSessionOverlayService.disable();
      if (!mounted) {
        return;
      }
      setState(() {
        _sessionOverlayStatus = status;
      });
    } finally {
      if (mounted) {
        setState(() {
          _updatingSessionOverlay = false;
        });
      }
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _supportsSystemOverlay) {
      unawaited(_refreshSessionOverlayStatus());
    }
  }

  Future<void> _refreshSessionOverlayStatus() async {
    final status = await _androidSessionOverlayService.getStatus();
    if (!mounted) {
      return;
    }
    setState(() {
      _sessionOverlayStatus = status;
    });
  }

  Future<void> _selectTextScalePreset(AppTextScalePreset preset) async {
    setState(() {
      _textScalePreset = preset;
    });
    await _appearanceSettingsService.saveTextScalePreset(preset);
  }

  Future<void> _previewSoundCue() async {
    final wasDisabled = !_soundCuesEnabled;
    if (wasDisabled) {
      await _soundCueSettingsService.saveEnabled(true);
      if (mounted) {
        setState(() {
          _soundCuesEnabled = true;
        });
      }
    }
    await _soundCueService.playPreview();
    final permissionStatus = await _soundCueService
        .getNotificationPermissionStatus();
    if (!mounted) {
      return;
    }
    setState(() {
      _notificationPermissionStatus = permissionStatus;
    });
    AppToast.showSuccess(
      context,
      wasDisabled
          ? context.tr('已开启关键状态提示音，并播放系统通知音。')
          : context.tr('已播放系统通知音，请确认通知音量和系统通知权限。'),
    );
  }

  Future<void> _toggleBackgroundGuard(bool enabled) async {
    setState(() {
      _updatingBackgroundGuard = true;
    });

    try {
      if (enabled) {
        final permissionStatus = await _soundCueService
            .ensureNotificationPermission();
        final status = await _backgroundGuardService.start();
        if (!mounted) {
          return;
        }
        setState(() {
          _notificationPermissionStatus = permissionStatus;
          _backgroundGuardStatus = status;
        });
      } else {
        final status = await _backgroundGuardService.stop();
        if (!mounted) {
          return;
        }
        setState(() {
          _backgroundGuardStatus = status;
        });
      }
    } catch (error) {
      if (!mounted) {
        return;
      }
      AppToast.showError(
        context,
        '${context.tr('后台守候切换失败：')}${error.toString().replaceFirst('Exception: ', '')}',
      );
    } finally {
      if (mounted) {
        setState(() {
          _updatingBackgroundGuard = false;
        });
      }
    }
  }

  String _soundCueSubtitle(BuildContext context) {
    final status = _notificationPermissionStatus;
    if (status == null) {
      return context.tr('授权申请、完成、失败会使用系统通知音提醒。');
    }
    if (!status.required) {
      return context.tr('当前系统无需单独授权，提醒会使用系统通知音。');
    }
    if (status.granted) {
      return context.tr('通知权限已开启，锁屏和通知栏可收到系统通知音提醒。');
    }
    return context.tr('通知权限未开启，只能尽量播放前台系统音，锁屏提醒可能不可用。');
  }

  String _backgroundGuardSubtitle(BuildContext context) {
    if (_updatingBackgroundGuard) {
      return context.tr('正在切换后台守候状态...');
    }
    final status = _backgroundGuardStatus;
    if (status == null) {
      return context.tr('开启后通知栏会常驻任务状态，锁屏后继续同步 Gateway。');
    }
    if (!status.supported) {
      return status.message;
    }
    return status.message;
  }

  String _sessionOverlaySubtitle(BuildContext context) {
    if (_updatingSessionOverlay) {
      return context.tr('正在更新系统悬浮状态...');
    }
    final status = _sessionOverlayStatus;
    if (status == null) {
      return context.tr('离开 rCoding 后也能快速查看和打开近期会话。');
    }
    return status.message;
  }

  Widget _buildBody(BuildContext context) {
    if (_loading) {
      return const SettingsLoadingState();
    }

    if (_errorMessage != null) {
      return SettingsErrorState(
        title: context.tr('无法读取体验偏好'),
        message: _errorMessage,
        onRetry: _loadPreferences,
      );
    }

    return SettingsPageBody(
      children: [
        SettingsSectionLabel(context.tr('显示')),
        SettingsPanel(
          children: [
            _PreferenceGroupHeader(
              icon: Icons.language_rounded,
              title: context.tr('界面语言'),
              subtitle: context.tr('选择后立即生效。'),
            ),
            for (final preset in AppLocalePreset.values)
              _LocalePresetTile(
                preset: preset,
                selected: _localePreset == preset,
                onTap: () => unawaited(_selectLocalePreset(preset)),
              ),
            const SettingsItemGap(),
            _PreferenceGroupHeader(
              icon: Icons.palette_outlined,
              title: context.tr('界面主题'),
              subtitle: context.tr('跟随系统，或固定使用浅色、深色主题。'),
            ),
            for (final preset in AppThemePreset.values)
              _ThemePresetTile(
                preset: preset,
                selected: _themePreset == preset,
                onTap: () => unawaited(_selectThemePreset(preset)),
              ),
            const SettingsItemGap(),
            _PreferenceGroupHeader(
              icon: Icons.format_size_rounded,
              title: context.tr('字体大小'),
              subtitle: context.tr('只影响移动端 App。选择后立即生效。'),
            ),
            _TextScalePreview(preset: _textScalePreset),
            for (final preset in AppTextScalePreset.values)
              _TextScalePresetTile(
                preset: preset,
                selected: _textScalePreset == preset,
                onTap: () => unawaited(_selectTextScalePreset(preset)),
              ),
          ],
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('会话切换')),
        SettingsPanel(
          children: [
            SettingsSwitchRow(
              icon: Icons.swap_vert_circle_outlined,
              title: context.tr('会话快速切换'),
              subtitle: context.tr('在会话页边缘显示进行中和最近使用的会话。'),
              value: _sessionEdgeEnabled,
              onChanged: _toggleSessionEdge,
            ),
            if (_supportsSystemOverlay) ...[
              const SettingsItemGap(),
              SettingsSwitchRow(
                icon: Icons.picture_in_picture_alt_outlined,
                title: context.tr('显示在其他应用上层'),
                subtitle: _sessionOverlaySubtitle(context),
                value: _sessionOverlayStatus?.enabled ?? false,
                onChanged:
                    _updatingSessionOverlay ||
                        _sessionOverlayStatus?.supported == false
                    ? null
                    : _toggleSessionOverlay,
              ),
            ],
          ],
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('提醒')),
        SettingsPanel(
          children: [
            SettingsSwitchRow(
              icon: Icons.volume_up_outlined,
              title: context.tr('关键状态提示音'),
              subtitle: _soundCueSubtitle(context),
              value: _soundCuesEnabled,
              onChanged: _toggleSoundCues,
            ),
            const SettingsItemGap(),
            SettingsSwitchRow(
              icon: Icons.shield_moon_outlined,
              title: context.tr('后台守候'),
              subtitle: _backgroundGuardSubtitle(context),
              value: _backgroundGuardStatus?.enabled ?? false,
              onChanged: _updatingBackgroundGuard
                  ? null
                  : _toggleBackgroundGuard,
            ),
            const SettingsItemGap(),
            SettingsActionRow(
              icon: Icons.notifications_active_outlined,
              title: context.tr('通知权限'),
              subtitle: context.tr('重新检查或申请系统通知权限。'),
              onTap: () async {
                final status = await _soundCueService
                    .ensureNotificationPermission();
                if (!mounted) return;
                setState(() {
                  _notificationPermissionStatus = status;
                });
              },
            ),
            const SettingsItemGap(),
            SettingsActionRow(
              icon: Icons.volume_up_outlined,
              title: context.tr('试听通知音'),
              subtitle: context.tr('播放一次系统通知音，确认音量和提醒通道。'),
              onTap: _previewSoundCue,
            ),
          ],
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('调试')),
        SettingsPanel(
          children: [
            SettingsSwitchRow(
              icon: Icons.receipt_long_outlined,
              title: context.tr('详细原始事件'),
              subtitle: _showRawEvents
                  ? context.tr('会话详情会加载完整底层事件，方便排查问题，但流量消耗更高。')
                  : context.tr('只加载聊天、命令、授权等阅读内容，减少底层调试数据传输。'),
              value: _showRawEvents,
              onChanged: _toggleRawEvents,
            ),
          ],
        ),
        const SettingsSectionGap(),
        SettingsSectionLabel(context.tr('隐私')),
        SettingsPanel(
          children: [
            SettingsSwitchRow(
              icon: Icons.insights_outlined,
              title: context.tr('匿名使用统计'),
              subtitle: context.tr('每天发送一次 App 版本和手机型号，不含会话内容、账号或设备标识。'),
              value: _usageReportEnabled,
              onChanged: _toggleUsageReport,
            ),
          ],
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(title: Text(context.tr('体验偏好'))),
      body: _buildBody(context),
    );
  }
}

class _LocalePresetTile extends StatelessWidget {
  const _LocalePresetTile({
    required this.preset,
    required this.selected,
    required this.onTap,
  });

  final AppLocalePreset preset;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final localizations = Localizations.of<AppLocalizations>(
      context,
      AppLocalizations,
    );
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final (title, description) = switch (preset) {
      AppLocalePreset.system => (
        localizations?.localePresetSystem ?? context.tr('跟随系统'),
        localizations?.localePresetSystemDescription ??
            context.tr('自动使用手机系统语言，暂不支持时回退中文。'),
      ),
      AppLocalePreset.zh => (
        localizations?.localePresetChinese ?? context.tr('中文'),
        localizations?.localePresetChineseDescription ??
            context.tr('固定使用简体中文界面。'),
      ),
      AppLocalePreset.en => (
        localizations?.localePresetEnglish ?? context.tr('English'),
        localizations?.localePresetEnglishDescription ??
            context.tr('Use the English interface.'),
      ),
    };

    return ListTile(
      contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      leading: Icon(
        selected
            ? Icons.radio_button_checked_rounded
            : Icons.radio_button_off_rounded,
        color: selected ? colorScheme.primary : colorScheme.onSurfaceVariant,
      ),
      title: Text(
        title,
        style: textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
      ),
      subtitle: Text(description),
      onTap: onTap,
    );
  }
}

class _ThemePresetTile extends StatelessWidget {
  const _ThemePresetTile({
    required this.preset,
    required this.selected,
    required this.onTap,
  });

  final AppThemePreset preset;
  final bool selected;
  final VoidCallback onTap;

  AppThemeTokens _tokens(BuildContext context) {
    return switch (preset) {
      AppThemePreset.system =>
        Theme.of(context).brightness == Brightness.dark
            ? AppThemeTokens.developerDark
            : AppThemeTokens.professionalLight,
      AppThemePreset.professionalLight => AppThemeTokens.professionalLight,
      AppThemePreset.paseoLight => PaseoLightTheme.tokens,
      AppThemePreset.developerDark => AppThemeTokens.developerDark,
    };
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final tokens = _tokens(context);
    final compact = MediaQuery.sizeOf(context).width <= 380;

    return Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 10 : 12,
        0,
        compact ? 10 : 12,
        compact ? 8 : 10,
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Padding(
          padding: EdgeInsets.all(compact ? 10 : 12),
          child: Row(
            children: [
              Container(
                width: compact ? 50 : 58,
                height: compact ? 34 : 40,
                decoration: BoxDecoration(
                  color: tokens.pageBackground,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Center(
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _ThemeSwatch(color: tokens.primary),
                      const SizedBox(width: 4),
                      _ThemeSwatch(color: tokens.accent),
                      const SizedBox(width: 4),
                      _ThemeSwatch(color: tokens.warning),
                    ],
                  ),
                ),
              ),
              SizedBox(width: compact ? 10 : 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      context.tr(preset.label),
                      style: textTheme.bodyMedium?.copyWith(
                        color: selected ? colorScheme.primary : null,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      context.tr(preset.description),
                      style: textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                        height: 1.32,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Icon(
                selected
                    ? Icons.radio_button_checked_rounded
                    : Icons.radio_button_off_rounded,
                color: selected ? colorScheme.primary : colorScheme.outline,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _TextScalePreview extends StatelessWidget {
  const _TextScalePreview({required this.preset});

  final AppTextScalePreset preset;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final compact = MediaQuery.sizeOf(context).width <= 380;

    return Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 12 : 14,
        0,
        compact ? 12 : 14,
        compact ? 8 : 10,
      ),
      child: Padding(
        padding: EdgeInsets.all(compact ? 12 : 14),
        child: MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: TextScaler.linear(
              preset.scale.clamp(0.85, 1.35).toDouble(),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                context.tr('会话正文预览'),
                style: textTheme.bodyMedium?.copyWith(
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                context.tr('Agent 正在处理任务，等待授权时会在这里展示清晰的操作提示。'),
                style: textTheme.bodySmall?.copyWith(
                  color: colorScheme.onSurfaceVariant,
                  height: 1.35,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _TextScalePresetTile extends StatelessWidget {
  const _TextScalePresetTile({
    required this.preset,
    required this.selected,
    required this.onTap,
  });

  final AppTextScalePreset preset;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;

    return ListTile(
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      leading: Icon(
        selected
            ? Icons.radio_button_checked_rounded
            : Icons.radio_button_off_rounded,
        color: selected ? colorScheme.primary : colorScheme.onSurfaceVariant,
      ),
      title: Text(context.tr(preset.label)),
      subtitle: Text(context.tr(preset.description)),
      onTap: onTap,
    );
  }
}

class _ThemeSwatch extends StatelessWidget {
  const _ThemeSwatch({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 10,
      height: 22,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(999),
      ),
    );
  }
}

class _PreferenceGroupHeader extends StatelessWidget {
  const _PreferenceGroupHeader({
    required this.icon,
    required this.title,
    required this.subtitle,
  });

  final IconData icon;
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final compact = MediaQuery.sizeOf(context).width <= 380;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        compact ? 12 : 14,
        compact ? 10 : 12,
        compact ? 12 : 14,
        compact ? 5 : 6,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: colorScheme.primary, size: compact ? 18 : 20),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  subtitle,
                  style: textTheme.bodySmall?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                    height: 1.35,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
