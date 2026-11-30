"""隔离浏览器回归：仅拦截本地源码和模拟 API，不连接真实 Gateway 或模型。

需要 Python Playwright 及 Chromium。运行：python3 scripts/verify-console-session-branch.py
可用 PLAYWRIGHT_CHROMIUM_EXECUTABLE 指定已有浏览器路径。
"""
import asyncio, json, mimetypes, os, re
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
ASSETS = ROOT / 'services/gateway/src/console-assets'
EVIDENCE = ROOT / 'dist/review/console-session-branch-20261014'
EVIDENCE.mkdir(parents=True, exist_ok=True)
BASE = 'http://console-branch.test'
STAMP = '2026-10-14T08:00:00.000Z'
def session(id, title, **extra):
    return dict(id=id, provider='codex', providerConfigId='codex-test', sessionType='development', status='completed', canResume=True,
        displayName=title, title=title, prompt='请设计侧栏的布局', latestPrompt='请设计侧栏的布局', workspacePath='/projects/console-demo', command='codex', args=[],
        providerSessionId='thread-'+id, lastCompletedTurnId='turn-2', createdAt=STAMP, lastUpdatedAt=STAMP, **extra)
def events(id, cutoff='turn-2'):
    out=[]
    def add(type, payload):
        out.append({'message': dict(type=type, sessionId=id, timestamp=f'2026-10-14T08:00:{len(out):02}.000Z', payload={'sessionId':id, **payload})})
    for turn in ['turn-1','turn-2']:
        add('session-user-input', {'prompt':'请帮我分析这个方案' if turn=='turn-1' else '继续完善侧栏的交互', 'turnId':turn})
        add('session-output', {'stream':'event','eventType':'item/completed','jsonPayload':{'turnId':turn,'item':{'type':'agentMessage','id':'comment-'+turn,'text':'我先检查现有布局。','phase':'commentary'}}})
        add('session-output', {'stream':'event','eventType':'item/completed','jsonPayload':{'turnId':turn,'item':{'type':'agentMessage','id':'answer-'+turn,'text':'## 布局建议\n\n新会话作为主操作保持清晰。导入、设置等低频操作放在顶部工具栏。\n\n- 会话列表保留更多菜单\n- 操作入口使用统一线性图标','phase':'final_answer'}}})
        add('session-output', {'stream':'event','eventType':'turn/completed','jsonPayload':{}})
        if turn==cutoff: break
    return out

