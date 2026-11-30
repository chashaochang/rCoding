import assert from 'node:assert/strict';
import test from 'node:test';
import { filterServerMessageForClient } from './event-payload-filter.js';
import type { ServerMessage } from './protocol.js';
import { sessionMessageViews } from './console-assets/console-utils.js';
import { claudeToolView } from './console-assets/console-claude-tool-detail.js';
import { mergeSubagentDetailEvents, isSubagentDetailEventFor } from './console-assets/console-session-subagent-detail.js';

function tool(type: string, eventType: string, status: string, extra = {}) {
  return { message: { type: 'session-subagent-output', sessionId: 'parent', timestamp: '2026-10-28T10:00:00Z', payload: {
    threadId: 'child', eventType, jsonPayload: { sourceProvider: 'claude-code', turnId: 'turn', item: {
      id: 'tool-1', type, toolName: 'Read', input: { file_path: 'README.md' }, output: '正文', status, ...extra,
    } },
  } } };
}

test('Claude 嵌套 timeline 兼容原生 item.id，不把展示哈希当发起调用 ID', () => {
  const message = { timestamp: '2026-11-02T00:00:00Z' };
  for (const callId of ['timeline-call', undefined]) {
    const view = claudeToolView(message, { eventType: 'item/started', jsonPayload: {
      sourceProvider: 'claude-code', turnId: 'parent-turn', item: { id: 'native-call', timelineItem: {
        itemId: 'display-hash', callId, kind: 'tool-call', name: 'Agent', status: 'running', detail: { type: 'subagent' },
      } },
    } });
    assert.equal(view.callId, callId || 'native-call');
    assert.equal(view.turnId, 'parent-turn');
    assert.equal(view.agentLaunch, true);
  }
});

test('Claude 子详情普通工具展示输入输出，终态替换开始且不被迟到事件回退', () => {
  const started = tool('claudeTool', 'item/started', 'running');
  const done = tool('claudeTool', 'item/completed', 'failed');
  const compact = (entry: typeof started) => ({ message: JSON.parse(JSON.stringify(
    filterServerMessageForClient(entry.message as ServerMessage, { includeRaw: false }),
  )) });
  const events = mergeSubagentDetailEvents([compact(started)], [compact(done)]);
  const views = sessionMessageViews(events);
  assert.equal(views.length, 1);
  assert.equal(views[0].label, 'Read');
  assert.equal(views[0].claudeToolStatus, 'failed');
  assert.equal(views[0].details.find((d: any) => d.title === '输出').body, '正文');
  assert.match(views[0].details.find((d: any) => d.title === '输入').body, /README.md/);
  const reverse = sessionMessageViews(mergeSubagentDetailEvents([done], [started]));
  assert.equal(reverse[0].claudeToolStatus, 'failed');
});

test('Claude Bash 开始完成共用一张命令卡，缺少退出码保持未知', () => {
  const extra = { command: 'npm test', aggregatedOutput: '失败日志' };
  const views = sessionMessageViews(mergeSubagentDetailEvents([
    tool('commandExecution', 'item/started', 'running', extra),
  ], [tool('commandExecution', 'item/completed', 'failed', extra)]));
  assert.equal(views.length, 1);
  assert.equal(views[0].id, 'command-tool-1');
  assert.equal(views[0].details.find((d: any) => d.title === '退出码').body, '未知');
  assert.equal(views[0].details.find((d: any) => d.title === '输出').body, '失败日志');
});

test('子详情实时事件按父会话和子线程隔离，窗口有界', () => {
  const entry = tool('claudeTool', 'item/completed', 'completed');
  assert.equal(isSubagentDetailEventFor(entry.message, 'parent', 'child'), true);
  assert.equal(isSubagentDetailEventFor(entry.message, 'other', 'child'), false);
  assert.equal(isSubagentDetailEventFor(entry.message, 'parent', 'other'), false);
  const entries = Array.from({ length: 600 }, (_, i) => ({ message: { ...entry.message, timestamp: String(i) } }));
  assert.equal(mergeSubagentDetailEvents([], entries).length, 500);
});

test('Claude 工具取消和中断不会显示为已完成', () => {
  for (const status of ['cancelled', 'interrupted']) {
    const views = sessionMessageViews(mergeSubagentDetailEvents([], [
      tool('claudeTool', 'item/completed', status),
    ]));
    assert.equal(views[0].claudeToolStatus, status);
    assert.doesNotMatch(views[0].text, /已完成/);
    assert.equal(views[0].tone, 'warning');
  }
});

test('Claude 统计快照不会变成重复工具卡', () => {
  const views = sessionMessageViews([{ message: { type: 'session-output', timestamp: 'now', payload: {
    eventType: 'claude-code/toolSnapshot', chunk: '不应展示的统计摘要', jsonPayload: { itemId: 'tool', status: 'completed' },
  } } }]);
  assert.equal(views.length, 0);
});
