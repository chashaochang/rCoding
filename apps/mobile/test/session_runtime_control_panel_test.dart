import 'dart:ui' show SemanticsAction;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_control_panel.dart';

void main() {
  List<SessionRuntimeReasoningOption> reasoningOptions() => [
    const SessionRuntimeReasoningOption(value: 'low', label: '低 Low'),
    const SessionRuntimeReasoningOption(value: 'high', label: '高 High'),
  ];

  List<SessionRuntimeReasoningOption> denseReasoningOptions() => [
    const SessionRuntimeReasoningOption(value: 'low', label: '低 Low'),
    const SessionRuntimeReasoningOption(value: 'medium', label: '中 Medium'),
    const SessionRuntimeReasoningOption(value: 'high', label: '高 High'),
    const SessionRuntimeReasoningOption(value: 'xhigh', label: '极高 XHigh'),
    const SessionRuntimeReasoningOption(value: 'max', label: '最高 Max'),
    const SessionRuntimeReasoningOption(value: 'ultra', label: '超高 Ultra'),
  ];

  testWidgets('提交期间保留本地档位，重新启用时按外部状态校准', (tester) async {
    const String externalEffort = 'low';
    var enabled = true;
    late StateSetter setHostState;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) {
              setHostState = setState;
              return Center(
                child: SizedBox(
                  width: 320,
                  child: SessionRuntimeControlPanel(
                    modelLabel: 'GPT-5.6 Sol',
                    reasoningEffort: externalEffort,
                    reasoningOptions: reasoningOptions(),
                    supportsModel: true,
                    supportsFast: true,
                    fastEnabled: false,
                    enabled: enabled,
                    onModelPressed: () {},
                    onReasoningChanged: (_) {},
                    onFastChanged: (_) {},
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );

    await tester.tap(
      find.byKey(const ValueKey('session-runtime-effort-stop-high')),
    );
    await tester.pump();
    expect(find.text('高 High'), findsOneWidget);

    setHostState(() => enabled = false);
    await tester.pump();
    expect(find.text('高 High'), findsOneWidget);

    setHostState(() => enabled = true);
    await tester.pump();
    expect(find.text('低 Low'), findsOneWidget);
  });

  testWidgets('未设置推理强度且无默认档时不显示滑块，点选后提交', (tester) async {
    final changes = <String?>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: 320,
              child: SessionRuntimeControlPanel(
                modelLabel: 'Claude Sonnet',
                reasoningEffort: null,
                reasoningOptions: reasoningOptions(),
                supportsModel: true,
                supportsFast: false,
                fastEnabled: false,
                enabled: true,
                onModelPressed: () {},
                onReasoningChanged: changes.add,
                onFastChanged: (_) {},
              ),
            ),
          ),
        ),
      ),
    );

    expect(find.text('选择推理强度'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('session-runtime-effort-slider')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('session-runtime-effort-thumb')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey('session-runtime-effort-stop-default')),
      findsNothing,
    );

    await tester.tap(
      find.byKey(const ValueKey('session-runtime-effort-stop-low')),
    );
    await tester.pump();
    expect(changes, ['low']);
    expect(find.text('低 Low'), findsOneWidget);
    expect(
      find.byKey(const ValueKey('session-runtime-effort-thumb')),
      findsOneWidget,
    );
  });

  testWidgets('系统减少动画时 Fast 不创建粒子动画', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: const MediaQueryData(disableAnimations: true),
          child: Scaffold(
            body: Center(
              child: SizedBox(
                width: 320,
                child: SessionRuntimeControlPanel(
                  modelLabel: 'GPT-5.6 Sol',
                  reasoningEffort: 'high',
                  reasoningOptions: reasoningOptions(),
                  supportsModel: true,
                  supportsFast: true,
                  fastEnabled: true,
                  enabled: true,
                  onModelPressed: () {},
                  onReasoningChanged: (_) {},
                  onFastChanged: (_) {},
                ),
              ),
            ),
          ),
        ),
      ),
    );

    expect(
      find.byKey(const ValueKey('session-runtime-fast-particles')),
      findsNothing,
    );
    final icon = tester.widget<Icon>(find.byIcon(Icons.bolt_rounded));
    expect(icon.color, SessionRuntimeControlPanel.standardAccent);
  });

  testWidgets('面板禁用时不暴露推理档位增减语义动作', (tester) async {
    final semantics = tester.ensureSemantics();

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: 320,
              child: SessionRuntimeControlPanel(
                modelLabel: 'GPT-5.6 Sol',
                reasoningEffort: 'low',
                reasoningOptions: reasoningOptions(),
                supportsModel: true,
                supportsFast: true,
                fastEnabled: false,
                enabled: false,
                onModelPressed: () {},
                onReasoningChanged: (_) {},
                onFastChanged: (_) {},
              ),
            ),
          ),
        ),
      ),
    );

    final sliderSemantics = find.byWidgetPredicate(
      (widget) => widget is Semantics && widget.properties.slider == true,
    );
    expect(sliderSemantics, findsOneWidget);
    final data = tester.getSemantics(sliderSemantics).getSemanticsData();
    expect(data.hasAction(SemanticsAction.increase), isFalse);
    expect(data.hasAction(SemanticsAction.decrease), isFalse);
    semantics.dispose();
  });

  testWidgets('档位较多时滑条与圆球自适应缩小以释放横向间距', (tester) async {
    Future<({Size slider, Size thumb})> pumpPanel(
      List<SessionRuntimeReasoningOption> options,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Center(
              child: SizedBox(
                width: 360,
                child: SessionRuntimeControlPanel(
                  modelLabel: 'GPT-5.6 Sol',
                  reasoningEffort: options[1].value,
                  reasoningOptions: options,
                  supportsModel: true,
                  supportsFast: true,
                  fastEnabled: false,
                  enabled: true,
                  onModelPressed: () {},
                  onReasoningChanged: (_) {},
                  onFastChanged: (_) {},
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pump();
      return (
        slider: tester.getSize(
          find.byKey(const ValueKey('session-runtime-effort-slider')),
        ),
        thumb: tester.getSize(
          find.byKey(const ValueKey('session-runtime-effort-thumb')),
        ),
      );
    }

    final relaxed = await pumpPanel(reasoningOptions());
    final dense = await pumpPanel(denseReasoningOptions());

    expect(dense.slider.height, lessThan(relaxed.slider.height));
    expect(dense.thumb.width, lessThan(relaxed.thumb.width));
    expect(dense.thumb.height, dense.thumb.width);
    expect(dense.slider.height - dense.thumb.height, inInclusiveRange(4, 8));
    expect(
      relaxed.slider.height - relaxed.thumb.height,
      inInclusiveRange(4, 8),
    );
  });

  testWidgets('拖动时连续预览并在松手后只提交一次', (tester) async {
    final changes = <String?>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: 360,
              child: SessionRuntimeControlPanel(
                modelLabel: 'GPT-5.6 Sol',
                reasoningEffort: 'low',
                reasoningOptions: denseReasoningOptions(),
                supportsModel: true,
                supportsFast: true,
                fastEnabled: false,
                enabled: true,
                onModelPressed: () {},
                onReasoningChanged: changes.add,
                onFastChanged: (_) {},
              ),
            ),
          ),
        ),
      ),
    );

    final slider = find.byKey(const ValueKey('session-runtime-effort-slider'));
    final rect = tester.getRect(slider);
    final gesture = await tester.startGesture(
      Offset(rect.left + 48, rect.center.dy),
    );
    await gesture.moveTo(Offset(rect.right - 2, rect.center.dy));
    await tester.pump();

    expect(changes, isEmpty);
    expect(find.text('超高 Ultra'), findsOneWidget);

    await gesture.up();
    await tester.pump();

    expect(changes, ['ultra']);
  });

  testWidgets('最高档时激活轨道铺满到最右边缘', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: 360,
              child: SessionRuntimeControlPanel(
                modelLabel: 'GPT-5.6 Sol',
                reasoningEffort: 'ultra',
                reasoningOptions: denseReasoningOptions(),
                supportsModel: true,
                supportsFast: true,
                fastEnabled: true,
                enabled: true,
                onModelPressed: () {},
                onReasoningChanged: (_) {},
                onFastChanged: (_) {},
              ),
            ),
          ),
        ),
      ),
    );

    final sliderRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-effort-slider')),
    );
    final fillRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-effort-fill')),
    );
    expect((sliderRect.right - fillRect.right).abs(), lessThanOrEqualTo(0.1));
  });

  testWidgets('中间档位的激活轨道包住整个滑块', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: 360,
              child: SessionRuntimeControlPanel(
                modelLabel: 'GPT-5.6 Sol',
                reasoningEffort: 'high',
                reasoningOptions: denseReasoningOptions(),
                supportsModel: true,
                supportsFast: true,
                fastEnabled: false,
                enabled: true,
                onModelPressed: () {},
                onReasoningChanged: (_) {},
                onFastChanged: (_) {},
              ),
            ),
          ),
        ),
      ),
    );

    final fillRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-effort-fill')),
    );
    final thumbRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-effort-thumb')),
    );
    expect(fillRect.right - thumbRect.right, closeTo(3, 0.1));
  });

  testWidgets('中间档位只裁剪粒子可见范围而不压缩粒子画布', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: 360,
              child: SessionRuntimeControlPanel(
                modelLabel: 'GPT-5.6 Sol',
                reasoningEffort: 'high',
                reasoningOptions: denseReasoningOptions(),
                supportsModel: true,
                supportsFast: true,
                fastEnabled: true,
                enabled: true,
                onModelPressed: () {},
                onReasoningChanged: (_) {},
                onFastChanged: (_) {},
              ),
            ),
          ),
        ),
      ),
    );

    final sliderRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-effort-slider')),
    );
    final particleRect = tester.getRect(
      find.byKey(const ValueKey('session-runtime-fast-particles')),
    );
    expect(
      (particleRect.width - sliderRect.width).abs(),
      lessThanOrEqualTo(0.1),
    );
  });
}