async def main():
    errors=[]; calls=[]; checks=[]; extras=[]; mode='ok'; gate=asyncio.Event(); started=asyncio.Event(); branches={}; index=0; created_by_key={}; source_missing=False
    source=session('source','侧栏布局讨论')
    other=session('other','接口设计')
    unsupported=session('claude','其他会话'); unsupported['provider']='claude-code'; unsupported['providerConfigId']='claude-test'
    sessions={s['id']:s for s in [source,other,unsupported]}
    def catalog(provider,id): return {'provider':provider,'providerConfigId':id,'label':provider,'enabled':True,'models':[{'id':'gpt-test','label':'GPT Test'}]}
    async with async_playwright() as p:
        chromium=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE')
        browser=await p.chromium.launch(headless=True,args=['--no-sandbox'],**({'executable_path':chromium} if chromium else {}))
        context=await browser.new_context(viewport={'width':1400,'height':920},reduced_motion='reduce')
        await context.add_init_script("""localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only'); sessionStorage.setItem('rcodexConsoleView','sessions');sessionStorage.setItem('rcodexConsoleSessionTabs', JSON.stringify({order:['source'],activeId:'source'}));""")
        await context.route_web_socket('**/*',lambda ws: ws.on_message(lambda msg: None))
        async def route_handler(route):
            nonlocal index,mode
            req=route.request; path=urlsplit(req.url).path; query=parse_qs(urlsplit(req.url).query)
            if path=='/console' or path.startswith('/console/'):
                target=ASSETS/('index.html' if path=='/console' else path[len('/console/'):])
                if target.is_file(): return await route.fulfill(path=str(target), content_type=mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
                return await route.fulfill(status=404,json={'error':'asset_missing','path':path})
            if path=='/console-api/summary':
                return await route.fulfill(json={'gateway':{'version':'1.5.15','timestamp':STAMP},'workspaces':[],'models':{'providers':[catalog('codex','codex-test'),catalog('claude-code','claude-test')]},'usage':{},'diagnostics':[],'approvals':[]})
            if path=='/protocol': return await route.fulfill(json={'capabilities':{'assistantSessions':{'supported':True}}})
            if path=='/sessions':
                items=[] if query.get('visibility')==['hidden'] else list(sessions.values())
                return await route.fulfill(json={'items':items,'hasMore':False,'nextCursor':None,'summary':{'totalCount':len(items)}})
            match=re.fullmatch(r'/sessions/([^/]+)/(workbench|timeline)',path)
            if match:
                id,child=match.groups()
                if child=='timeline': return await route.fulfill(json={'items':[],'hasMore':False,'latestSequence':0})
                return await route.fulfill(json={'session':sessions[id], 'events':{'events':events(id,branches.get(id,'turn-2')),'hasMore':False},'approvals':[],'inputRequests':[]})
            match=re.fullmatch(r'/sessions/([^/]+)/branch',path)
            if match:
                data=req.post_data_json; calls.append({'path':path,'method':req.method,'body':data.copy()})
                assert req.method=='POST' and set(data).issubset({'requestId','lastTurnId'}), data
                if mode=='delayed': started.set(); await gate.wait()
                if mode=='error': return await route.fulfill(status=502,json={'error':'branch_failed','message':'未能完整继承上下文'})
                if mode=='old': return await route.fulfill(status=404,json={'error':'not_found'})
                key=data['requestId']
                if key not in created_by_key:
                    index+=1; id='branch-'+str(index); cutoff=data.get('lastTurnId','turn-2'); branches[id]=cutoff
                    sessions[id]=session(id,'侧栏布局讨论 · 分支',forkedFromSessionId=match[1],forkedFromTurnId=cutoff,forkedFromTitle=sessions[match[1]]['displayName'])
                    created_by_key[key]=id
                return await route.fulfill(status=201,json={'session':sessions[created_by_key[key]]})
            match=re.fullmatch(r'/sessions/([^/]+)',path)
            if match:
                calls.append({'path':path,'method':req.method})
                if source_missing or match[1] not in sessions: return await route.fulfill(status=404,json={'error':'session_not_found'})
                return await route.fulfill(json={'session':sessions[match[1]]})
            if req.method not in ['GET','HEAD']: raise AssertionError('Unexpected mutation '+path)
            return await route.fulfill(json={})
        await context.route('**/*',route_handler)
        page=await context.new_page(); page.on('pageerror',lambda error: errors.append(str(error)))
        page.on('console',lambda msg: extras.append(msg.text) if msg.type=='warning' else None)
        try:
            await page.goto(BASE+'/console')
            title = page.locator('#sessionTabs .active .session-tab-label')
            await expect(title).to_have_text('侧栏布局讨论')
            await expect(page.locator('[data-session-branch]')).to_have_count(2)
            await page.locator('#sessionPromptInput').fill('这是一段未发送的原聊天草稿')
            await page.locator('[data-session-menu-id="source"]').click()
            await expect(page.locator('[data-session-action="branch"]')).to_be_visible()
            await page.screenshot(path=str(EVIDENCE/'desktop-menu-zh.png'))
            await page.keyboard.press('Escape')
            await page.locator('[data-session-branch="turn-1"]').click()
            await expect(title).to_have_text('侧栏布局讨论 · 分支')
            await expect(page.locator('#sessionPromptInput')).to_have_value('')
            await expect(page.locator('[data-session-branch]')).to_have_count(1)
            await expect(page.locator('#sessionBranchSource')).to_be_visible()
            await expect(page.locator('#sessionBranchSourceNote')).to_contain_text('共用工作目录')
            await page.screenshot(path=str(EVIDENCE/'desktop-branch-source-zh.png'))
            await page.locator('#sessionBranchSourceButton').click()
            await expect(title).to_have_text('侧栏布局讨论')
            await expect(page.locator('#sessionPromptInput')).to_have_value('这是一段未发送的原聊天草稿')
            checks.append('message-cutoff-source-navigation-draft-preserved')
            # 列表入口以最近完成轮次创建；请求期间切换到其他聊天，不抢导航。
            mode='delayed'; before=len([c for c in calls if c['method']=='POST'])
            await page.locator('[data-session-menu-id="source"]').click()
            await page.locator('[data-session-action="branch"]').click()
            await asyncio.wait_for(started.wait(),5)
            await expect(page.locator('#sessionBranchNoticeMessage')).to_contain_text('正在从')
            await expect(page.locator('[data-session-branch="turn-2"]')).to_be_disabled()
            await page.locator('[data-session-id="other"]').click()
            gate.set(); await expect(page.locator('#sessionBranchNoticeAction')).to_have_text('打开新聊天')
            await expect(title).to_have_text('接口设计')
            posts=[c for c in calls if c['method']=='POST']; assert len(posts)==before+1 and 'lastTurnId' not in posts[-1]['body']
            await page.locator('#sessionBranchNoticeAction').click()
            await expect(title).to_have_text('侧栏布局讨论 · 分支')
            checks.append('latest-menu-pending-state-no-navigation-steal')
            # 来源删除留在分支，消息仍然存在。
            source_missing=True
            await page.locator('#sessionBranchSourceButton').click()
            await expect(page.locator('#sessionBranchSourceError')).to_have_text('原聊天已删除或不可用。')
            await expect(title).to_have_text('侧栏布局讨论 · 分支')
            source_missing=False; checks.append('deleted-source-keeps-branch')
            # 服务失败重试复用 requestId。
            await page.locator('[data-session-tab-id="source"]').click(); mode='error'
            await page.locator('[data-session-branch="turn-2"]').click()
            await expect(page.locator('#sessionBranchNoticeAction')).to_have_text('重试')
            # 两类提示共用右上角实色容器；失败保留，普通提示支持阅读、选取与关闭。
            await page.clock.install()
            await page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{}}})")
            await page.locator('.session-message-action-button.copy').last.click()
            await expect(page.locator('#sessionNoticeMessage')).to_have_text('已复制消息内容。')
            regular=await page.locator('#sessionNotice').bounding_box()
            branch_notice=await page.locator('#sessionBranchNotice').bounding_box()
            assert regular['y']==62 and branch_notice['y']>=regular['y']+regular['height']+7
            assert abs(regular['x']+regular['width']-1384)<1
            for notice_id in ['sessionNotice','sessionBranchNotice']:
                styles=await page.locator('#'+notice_id).evaluate('(node)=>({background:getComputedStyle(node).backgroundColor,pointer:getComputedStyle(node).pointerEvents,select:getComputedStyle(node).userSelect})')
                assert styles['background'].startswith('rgb('),styles
                assert styles['pointer']=='auto' and styles['select']=='text',styles
            await page.locator('#sessionNotice').hover()
            await page.clock.fast_forward(30000)
            await expect(page.locator('#sessionNotice')).to_be_visible()
            await page.mouse.move(0,0)
            await page.clock.fast_forward(14000)
            await expect(page.locator('#sessionNotice')).to_be_visible()
            await page.clock.fast_forward(1100)
            await expect(page.locator('#sessionNotice')).to_be_hidden()
            await expect(page.locator('#sessionBranchNotice')).to_be_visible()
            await page.locator('.session-message-action-button.copy').last.click()
            await expect(page.locator('#sessionNotice')).to_be_visible()
            await page.evaluate("""const range=document.createRange();range.selectNodeContents(document.getElementById('sessionNoticeMessage'));const selection=getSelection();selection.removeAllRanges();selection.addRange(range);""")
            await page.mouse.move(0,0)
            await page.clock.fast_forward(30000)
            await expect(page.locator('#sessionNotice')).to_be_visible()
            assert await page.evaluate('getSelection().toString()')=='已复制消息内容。'
            await page.evaluate('getSelection().removeAllRanges()')
            await page.locator('#sessionNoticeClose').focus()
            await page.clock.fast_forward(30000)
            await expect(page.locator('#sessionNotice')).to_be_visible()
            await page.locator('#sessionNoticeClose').click()
            await expect(page.locator('#sessionNotice')).to_be_hidden()
            await page.evaluate("Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('denied')}}})")
            await page.locator('.session-message-action-button.copy').last.click()
            await expect(page.locator('#sessionNotice')).to_have_class('console-toast risk')
            await page.mouse.move(0,0)
            await page.clock.fast_forward(60000)
            await expect(page.locator('#sessionNotice')).to_be_visible()
            await page.set_viewport_size({'width':390,'height':844})
            await page.emulate_media(color_scheme='dark')
            compact=await page.locator('#sessionNotice').bounding_box()
            assert compact['y']==54 and compact['x']>=11 and compact['x']+compact['width']<=379
            assert (await page.locator('#sessionNotice').evaluate('(node)=>getComputedStyle(node).backgroundColor')).startswith('rgb(')
            assert not await page.evaluate('document.documentElement.scrollWidth>innerWidth')
            await page.screenshot(path=str(EVIDENCE/'compact-notice-copy-dark.png'))
            await page.set_viewport_size({'width':1400,'height':920})
            await page.emulate_media(color_scheme='light')
            await page.screenshot(path=str(EVIDENCE/'desktop-notice-stack.png'))
            await page.locator('#sessionNoticeClose').click()
            checks.append('top-right-solid-stacked-notices-15s-hover-selection-focus-persistent-errors')
            request_id=[c for c in calls if c['method']=='POST'][-1]['body']['requestId']; mode='ok'
            await page.locator('#sessionBranchNoticeAction').click()
            await expect(title).to_have_text('侧栏布局讨论 · 分支')
            assert [c for c in calls if c['method']=='POST'][-1]['body']['requestId']==request_id
            checks.append('retry-idempotency')
            # 五个页签均有草稿时保留原页签，关闭一个后从提示打开已创建分支。
            tab_ids=await page.locator('[data-session-tab-id]').evaluate_all('(nodes)=>nodes.map(n=>n.dataset.sessionTabId)')
            assert len(tab_ids)==5,tab_ids
            for tab_id in tab_ids:
                await page.locator(f'[data-session-tab-id="{tab_id}"]').click()
                await page.locator('#sessionPromptInput').fill('保留 '+tab_id+' 的草稿')
            await page.locator('[data-session-tab-id="source"]').click()
            await page.locator('[data-session-branch="turn-1"]').click()
            await expect(page.locator('#sessionBranchNoticeAction')).to_have_text('打开新聊天')
            await expect(title).to_have_text('侧栏布局讨论')
            await expect(page.locator('#sessionPromptInput')).to_have_value('保留 source 的草稿')
            await expect(page.locator('[data-session-tab-id]')).to_have_count(5)
            await page.locator('[data-session-tab-close="other"]').click()
            await page.locator('#sessionBranchNoticeAction').click()
            await expect(title).to_have_text('侧栏布局讨论 · 分支')
            await expect(page.locator('#sessionPromptInput')).to_have_value('')
            checks.append('five-tabs-preserve-all-drafts-and-open-later')
            # 英文、暗色与 390px 窄屏，不出现横向溢出。
            toggle=page.locator('#localeToggle')
            if not await toggle.count(): toggle=page.locator('[data-console-locale-toggle]').first
            if not await toggle.count(): toggle=page.locator('#localeToggleButton')
            await toggle.click()
            await expect(page.locator('#sessionBranchSourceTitle')).to_contain_text('Branched from:')
            await expect(page.locator('[data-session-branch="turn-1"]')).to_have_attribute('aria-label','Branch from here')
            await page.screenshot(path=str(EVIDENCE/'desktop-branch-en.png'))
            await page.set_viewport_size({'width':390,'height':844})
            await page.emulate_media(color_scheme='dark')
            await expect(page.locator('#sessionBranchSourceButton')).to_be_visible()
            await page.screenshot(path=str(EVIDENCE/'compact-branch-en-dark.png'))
            overflow=await page.evaluate('document.documentElement.scrollWidth > innerWidth')
            assert not overflow, 'horizontal overflow'
            checks.append('english-dark-compact-no-overflow')
            await page.set_viewport_size({'width':1400,'height':920})
            await page.locator('[data-session-tab-id="source"]').click()
            mode='old'
            await page.locator('[data-session-branch="turn-2"]').click()
            await expect(page.locator('#sessionBranchNoticeMessage')).to_have_text('This Gateway does not support chat branching. Upgrade and try again.')
            await page.locator('#sessionBranchNoticeClose').click()
            checks.append('old-gateway-upgrade-message-english')
            await page.locator('[data-session-id="claude"]').click()
            await expect(page.locator('[data-session-branch]')).to_have_count(0)
            await page.locator('[data-session-menu-id="claude"]').click()
            await expect(page.locator('[data-session-action="branch"]')).to_have_count(0)
            checks.append('unsupported-provider-no-entry')
            await page.keyboard.press('Escape')
            assert not errors,errors
            assert not extras,extras
            print(json.dumps({'checks':checks,'calls':calls,'pageErrors':errors,'warnings':extras},ensure_ascii=False,indent=2))
            (EVIDENCE/'browser-result.json').write_text(json.dumps({'checks':checks,'calls':calls,'pageErrors':errors,'warnings':extras},ensure_ascii=False,indent=2))
        except Exception:
            await page.screenshot(path=str(EVIDENCE/'browser-failure.png'))
            print(json.dumps({'checks':checks,'calls':calls,'pageErrors':errors,'warnings':extras},ensure_ascii=False,indent=2))
            raise
        finally: await browser.close()
asyncio.run(main())
