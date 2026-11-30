import assert from 'node:assert/strict';
import test from 'node:test';
import { createConsoleLoadingController, loadingTargetsForRequest } from './console-assets/console-loading.js';

class Node {
  id = 'extensionList';
  hidden = false;
  textContent = '';
  innerHTML = '';
  className = '';
  attrs = new Map();
  classes = new Set();
  children = new Map<string, Node>();
  classList = {
    toggle: (key: string, value: boolean) => value ? this.classes.add(key) : this.classes.delete(key),
    add: (key: string) => this.classes.add(key),
    remove: (key: string) => this.classes.delete(key),
  };
  querySelector(key: string): Node { if (!this.children.has(key)) this.children.set(key, new Node()); return this.children.get(key)!; }
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  removeAttribute(key: string) { this.attrs.delete(key); }
  addEventListener() {}
  before() {}
  append() {}
  remove() {}
}

test('管理读请求定向映射，写操作与会话消息不触发加载提示', () => {
  assert.deepEqual(loadingTargetsForRequest('/schedules?status=active'), ['scheduleTaskList']);
  assert.deepEqual(loadingTargetsForRequest('/schedules', {method: 'POST'}), []);
  assert.deepEqual(loadingTargetsForRequest('/sessions/123/events'), []);
  assert.deepEqual(loadingTargetsForRequest('/extensions/sources/provider/skills'), ['extensionList']);
});

test('并发请求全部结束才清加载，失败可重试，刷新保留数据，退出后旧请求无效', () => {
  const target = new Node();
  const statuses: Node[] = [];
  const pending = new Map<number, () => void>();
  let serial = 0;
  const controller = createConsoleLoadingController({
    document: { body: new Node(), getElementById: () => target, createElement: () => { const node = new Node(); statuses.push(node); return node; } },
    timers: {setTimeout: (fn: () => void) => {pending.set(++serial, fn); return serial;}, clearTimeout: (id: number) => pending.delete(id)},
  });
  const flush = () => { for (const fn of pending.values()) fn(); pending.clear(); };
  const first = controller.begin(['extensionList']);
  const second = controller.begin(['extensionList']);
  const progress = statuses.find(node => node.className === 'console-load-progress')!;
  assert.equal(progress.hidden, true);
  assert.equal(statuses[0].classes.has('is-initial'), true);
  first(); flush(); assert.equal(target.attrs.get('aria-busy'), 'true');
  assert.equal(progress.hidden, false);
  second(true); flush(); assert.equal(statuses[0].classes.has('is-error'), true);
  assert.equal(progress.hidden, true);
  assert.equal(statuses[0].querySelector('button').hidden, false);
  const recover = controller.begin(['extensionList']); recover(); flush();
  assert.equal(statuses[0].hidden, true);
  const refresh = controller.begin(['extensionList']);
  assert.equal(statuses[0].classes.has('is-initial'), false);
  assert.equal(statuses[0].querySelector('.console-load-label').textContent, '刷新中');
  controller.reset(); refresh(true); flush();
  assert.equal(pending.size, 0);
  assert.equal(target.attrs.has('aria-busy'), false);
});

test('快速请求不闪烁，多区域共用单条提示，重置取消延迟显示', () => {
  const targets = new Map(['extensionList', 'providerStrip'].map(id => {
    const node = new Node(); node.id = id; return [id, node];
  }));
  const nodes: Node[] = [];
  const pending = new Map<number, () => void>();
  let serial = 0;
  const controller = createConsoleLoadingController({
    document: { body: new Node(), getElementById: (id: string) => targets.get(id),
      createElement: () => { const node = new Node(); nodes.push(node); return node; } },
    timers: { setTimeout: (fn: () => void) => { pending.set(++serial, fn); return serial; },
      clearTimeout: (id: number) => pending.delete(id) },
  });
  const flush = () => { for (const fn of pending.values()) fn(); pending.clear(); };
  const quick = controller.begin(['extensionList']);
  const progress = nodes.find(node => node.className === 'console-load-progress')!;
  quick(); flush();
  assert.equal(progress.hidden, true);
  const first = controller.begin(['extensionList']);
  const second = controller.begin(['providerStrip']);
  flush(); first(); flush();
  assert.equal(progress.hidden, false);
  assert.equal(nodes.filter(node => node.className === 'console-load-progress').length, 1);
  second(); flush();
  assert.equal(progress.hidden, true);
  const stale = controller.begin(['providerStrip']);
  controller.reset(); stale(); flush();
  assert.equal(pending.size, 0);
  assert.equal(targets.get('providerStrip')!.attrs.has('aria-busy'), false);
});
