import test from 'node:test';
import assert from 'node:assert/strict';
import { PiAgentEventAdapter, type PiAgentOutput } from './pi-agent-event-adapter.js';
import { filterServerMessageForClient } from './event-payload-filter.js';
import { sessionMessageViews } from './console-assets/console-utils.js';
import type { ServerMessage } from './protocol.js';

const event = (output: PiAgentOutput): ServerMessage => ({ type: 'session-output', sessionId: 's',
  timestamp: '2026-10-28T01:00:00Z', payload: { sessionId: 's', stream: 'event', ...output } });

test('Pi 长回复有界流式与终态预览一致，完整文本交给归档且精简协议保留引用', () => {
  const outputs: PiAgentOutput[] = [], sources: any[] = [];
  const adapter = new PiAgentEventAdapter('t', (output, source?: any) => { outputs.push(output); if (source) sources.push(source); });
  const full = '甲🙂'.repeat(20000);
  adapter.handle({ type: 'message_start', message: { role: 'assistant' } });
  for (let i = 0; i < full.length; i += 10000) adapter.handle({ type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: full.slice(i, i + 10000) } });
  adapter.handle({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: full }] } });
  const streamed = outputs.filter(o => o.eventType === 'item/agentMessage/delta').map(o => o.chunk).join('');
  const item = outputs.at(-1)!.jsonPayload!.item as any;
  assert.ok(streamed.length <= 32768);
  assert.equal(item.text, streamed);
  assert.equal(item.textTruncated, true);
  assert.equal(sources.find(s => s.field === 'text')?.text, full);
  item.textContent = { contentRef: 'answer-ref', totalBytes: 140000, retainedBytes: 140000, omittedBytes: 0 };
  const compact = filterServerMessageForClient(event(outputs.at(-1)!), { includeRaw: false });
  assert.equal((compact.payload as any).jsonPayload.item.textContent.contentRef, 'answer-ref');
  const view = sessionMessageViews([compact]).find((v: any) => v.kind === 'assistant');
  assert.equal(view.agentContent.contentRef, 'answer-ref');
});

test('Pi 实际压缩摘要和 token 数通过精简协议进入会话流，长摘要可按需读', () => {
  const outputs: PiAgentOutput[] = [], sources: any[] = [];
  const adapter = new PiAgentEventAdapter('t', (o, s?: any) => { outputs.push(o); if (s) sources.push(s); });
  const summary = '真实上下文🙂\n'.repeat(900);
  adapter.handle({ type: 'compaction_start', reason: 'threshold' });
  adapter.handle({ type: 'compaction_end', reason: 'threshold', result: { summary, tokensBefore: 150000 } });
  const done = outputs.at(-1)!;
  (done.jsonPayload!.item as any).summaryContent = { contentRef: 'summary-ref', totalBytes: 30000, retainedBytes: 30000, omittedBytes: 0 };
  const views = sessionMessageViews(outputs.map(o => filterServerMessageForClient(event(o), { includeRaw: false })));
  assert.equal(views.length, 1);
  assert.equal(views[0].compactionStatus, 'completed');
  assert.ok(views[0].details.some((d: any) => d.body.includes('150000')));
  const detail = views[0].details.find((d: any) => d.title === '压缩摘要');
  assert.ok(detail.body.startsWith('真实上下文'));
  assert.equal(detail.agentContent.contentRef, 'summary-ref');
  assert.equal(sources.find(s => s.field === 'summary')?.text, summary);
});

test('Pi 思考正文可展开，完成后不再停在思考中，长工具输出显式截断', () => {
  const outputs: PiAgentOutput[] = [];
  const adapter = new PiAgentEventAdapter('t', o => outputs.push(o));
  adapter.handle({ type: 'message_start', message: { role: 'assistant' } });
  adapter.handle({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: '思考步骤\n'.repeat(150) } });
  adapter.handle({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'thinking', thinking: '思考步骤\n'.repeat(150) }] } });
  adapter.handle({ type: 'tool_execution_start', toolCallId: 'read', toolName: 'read', args: { path: 'x' } });
  adapter.handle({ type: 'tool_execution_end', toolCallId: 'read', toolName: 'read', result: { content: [{ type: 'text', text: 'x'.repeat(60000) }] } });
  const views = sessionMessageViews(outputs.map(o => filterServerMessageForClient(event(o), { includeRaw: false })));
  const thinking = views.find((v: any) => v.label === '思考');
  assert.equal(thinking.text, '思考完成');
  assert.ok(thinking.details.some((d: any) => d.body.includes('思考步骤')));
  const tool = views.find((v: any) => v.id === 'pi-tool-t-read');
  assert.ok(tool.details.some((d: any) => d.body.includes('输出预览已截断')));
});


test('Pi 旧历史的轮次结束能关闭残留卡片，保留已完成项和工具输出', () => {
  const outputs: PiAgentOutput[] = [
    { eventType: 'pi-agent/toolSnapshot', chunk: '', jsonPayload: { turnId: 't', itemId: 'tool', toolName: 'bash', command: 'npm test', status: 'inProgress', output: '保留输出' } },
    { eventType: 'pi-agent/inputStatus', chunk: '', jsonPayload: { turnId: 't', inputId: 'input', status: 'queued' } },
    { eventType: 'pi-agent/retryStatus', chunk: '', jsonPayload: { turnId: 't', status: 'running' } },
    { eventType: 'item/reasoning/textDelta', chunk: '思考预览', jsonPayload: { turnId: 't', itemId: 'm', sourceProvider: 'pi-agent' } },
    { eventType: 'pi-agent/toolSnapshot', chunk: '', jsonPayload: { turnId: 't', itemId: 'done', toolName: 'read', status: 'completed', output: '已完成' } },
    { eventType: 'turn/completed', chunk: '', jsonPayload: { turnId: 't', turn: { id: 't', status: 'failed' } } },
  ];
  const views = sessionMessageViews(outputs.map(o => event(o)));
  assert.match(views.find((v: any) => v.id === 'pi-tool-t-tool')!.text, /已取消/);
  assert.ok(views.find((v: any) => v.id === 'pi-tool-t-tool')!.details.some((d: any) => d.body === '保留输出'));
  assert.equal(views.find((v: any) => v.id === 'pi-input-t-input')!.text, '输入未处理，已取消');
  assert.equal(views.find((v: any) => v.id === 'pi-retry-t')!.text, '重试失败');
  assert.equal(views.find((v: any) => v.id === 'reasoning-m')!.text, '思考未完成');
  assert.match(views.find((v: any) => v.id === 'pi-tool-t-done')!.text, /执行完成/);
});

test('Pi 异常断开时思考预览达到上限仍明确标识截断', () => {
  const outputs: PiAgentOutput[] = [];
  const adapter = new PiAgentEventAdapter('t', o => outputs.push(o));
  adapter.handle({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: '思'.repeat(50000) } });
  adapter.close(false);
  assert.equal(outputs.at(-1)!.jsonPayload!.textTruncated, true);
  assert.equal(outputs.at(-1)!.jsonPayload!.textChars, 50000);
});
