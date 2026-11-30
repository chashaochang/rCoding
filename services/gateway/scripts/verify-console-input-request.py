"""结构化问答浏览器回归；拦截 API/WS，仅使用本地页面，不连接在用 Gateway。"""
import asyncio
import json
import mimetypes
import os
import re
from pathlib import Path
from urllib.parse import urlsplit, parse_qs

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
ASSETS = ROOT / 'services/gateway/src/console-assets'
EVIDENCE = ROOT / 'dist/review/structured-questions-20261016'
STAMP = '2026-10-16T08:00:00.000Z'


async def main():
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    errors, posts, checks, sockets = [], [], [], []
    source = dict(id='source', provider='codex', providerConfigId='test', sessionType='development',
                  status='running', activeTurnId='turn', canResume=True, title='问答交互验收',
                  prompt='分析使用场景', workspacePath='/test', command='codex', args=[],
                  providerSessionId='thread', createdAt=STAMP, lastUpdatedAt=STAMP)
    request = dict(id='request', sessionId='source', threadId='thread', turnId='turn', itemId='native',
                   status='pending', transport='async-message', isBlocking=False, createdAt=STAMP,
                   questions=[dict(id='q1', question='这次 Console 的统一，使用场景更偏向哪一种？', isOther=True,
                                   options=[dict(label='以电脑工作台为主，兼顾窄屏（推荐）', description=''),
                                            dict(label='电脑和手机浏览器同等优化', description='')]),
                              dict(id='q2', question='还有哪些需要保留的细节？', isOther=True, options=[])])
    requests = [request]
    def event(kind, payload):
        return dict(type=kind, sessionId='source', timestamp=STAMP, payload=payload)
    history = [dict(message=event('input-requested', dict(request=request))),
               dict(message=event('session-output', dict(eventType='item/completed', jsonPayload=dict(
                   turnId='turn', item=dict(id='native', type='agentMessage', text='使用场景？', inputRequest=request)))))]
    mode = 'error'
    async with async_playwright() as p:
        executable = os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE')
        browser = await p.chromium.launch(headless=True, args=['--no-sandbox'],
                                         **({'executable_path': executable} if executable else {}))
        context = await browser.new_context(viewport={'width': 1400, 'height': 920}, reduced_motion='reduce')
        await context.add_init_script("""localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');
            sessionStorage.setItem('rcodexConsoleView','sessions');
            sessionStorage.setItem('rcodexConsoleSessionTabs',JSON.stringify({order:['source'],activeId:'source'}));""")
        def socket_handler(ws):
            sockets.append(ws)
            ws.on_message(lambda _: None)
        await context.route_web_socket('**/*', socket_handler)
        async def route_handler(route):
            path = urlsplit(route.request.url).path
            query = parse_qs(urlsplit(route.request.url).query)
            if path == '/console' or path.startswith('/console/'):
                target = ASSETS / ('index.html' if path == '/console' else path[len('/console/'):])
                if target.is_file():
                    return await route.fulfill(path=str(target), content_type=mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
                return await route.fulfill(status=404, json={})
            if path == '/console-api/summary':
                return await route.fulfill(json=dict(gateway=dict(version='1.5.20', timestamp=STAMP), workspaces=[],
                    models=dict(providers=[dict(provider='codex', providerConfigId='test', label='Codex', enabled=True,
                                                models=[dict(id='test', label='Test')])]), usage={}, diagnostics=[], approvals=[]))
            if path == '/protocol': return await route.fulfill(json={'capabilities': {}})
            if path == '/sessions':
                items = [] if query.get('visibility') == ['hidden'] else [source]
                return await route.fulfill(json=dict(items=items, hasMore=False, summary=dict(totalCount=len(items))))
            if path == '/sessions/source/workbench':
                return await route.fulfill(json=dict(session=source, events=dict(events=history, hasMore=False), approvals=[], inputRequests=requests))
            if path == '/sessions/source/timeline': return await route.fulfill(json=dict(items=[], hasMore=False, latestSequence=0))
            if path == '/sessions/source': return await route.fulfill(json=dict(session=source))
            if re.fullmatch(r'/sessions/source/input-requests/[^/]+/resolve', path):
                data = route.request.post_data_json
                posts.append(data)
                if mode == 'error': return await route.fulfill(status=503, json=dict(error='not_sent', message='回答未发送成功，请保留内容后重试'))
                current = next(r for r in requests if r['id'] == path.split('/')[-2])
                current.update(status='submitted', answers=data['answers'], skippedQuestionIds=data['skippedQuestionIds'])
                return await route.fulfill(json=dict(request=current))
            assert route.request.method in ['GET', 'HEAD'], path
            return await route.fulfill(json={})
        await context.route('**/*', route_handler)
        page = await context.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        def emit(message):
            for ws in sockets:
                if parse_qs(urlsplit(ws.url).query).get('sessionId') == ['source']:
                    ws.send(json.dumps(message))
        try:
            await page.goto('http://question.test/console')
            card = page.locator('[data-input-request-id="request"]')
            await expect(card).to_have_count(1)
            await expect(card.locator('.question-form')).to_be_visible()
            await card.get_by_label('以电脑工作台为主，兼顾窄屏（推荐）', exact=True).check()
            assert not posts
            field = card.get_by_role('textbox', name='还有哪些需要保留的细节？')
            await field.fill('保持现有配色，消息区不要丢焦点。')
            await field.evaluate('(e) => { window.questionField = e; e.focus(); }')
            emit(event('session-output', dict(eventType='item/agentMessage/delta', jsonPayload=dict(
                itemId='progress', turnId='turn', delta='我继续检查布局。'))))
            await expect(page.locator('#sessionMessageList')).to_contain_text('我继续检查布局。')
            assert await field.evaluate('(e) => e === window.questionField && document.activeElement === e')
            await card.get_by_role('button', name='提交回答', exact=True).click()
            await expect(card.get_by_role('alert')).to_contain_text('回答未发送成功')
            await expect(field).to_have_value('保持现有配色，消息区不要丢焦点。')
            first_id = posts[-1]['submissionId']
            # 关卡片再打开、刷新页面都保留本页草稿。
            await card.locator('summary').click()
            await card.locator('summary').click()
            await expect(field).to_have_value('保持现有配色，消息区不要丢焦点。')
            await page.reload()
            await expect(field).to_have_value('保持现有配色，消息区不要丢焦点。')
            mode = 'ok'
            await card.get_by_role('button', name='提交回答', exact=True).click()
            await expect(card.locator('.question-status')).to_have_text('已回答')
            assert posts[-1]['submissionId'] == first_id and len(posts) == 2
            assert posts[-1]['answers'] == {'q1': ['以电脑工作台为主，兼顾窄屏（推荐）'], 'q2': ['保持现有配色，消息区不要丢焦点。']}
            await expect(field).to_be_disabled()
            checks.append('selection-no-send-multi-question-error-retry-draft-focus-reload')
            second = {**request, 'id': 'second', 'itemId': 'second-native', 'status': 'pending', 'answers': None}
            requests.append(second)
            emit(event('input-requested', dict(request=second)))
            other = page.locator('[data-input-request-id="second"]')
            await expect(other).to_be_visible()
            await other.get_by_label('自己填写', exact=True).check()
            await other.get_by_role('textbox', name=request['questions'][0]['question']).fill('优先桌面')
            await other.locator('.question-field').nth(1).get_by_label('暂不回答', exact=True).check()
            # 另一端已提交时当前表单立即锁定，不再允许重复发送。
            emit(event('input-resolved', dict(request={**second, 'status': 'sending'})))
            await expect(other.get_by_role('button', name='提交回答')).to_be_disabled()
            source.update(status='completed', activeTurnId=None)
            emit(event('session-status', dict(session=source, status='completed')))
            second['status'] = 'expired'
            emit(event('input-resolved', dict(request=second)))
            await expect(other.get_by_role('button', name='继续回答')).to_be_enabled()
            for width, theme in [(320, 'light'), (390, 'dark'), (1400, 'dark')]:
                await page.set_viewport_size(dict(width=width, height=844))
                await page.evaluate('(theme) => document.documentElement.dataset.themeMode = theme', theme)
                await other.scroll_into_view_if_needed()
                assert await other.evaluate('(e) => e.scrollWidth <= e.clientWidth + 1')
                assert not await page.evaluate('document.documentElement.scrollWidth > innerWidth')
                await page.screenshot(path=str(EVIDENCE / f'console-{width}-{theme}.png'))
            await other.get_by_role('button', name='继续回答').click()
            await expect(other.locator('.question-status')).to_have_text('已回答')
            assert posts[-1]['continueAfterTurn'] is True and posts[-1]['skippedQuestionIds'] == ['q2']
            checks.append('cross-client-disable-free-text-skip-expired-continue-narrow-dark')
            await page.locator('#localeToggleButton').click()
            await expect(other.locator('.question-status')).to_have_text('Answered')
            await expect(other.get_by_label('Write your own', exact=True)).to_have_count(1)
            await expect(other.locator('legend').first).to_contain_text('使用场景')
            # 历史页只先建立摘要，展开后才创建表单。
            lazy = await page.evaluate('''async () => {
              const { createInputRequestController } = await import('/console/console-input-request.js?v=structured-questions-20261016');
              const controller = createInputRequestController({ storage: null, submit: async () => {}, getSession: () => ({status:'completed'}) });
              const cards = Array.from({length:50}, (_, i) => controller.render({id:'past'+i,sessionId:'past',
                status:'expired',transport:'async-message',questions:[{id:'q',question:'历史问题',isOther:true,options:[]}]}));
              return {cards:cards.length, forms:cards.filter(c=>c.querySelector('form')).length};
            }''')
            assert lazy == dict(cards=50, forms=0)
            checks.append('locale-switch-keeps-user-text-history-forms-lazy')
            # 原生题目 ID 是外部字符串，不能误用对象继承字段而串改其他题目的草稿。
            special_ids = await page.evaluate('''async () => {
              const { createInputRequestController } = await import('/console/console-input-request.js?v=structured-questions-20261016');
              let sent;
              const request = {id:'special',sessionId:'special',status:'pending',transport:'server-request',
                questions:['__proto__','constructor','ordinary'].map(id=>({id,question:id,isOther:true,options:[]}))};
              const controller = createInputRequestController({storage:null, getSession:()=>({status:'running'}),
                submit:async (_,data)=>{sent=data;return {...request,status:'submitted',answers:data.answers};}});
              const card = controller.render(request);
              for (const [index,input] of [...card.querySelectorAll('textarea')].entries()) {
                input.value='answer-'+index; input.dispatchEvent(new Event('input'));
              }
              card.querySelector('form').dispatchEvent(new Event('submit',{cancelable:true}));
              await Promise.resolve();
              // 用 JSON 字符串检查实际请求正文，避免浏览器测试桥转译对象时吞掉 __proto__ 键。
              return {answers:JSON.stringify(sent?.answers), prototypeClean:!Object.hasOwn(Object.prototype,'mode')
                && !Object.hasOwn(Object,'mode')};
            }''')
            special_ids['answers'] = json.loads(special_ids['answers'])
            assert special_ids == dict(answers={'__proto__':['answer-0'], 'constructor':['answer-1'], 'ordinary':['answer-2']}, prototypeClean=True), special_ids
            checks.append('native-question-ids-do-not-share-prototype-drafts')
            assert not errors, errors
            result = dict(checks=checks, pageErrors=errors, postCount=len(posts))
            (EVIDENCE / 'console-result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2))
            print(json.dumps(result, ensure_ascii=False))
        except Exception:
            await page.screenshot(path=str(EVIDENCE / 'console-failure.png'))
            print(json.dumps(dict(errors=errors, checks=checks, posts=posts), ensure_ascii=False))
            raise
        finally:
            await browser.close()


asyncio.run(main())
