import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../../l10n/app_text.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_sheet_content.dart';

/// 标题、搜索和操作均在同一个可滚动视口；键盘压缩高度时仍能到达最后一项。
/// 安全区和键盘仅由共享弹层外壳消费，避免按整屏比例制造超出可用空间的高度。
class SchedulePickerSheet extends StatelessWidget {
  const SchedulePickerSheet({
    super.key,
    required this.title,
    this.subtitle,
    required this.itemCount,
    required this.itemBuilder,
    this.header,
    this.footer,
    this.expand = false,
  });
  final String title;
  final String? subtitle;
  final int itemCount;
  final IndexedWidgetBuilder itemBuilder;
  final Widget? header, footer;
  final bool expand;
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, bounds) {
      final height = math.min(560.0, bounds.maxHeight);
      final list = CustomScrollView(
        shrinkWrap: !expand,
        slivers: [
          SliverToBoxAdapter(
            child: AppSheetHeader(
              title: title,
              subtitle: subtitle,
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
              trailing: IconButton(
                tooltip: AppText.current('取消'),
                onPressed: () => Navigator.pop(context),
                icon: const Icon(Icons.close_rounded),
              ),
            ),
          ),
          if (header != null)
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
              sliver: SliverToBoxAdapter(child: header),
            ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            sliver: SliverList(
              delegate: SliverChildBuilderDelegate(
                itemBuilder,
                childCount: itemCount,
              ),
            ),
          ),
          if (footer != null)
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
              sliver: SliverToBoxAdapter(child: footer),
            ),
        ],
      );
      return ConstrainedBox(
        constraints: BoxConstraints(maxHeight: height),
        child: expand ? SizedBox(height: height, child: list) : list,
      );
    },
  );
}

Future<String?> chooseScheduleValue(
  BuildContext context, {
  required String title,
  required Map<String, String> choices,
  required String selected,
  Set<String> destructiveValues = const {},
}) => showAppModalBottomSheet<String>(
  context: context,
  isScrollControlled: true,
  builder: (context) {
    final items = choices.entries.toList();
    return SchedulePickerSheet(
      title: title,
      itemCount: items.length,
      itemBuilder: (context, index) => AppSheetOption(
        title: Text(
          items[index].value,
          style: destructiveValues.contains(items[index].key)
              ? TextStyle(color: Theme.of(context).colorScheme.error)
              : null,
        ),
        selected: items[index].key == selected,
        onTap: () => Navigator.pop(context, items[index].key),
      ),
    );
  },
);
