"""隔离网络验证 Provider 动态下拉样式、键盘、草稿与菜单释放。"""
import asyncio, json, mimetypes, argparse
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright, expect
A = Path(__file__).resolve().parents[1] / 'src/console-assets'

async def scenario(width, mode, output):
    output.mkdir(parents=True, exist_ok=True)
    errors = []
    writes = []
    hold = asyncio.Event()
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        c = await b.new_context(viewport={'width': width, 'height': 1000}, has_touch=width < 400)
        await c.add_init_script("localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');sessionStorage.setItem('rcodexConsoleView','providers');")
        await c.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))
        providers = [dict(id=id, displayName=name, providerName=id, type=kind, enabled=True, baseUrl='https://api.example/v1', hasApiKey=True, models=['model-a', 'model-b'], defaultModel='model-a', modelApi='auto', modelProvider='openai') for (id, name, kind) in [('pi', 'PI 测试', 'pi-agent'), ('claude', 'Claude 测试', 'claude-code')]]

        async def route(r):
            assert urlsplit(r.request.url).netloc == 'console-admin.test'
            path = urlsplit(r.request.url).path
            if path == '/console' or path.startswith('/console/'):
                f = A / ('index.html' if path == '/console' else path.removeprefix('/console/'))
                return await r.fulfill(path=str(f), content_type=mimetypes.guess_type(str(f))[0] or 'application/octet-stream')
            payload = {}
            if r.request.method == 'PUT' and path == '/providers/pi':
                writes.append(r.request.post_data_json)
                await hold.wait()
                providers[0].update(writes[-1])
                return await r.fulfill(json={'config': providers[0]})
            if r.request.method == 'POST' and path == '/providers/pi-agent/model-metadata':
                return await r.fulfill(json={'recommendation': {'preset': {'reasoning': True, 'input': ['text', 'image']}, 'metadataMethod': 'provider', 'price': {'status': 'unknown'}}})
            assert r.request.method == 'GET', (path, r.request.method)
            if path == '/providers':
                payload = {'providers': providers}
            if path == '/console-api/summary':
                payload = {'gateway': {'version': '1.5.35'}, 'workspaces': [], 'models': {'providers': []}, 'usage': {}, 'diagnostics': [], 'approvals': {'pending': [], 'rules': []}}
            if path == '/sessions':
                payload = {'items': [], 'hasMore': False, 'summary': {'totalCount': 0}}
            await r.fulfill(json=payload)
        await c.route('**/*', route)
        page = await c.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_default_timeout(7000)
        await page.goto('http://console-admin.test/console')
        await page.locator('#providerConfigGrid [name=modelApi]').wait_for(state='attached')
        await page.evaluate('(mode)=>Object.assign(document.documentElement.dataset,{theme:"professional",themeMode:mode,resolvedTheme:mode})', mode)
        grid = page.locator('#providerConfigGrid')

        def trigger(name):
            return grid.locator(f'[name="{name}"] + .themed-select-trigger')

        async def choose(name, label):
            await trigger(name).click()
            await page.locator('.provider-select-menu:visible').get_by_role('option', name=label, exact=True).click()

        async def check_all():
            await expect(grid.locator('select:not(.native-select-enhanced)')).to_have_count(0)
            assert await grid.locator('select').count() == await grid.locator('.themed-select-trigger').count()
            assert await page.locator('.provider-select-menu').count() == await grid.locator('select').count()
        await check_all()
        control = trigger('modelApi')
        box = await control.bounding_box()
        assert abs(box['height'] - (44 if width < 400 else 40)) < 0.1, box
        await control.click()
        menu = page.locator('.provider-select-menu:visible')
        style = await menu.evaluate('(x)=>({radius:getComputedStyle(x).borderRadius,border:getComputedStyle(x).borderWidth,shadow:getComputedStyle(x).boxShadow})')
        assert style['radius'] == '6px' and style['border'] == '0px' and (style['shadow'] != 'none'), style
        rect = await menu.bounding_box()
        assert rect['x'] >= 0 and rect['x'] + rect['width'] <= width, rect
        await page.screenshot(path=str(output / f'{width}-{mode}-protocol.png'), full_page=True)
        await page.keyboard.press('Escape')
        await expect(control).to_be_focused()
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await expect(grid.locator('[name=modelApi]')).to_have_value('openai-completions')
        await expect(control).to_contain_text('openai-completions')
        await page.locator('[data-provider-tab=models]').click()
        await grid.locator('[data-role=piModelAutofill]').click()
        await expect(trigger('piModelReasoning')).to_contain_text('支持')
        await expect(trigger('piModelImage')).to_contain_text('支持')
        await grid.locator('[data-role=piModelAutofillUndo]').click()
        await expect(trigger('piModelReasoning')).to_contain_text('自动')
        await choose('piModelReasoning', '支持')
        for i in range(20):
            await grid.locator('[data-role=modelEdit]').nth((i + 1) % 2).click()
            await check_all()
        await expect(trigger('piModelReasoning')).to_contain_text('支持')
        await page.locator('[data-provider-tab=advanced]').click()
        await choose('thinkingLevel', 'high')
        await choose('trustMode', '始终信任')
        for _ in range(5):
            await page.locator('#providerStrip [data-provider-id=claude] [data-role=providerSelect]').click()
            await page.locator('[data-provider-tab=advanced]').click()
            await check_all()
            await choose('permissionMode', '接受编辑')
            await page.locator('#providerStrip [data-provider-id=pi] [data-role=providerSelect]').click()
            await check_all()
            await expect(trigger('modelApi')).to_contain_text('openai-completions')
        await page.locator('[data-provider-tab=advanced]').click()
        await expect(trigger('thinkingLevel')).to_contain_text('high')
        await grid.get_by_role('button', name='保存配置', exact=True).click()
        await expect(trigger('thinkingLevel')).to_be_disabled()
        hold.set()
        await expect(trigger('thinkingLevel')).to_be_enabled()
        await check_all()
        assert writes[-1]['modelApi'] == 'openai-completions' and writes[-1]['thinkingLevel'] == 'high', writes
        await expect(trigger('thinkingLevel')).to_contain_text('high')
        assert not errors, errors
        result = {'width': width, 'mode': mode, 'modelSwitches': 20, 'providerSwitches': 10, 'menuCount': await page.locator('.provider-select-menu').count(), 'save': True, 'keyboard': True, 'style': style, 'errors': errors}
        await b.close()
        return result

async def main(output):
    results = []
    for (width, mode) in [(1440, 'light'), (1440, 'dark'), (390, 'light'), (320, 'dark')]:
        results.append(await scenario(width, mode, output))
    (output / 'report.json').write_text(json.dumps(results, ensure_ascii=False, indent=2))
    print(json.dumps({'scenarios': len(results), 'errors': []}, ensure_ascii=False))
if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    asyncio.run(main(parser.parse_args().output))
