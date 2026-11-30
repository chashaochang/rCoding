"""真实Console配合隔离数据，对比主线旧样式，确认顶栏上下各增加4px。"""
import asyncio
import json
import mimetypes
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect

ASSETS = Path(__file__).resolve().parents[1] / 'src/console-assets'


async def main():
    evidence = Path(tempfile.mkdtemp(prefix='console-topbar-spacing-'))
    checks, errors = [], []
    before_css = {name: subprocess.check_output(['git', 'show',
        f'045755c1:services/gateway/src/console-assets/{name}'], cwd=ASSETS, text=True)
        for name in ['console-density.css', 'console-visual-consistency.css']}
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        for width, touch in [(1440, False), (390, True), (320, True)]:
            context = await browser.new_context(viewport={'width': width, 'height': 800}, has_touch=touch, reduced_motion='reduce')
            await context.add_init_script("localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');sessionStorage.setItem('rcodexConsoleView','sessions');")
            await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))
            mode = {'before': True}

            async def route_handler(route):
                url = urlsplit(route.request.url)
                assert url.netloc == 'console-spacing.test'
                path = url.path
                if path == '/console' or path.startswith('/console/'):
                    name = 'index.html' if path == '/console' else path[len('/console/'):]
                    mime = mimetypes.guess_type(name)[0] or 'application/octet-stream'
                    if mode['before'] and name in before_css:
                        return await route.fulfill(body=before_css[name], content_type=mime)
                    return await route.fulfill(path=str(ASSETS / name), content_type=mime)
                assert route.request.method in ['GET', 'HEAD']
                if path == '/console-api/summary':
                    return await route.fulfill(json={'gateway': {'version': '1.5.34'}, 'workspaces': [],
                        'models': {'providers': []}, 'usage': {}, 'diagnostics': [], 'approvals': []})
                if path == '/sessions':
                    return await route.fulfill(json={'items': [], 'hasMore': False, 'summary': {'totalCount': 0}})
                return await route.fulfill(json={})

            await context.route('**/*', route_handler)
            page = await context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            async def measure():
                await expect(page.locator('.topbar')).to_be_visible()
                return await page.locator('.topbar').evaluate('''bar => {
                    const css=getComputedStyle(bar), button=bar.querySelector('.tab-button');
                    return {height:bar.getBoundingClientRect().height, top:parseFloat(css.paddingTop), bottom:parseFloat(css.paddingBottom),
                        buttonHeight:button.getBoundingClientRect().height, font:getComputedStyle(button).fontSize,
                        overflow:document.documentElement.scrollWidth>innerWidth};
                }''')
            await page.goto('http://console-spacing.test/console')
            before = await measure()
            mode['before'] = False
            await page.reload()
            after = await measure()
            assert after['top'] - before['top'] == 4 and after['bottom'] - before['bottom'] == 4, (before, after)
            assert after['height'] - before['height'] == 8, (before, after)
            assert after['buttonHeight'] == before['buttonHeight'] and after['font'] == before['font']
            assert not after['overflow']
            await page.locator('[data-view="providers"]').click()
            await expect(page.locator('#view-providers')).to_be_visible()
            await page.screenshot(path=str(evidence / f'topbar-{width}.png'))
            checks.append({'width': width, 'touch': touch, 'before': before, 'after': after})
            await context.close()
        await browser.close()
    assert not errors, errors
    report = {'checks': checks, 'errors': errors, 'evidence': str(evidence)}
    (evidence / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    asyncio.run(main())
