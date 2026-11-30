"""隔离 Console 发送栏几何回归，不连接真实 Gateway 或模型。

运行：PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome python3 services/gateway/scripts/verify-console-composer-layout.py
加 --record-only 保存修复前证据而不因几何断言失败退出。
"""
import argparse
import asyncio
import json
import mimetypes
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect

ASSETS = Path(__file__).resolve().parents[1] / 'src/console-assets'
BASE = 'http://console-composer.test'
STAMP = '2026-10-29T08:00:00.000Z'
MODEL = 'gpt-test-long-model-name-with-reasoning'


async def main(record_only):
    evidence = Path(tempfile.mkdtemp(prefix='console-composer-'))
    errors, checks, failures, calls = [], [], [], []
    usage = 100
    source = dict(id='source', provider='codex', providerConfigId='codex-test',
                  sessionType='development', status='completed', canResume=True,
                  displayName='发送栏布局验证', title='发送栏布局验证', prompt='布局验证',
                  workspacePath='/projects/console-demo', command='codex', args=[],
                  providerSessionId='thread-source', createdAt=STAMP, lastUpdatedAt=STAMP,
                  modelOverride=MODEL)
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, executable_path=os.environ.get(
            'PLAYWRIGHT_CHROMIUM_EXECUTABLE', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        context = await browser.new_context(viewport={'width':390, 'height':844}, reduced_motion='reduce')
        await context.add_init_script("""localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');
            sessionStorage.setItem('rcodexConsoleView','sessions');
            sessionStorage.setItem('rcodexConsoleSessionTabs',JSON.stringify({order:['source'],activeId:'source'}));""")
        await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))

        async def route_handler(route):
            nonlocal source
            req = route.request
            url = urlsplit(req.url)
            assert url.netloc == 'console-composer.test', req.url
            path = url.path
            if path == '/console' or path.startswith('/console/'):
                target = ASSETS / ('index.html' if path == '/console' else path[len('/console/'):])
                assert target.is_file(), path
                return await route.fulfill(path=str(target), content_type=mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
            if path == '/console-api/summary':
                return await route.fulfill(json={'gateway':{'version':'1.5.33','timestamp':STAMP},
                    'workspaces':[], 'models':{'providers':[{'provider':'codex','providerConfigId':'codex-test',
                    'label':'Codex','enabled':True,'models':[{'id':MODEL,'label':MODEL}]}]},
                    'usage':{},'diagnostics':[],'approvals':[]})
            if path == '/protocol':
                return await route.fulfill(json={'capabilities':{'assistantSessions':{'supported':True}}})
            if path == '/sessions':
                return await route.fulfill(json={'items':[source],'hasMore':False,'summary':{'totalCount':1}})
            if path == '/sessions/source/workbench':
                return await route.fulfill(json={'session':source,'events':{'events':[],'hasMore':False},
                    'tokenUsage':None if usage is None else {'lastEventTokens':max(1, usage * 1000),'modelContextWindow':100000},
                    'approvals':[],'inputRequests':[]})
            if path == '/sessions/source/timeline':
                return await route.fulfill(json={'items':[],'hasMore':False,'latestSequence':0})
            if path == '/sessions/source':
                return await route.fulfill(json={'session':source})
            if req.method not in ['GET','HEAD']:
                calls.append({'path':path,'method':req.method,'body':req.post_data_json})
                # 所有写请求仅交给 fixture，未知动作直接失败。
                if path == '/sessions/source/turns':
                    return await route.fulfill(json={'ok':True,'session':source})
                raise AssertionError('Unexpected mutation ' + path)
            return await route.fulfill(json={})

        await context.route('**/*', route_handler)
        page = await context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        try:
            for width in [390,320,768,1440]:
                await page.set_viewport_size({'width':width,'height':900 if width>=768 else 844})
                for locale in ['zh','en']:
                    for theme in ['light','dark']:
                        await page.emulate_media(color_scheme=theme)
                        for percent in [0,7,99,100,None]:
                            usage = percent
                            await page.goto(BASE+'/console')
                            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text(source['title'])
                            if locale == 'en' and await page.locator('#localeToggleButton').get_attribute('title') == '切换到英文':
                                await page.locator('#localeToggleButton').click()
                            elif locale == 'zh' and await page.locator('#localeToggleButton').get_attribute('title') != '切换到英文':
                                await page.locator('#localeToggleButton').click()
                            await page.evaluate('document.fonts.ready')
                            await page.wait_for_load_state('networkidle')
                            await expect(page.locator('#sessionRuntimeConfigSummary')).to_have_text(MODEL)
                            if percent is None:
                                await expect(page.locator('#sessionContextUsage')).to_be_hidden()
                            else:
                                await expect(page.locator('#sessionContextUsagePercent')).to_have_text(f'{percent}%')
                                await expect(page.locator('#sessionContextUsage')).to_be_visible()
                            data = await page.evaluate("""() => {
                                const box = n => {const r=n.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,top:r.top,bottom:r.bottom}};
                                const usage=document.querySelector('#sessionContextUsage');
                                const percent=document.querySelector('#sessionContextUsagePercent');
                                const summary=document.querySelector('#sessionRuntimeConfigSummary');
                                const button=document.querySelector('#sessionRuntimeConfigButton');
                                const range=document.createRange();range.selectNodeContents(percent);
                                return {usage:box(usage),percent:box(percent),text:box(range),summary:box(summary),
                                    icon:box(usage.querySelector('svg')),arrow:box(button.lastElementChild),button:box(button),
                                    summaryText:summary.textContent,summaryOverflow:getComputedStyle(summary).overflow,
                                    percentFont:getComputedStyle(percent).font, overflow:document.documentElement.scrollWidth>innerWidth};
                            }""")
                            label = f'{width}-{locale}-{theme}-{percent}'
                            reasons=[]
                            if percent is not None:
                                if data['text']['left'] < data['icon']['right']+2: reasons.append('percentage overlaps ring')
                                if data['text']['right'] > data['summary']['left']-2: reasons.append('percentage overlaps model')
                                if data['icon']['left'] < data['button']['left']: reasons.append('ring clipped')
                            if data['summary']['right'] > data['arrow']['left']: reasons.append('model overlaps arrow')
                            if data['summary']['width'] < 10: reasons.append('model has no readable space')
                            if data['arrow']['right'] > data['button']['right']: reasons.append('arrow clipped')
                            if data['overflow']: reasons.append('page overflow')
                            checks.append({'case':label,**data,'failures':reasons})
                            if reasons: failures.append({'case':label,'reasons':reasons})
                            if percent == 100 and locale=='zh' and theme=='light':
                                await page.screenshot(path=str(evidence/(label+'.png')))
            # 真正驱动输入栏与弹层；发送只到模拟 API。
            # fixture 模型无推理/快速档位，运行配置直接打开分组模型菜单，且只列当前配置。
            await page.locator('#sessionRuntimeConfigButton').click()
            model_menu = page.locator('.console-model-picker:not([hidden])')
            await expect(model_menu).to_be_visible()
            assert await model_menu.locator('.console-model-picker-heading').all_text_contents() == ['Codex']
            await page.keyboard.press('Escape')
            await expect(model_menu).to_have_count(0)
            await expect(page.locator('#sessionRuntimeConfigButton')).to_be_focused()
            await page.locator('#sessionContextMenuButton').click()
            await expect(page.locator('#sessionContextMenu')).to_be_visible()
            await page.keyboard.press('Escape')
            await page.locator('#sessionPermissionButton').click()
            await expect(page.locator('#sessionPermissionPopover')).to_be_visible()
            await page.keyboard.press('Escape')
            await page.locator('#sessionPromptInput').fill('仅发送到隔离 fixture')
            await expect(page.locator('#sessionSubmitButton')).to_be_enabled()
            await page.locator('#sessionSubmitButton').click()
            await expect(page.locator('#sessionPromptInput')).to_have_value('')
            assert len(calls)==1, calls
            assert not errors, errors
        finally:
            await context.unroute_all(behavior='wait')
            await browser.close()
            (evidence/'report.json').write_text(json.dumps({'checks':checks,'failures':failures,'errors':errors,'calls':calls},ensure_ascii=False,indent=2))
            print(json.dumps({'evidence':str(evidence),'cases':len(checks),'failures':failures,'errors':errors},ensure_ascii=False))
        if not record_only:
            assert not failures, failures


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--record-only', action='store_true')
    asyncio.run(main(parser.parse_args().record_only))
