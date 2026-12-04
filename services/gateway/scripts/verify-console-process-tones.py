"""完整会话过程类型/退出码浏览器回归；所有业务数据均为隔离fixture。"""
import asyncio
import json
import mimetypes
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright, expect

ASSETS = Path(__file__).resolve().parents[1] / 'src/console-assets'
STAMP = '2026-10-30T08:00:00.000Z'
SESSION = dict(id='process-test', provider='codex', providerConfigId='codex-test', sessionType='development',
    status='completed', canResume=True, displayName='过程类型与执行状态', title='过程类型与执行状态',
    prompt='检查项目并验证变更', latestPrompt='检查项目并验证变更', workspacePath='/projects/demo',
    command='codex', args=[], providerSessionId='thread-test', createdAt=STAMP, lastUpdatedAt=STAMP)


def events():
    rows = []
    def add(kind, payload):
        rows.append({'message': {'type': kind, 'sessionId': SESSION['id'], 'timestamp': STAMP, 'payload': payload}})
    add('session-user-input', {'prompt': SESSION['prompt'], 'turnId': 'turn-test'})
    for i, (command, code) in enumerate([('git status --short', 0), ('curl https://example.com', 0),
            ('npm test', 0), ('rg missing src', 1), ('npm run build', 2)]):
        add('session-output', {'eventType': 'item/completed', 'jsonPayload': {'turnId': 'turn-test', 'item': {
            'id': f'cmd-{i}', 'type': 'commandExecution', 'command': command, 'exitCode': code,
            'aggregatedOutput': '检查完成' if code == 0 else '未找到匹配项' if code == 1 else '构建失败'}}})
    # 独立轮次同时覆盖统一时间线，不让它替代上面的兼容命令事件。
    items = [dict(itemId='reasoning', kind='reasoning', text='分析项目结构', status='completed')]
    for tool_type, name, detail in [
            ('read', 'Read', {'path': 'README.md'}),
            ('search', 'Grep', {'query': 'sessionEventTone'}),
            ('fetch', 'WebFetch', {'url': 'https://example.com'}),
            ('subagent', 'Agent', {'task': '检查变更'})]:
        items.append(dict(itemId=tool_type, kind='tool-call', name=name, status='completed', detail={'type': tool_type, **detail}))
    for item in items:
        item.update(turnId='turn-types', sessionId=SESSION['id'], createdAt=STAMP, updatedAt=STAMP)
    add('session-timeline', {'items': items})
    add('session-output', {'eventType': 'warning', 'chunk': '当前配置需要检查', 'jsonPayload': {}})
    add('session-output', {'eventType': 'item/completed', 'jsonPayload': {'turnId': 'turn-test', 'item': {
        'id': 'answer', 'type': 'agentMessage', 'text': '检查完成，请查看上述警告与错误详情。', 'phase': 'final_answer'}}})
    return rows


