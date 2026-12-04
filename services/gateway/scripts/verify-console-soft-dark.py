"""完整 Console 的App 同色深色验收；隔离所有业务请求，不写入真实配置。"""
import asyncio
import importlib.util
import json
import mimetypes
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.async_api import async_playwright, expect

ASSETS = Path(__file__).resolve().parents[1] / 'src/console-assets'
spec = importlib.util.spec_from_file_location('trend_fixture', Path(__file__).with_name('verify-console-token-trend.py'))
trend_fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trend_fixture)


async def main():
    evidence = Path(tempfile.mkdtemp(prefix='console-soft-dark-'))
    checks, errors = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        for width, theme, mode, system in [(1440, 'professional', 'dark', 'light'),
                (390, 'professional', 'dark', 'light'), (320, 'rcoding', 'system', 'dark'),
                (1440, 'professional', 'system', 'light'), (320, 'rcoding', 'light', 'dark')]:
            context = await browser.new_context(viewport={'width': width, 'height': 950},
                has_touch=width < 500, color_scheme=system, reduced_motion='reduce')
            await context.add_init_script("localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');sessionStorage.setItem('rcodexConsoleView','sessions');")
            await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))

            async def route_handler(route):
                url = urlsplit(route.request.url)
                assert url.netloc == 'console-dark.test'
                assert route.request.method in ['GET', 'HEAD']
                path = url.path
                if path == '/console' or path.startswith('/console/'):
                    name = 'index.html' if path == '/console' else path[len('/console/'):]
                    return await route.fulfill(path=str(ASSETS / name),
                        content_type=mimetypes.guess_type(name)[0] or 'application/octet-stream')
                if path == '/console-api/summary':
                    return await route.fulfill(json={'gateway': {'version': '1.5.34'}, 'workspaces': [],
                        'models': {'providers': []}, 'usage': {}, 'diagnostics': [], 'approvals': []})
                if path == '/console-api/usage-analytics':
                    return await route.fulfill(json=trend_fixture.analytics(parse_qs(url.query).get('period', ['today'])[0]))
                if path == '/sessions':
                    return await route.fulfill(json={'items': [], 'hasMore': False, 'summary': {'totalCount': 0}})
                return await route.fulfill(json={})

            await context.route('**/*', route_handler)
            page = await context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            await page.goto('http://console-dark.test/console')
            await expect(page.locator('.topbar')).to_be_visible()
            await page.evaluate('''([theme,mode,system])=>{const d=document.documentElement.dataset;
                d.theme=theme;d.themeMode=mode;d.resolvedTheme=mode==='system'?system:mode;}''', [theme, mode, system])
            tokens = await page.evaluate('''()=>{const s=getComputedStyle(document.documentElement);
                return Object.fromEntries(['--bg','--text','--text-secondary','--text-muted','--card','--primary']
                    .map(k=>[k,s.getPropertyValue(k).trim()]));}''')
            dark = mode == 'dark' or mode == 'system' and system == 'dark'
            assert tokens['--bg'] == ('#0b1020' if dark else '#f7f7f5' if theme == 'rcoding' else '#f5f7fa'), tokens
            if dark:
                assert tokens['--text'] == '#e5edf7' and tokens['--text-muted'] == '#94a3b8'
            await page.screenshot(path=str(evidence / f'sessions-{width}-{theme}-{mode}.png'))
            await page.locator('[data-view="providers"]').click()
            await page.locator('#providerUsageTab').click()
            await page.locator('[data-period="7d"]').click()
            chart = page.locator('#tokenTrend')
            await expect(chart.locator('.trend-bar')).to_have_count(7)
            await chart.scroll_into_view_if_needed()
            if dark:
                assert await chart.locator('.trend-bar-fill').nth(1).evaluate('(n)=>getComputedStyle(n).backgroundColor') == 'rgb(92, 147, 221)'
            await chart.locator('.trend-bar').nth(3).focus()
            await expect(chart.locator('.trend-point-detail')).to_contain_text('14,000')
            assert not await page.evaluate('document.documentElement.scrollWidth>innerWidth')
            await page.screenshot(path=str(evidence / f'providers-{width}-{theme}-{mode}.png'))
            notice = page.locator('#sessionNotice.risk')
            assert not await notice.is_visible(), await page.locator('#sessionNoticeMessage').text_content()
            await page.locator('#addProviderButton').click()
            await expect(page.locator('#providerAddDialog')).to_be_visible()
            if dark:
                assert await page.locator('.topbar').evaluate('(n)=>getComputedStyle(n).backgroundColor') == 'rgb(11, 16, 32)'
                assert await page.locator('.provider-settings-workspace').evaluate('(n)=>getComputedStyle(n).backgroundColor') == 'rgb(17, 24, 39)'
            await page.screenshot(path=str(evidence / f'dialog-{width}-{theme}-{mode}.png'))
            await page.locator('#providerAddDialogCancel').click()
            await expect(page.locator('#providerAddDialog')).to_be_hidden()
            checks.append({'width': width, 'theme': theme, 'mode': mode, 'system': system, 'tokens': tokens})
            await context.close()
        await browser.close()
    assert not errors, errors
    report = {'checks': checks, 'errors': errors, 'evidence': str(evidence)}
    (evidence / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    asyncio.run(main())