async def main():
    evidence = Path(tempfile.mkdtemp(prefix='console-process-tones-'))
    checks, errors = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        for width, theme, mode in [(1440, 'professional', 'light'), (1440, 'professional', 'dark'), (390, 'professional', 'dark'), (320, 'rcoding', 'light')]:
            context = await browser.new_context(viewport={'width': width, 'height': 1000}, reduced_motion='reduce')
            await context.add_init_script("""localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');
                sessionStorage.setItem('rcodexConsoleView','sessions');
                sessionStorage.setItem('rcodexConsoleSessionTabs',JSON.stringify({order:['process-test'],activeId:'process-test'}));""")
            await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))
            async def route_handler(route):
                url = urlsplit(route.request.url)
                assert url.netloc == 'console-process.test'
                assert route.request.method in ['GET', 'HEAD']
                path = url.path
                if path == '/console' or path.startswith('/console/'):
                    name = 'index.html' if path == '/console' else path[len('/console/'):]
                    return await route.fulfill(path=str(ASSETS / name), content_type=mimetypes.guess_type(name)[0] or 'application/octet-stream')
                if path == '/console-api/summary':
                    return await route.fulfill(json={'gateway': {'version': '1.5.34'}, 'workspaces': [],
                        'models': {'providers': []}, 'usage': {}, 'diagnostics': [], 'approvals': []})
                if path == '/sessions':
                    return await route.fulfill(json={'items': [SESSION], 'hasMore': False, 'summary': {'totalCount': 1}})
                if path.endswith('/workbench'):
                    return await route.fulfill(json={'session': SESSION, 'events': {'events': events(), 'hasMore': False}, 'approvals': [], 'inputRequests': []})
                if path.endswith('/timeline'):
                    return await route.fulfill(json={'items': next(row['message']['payload']['items'] for row in events() if row['message']['type'] == 'session-timeline'), 'hasMore': False, 'latestSequence': 1})
                if path == '/sessions/process-test':
                    return await route.fulfill(json={'session': SESSION})
                return await route.fulfill(json={})
            await context.route('**/*', route_handler)
            page = await context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            await page.goto('http://console-process.test/console')
            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text(SESSION['title'])
            await page.evaluate('''([theme,mode])=>{const d=document.documentElement.dataset;d.theme=theme;d.themeMode=mode;d.resolvedTheme=mode;}''', [theme, mode])
            # 过程可能默认折叠；由真实的过程汇总入口展开。
            await expect(page.locator('.session-stage-toggle').first).to_be_visible()
            collapsed = page.locator('.session-stage-toggle[aria-expanded="false"]')
            while await collapsed.count():
                await collapsed.first.click()
            await page.locator('.session-event-wrap.tone-error').first.wait_for(state='attached')
            warning = page.locator('.session-event-wrap.tone-warning').filter(has_text='rg missing').first
            error = page.locator('.session-event-wrap.tone-error').filter(has_text='npm run build').first
            await expect(warning.locator('.session-event-status')).to_contain_text('Warning')
            await expect(error.locator('.session-event-status')).to_contain_text('Error')
            await expect(error.locator('.session-event-status')).to_contain_text('2')
            await error.locator('.session-event-line').click(force=True)
            await expect(error.locator('.session-event-details')).to_be_visible()
            await expect(error.locator('.session-event-details')).to_contain_text('构建失败')
            if mode == 'dark':
                for selector, color in [('.topbar', 'rgb(11, 16, 32)'),
                        ('.session-list-pane', 'rgb(17, 24, 39)'),
                        ('.session-detail-pane', 'rgb(11, 16, 32)'),
                        ('.session-drawer', 'rgb(17, 24, 39)')]:
                    assert await page.locator(selector).first.evaluate('(n)=>getComputedStyle(n).backgroundColor') == color, selector
            colors = await page.locator('.session-event-wrap').evaluate_all('''nodes=>Object.fromEntries(nodes.map(n=>[
                [...n.classList].find(c=>c.startsWith('tone-')),getComputedStyle(n.querySelector('.session-event-label')).color]))''')
            assert len(set(colors.values())) >= 8, colors
            contrast = await page.locator('.session-event-label').evaluate_all('''nodes => {
                const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
                const ctx = canvas.getContext('2d', {willReadFrequently:true});
                const rgba = color => {ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1);return [...ctx.getImageData(0,0,1,1).data].map((v,i)=>i===3?v/255:v);};
                const blend = (fg,bg) => fg.slice(0,3).map((v,i)=>v*fg[3]+bg[i]*(1-fg[3]));
                const luminance = c => c.map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
                return nodes.map(node=>{
                    const ancestors=[];for(let p=node;p;p=p.parentElement)ancestors.unshift(p);
                    let bg=[255,255,255];for(const p of ancestors)bg=blend(rgba(getComputedStyle(p).backgroundColor),bg);
                    const fg=blend(rgba(getComputedStyle(node).color),bg), a=luminance(fg), b=luminance(bg);
                    return {tone:[...node.closest('.session-event-wrap').classList].find(c=>c.startsWith('tone-')), ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
                });
            }''')
            assert all(row['ratio'] >= 4.5 for row in contrast), (width, theme, mode, contrast)
            assert not await page.evaluate('document.documentElement.scrollWidth>innerWidth')
            await page.screenshot(path=str(evidence / f'details-{width}-{theme}-{mode}.png'))
            await error.locator('.session-event-line').click(force=True)
            for tone in ['git', 'shell', 'command', 'file', 'search', 'reasoning', 'subagent', 'warning', 'error']:
                await expect(page.locator(f'.session-event-wrap.tone-{tone}').first).to_be_attached()
            await page.locator('.session-event-wrap').first.scroll_into_view_if_needed()
            await page.screenshot(path=str(evidence / f'process-{width}-{theme}-{mode}.png'))
            checks.append({'width': width, 'theme': theme, 'mode': mode, 'colors': colors, 'contrast': contrast})
            await context.close()
        await browser.close()
    assert not errors, errors
    report = {'checks': checks, 'errors': errors, 'evidence': str(evidence)}
    (evidence / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    asyncio.run(main())
