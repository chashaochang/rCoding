"""真实 Console 页面配合隔离 HTTP/WS 数据验证 Token 图表，不访问生产数据。"""
import asyncio
import json
import mimetypes
import os
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit, parse_qs

from playwright.async_api import async_playwright, expect

ASSETS = Path(__file__).resolve().parents[1] / 'src/console-assets'
STAMP = '2026-10-30T08:00:00Z'


def analytics(period):
    count = 7 if period == '7d' else 30 if period == '30d' else 24
    values = [0, 1200, 3200, 14000, 8200, 4600, 10800]
    trend = [{'key': f'2026-10-{i + 1:02d}T00:00:00Z', 'label': f'10/{i + 1:02d}',
              'rawTokens': values[i % len(values)], 'effectiveTokens': 1} for i in range(count)]
    return {'generatedAt': STAMP, 'trend': trend, 'dailyActivity': [], 'providerBreakdown': [],
            'tokenBreakdown': {'rawTotalTokens': sum(p['rawTokens'] for p in trend), 'cacheHitRate': 25}}


async def main():
    evidence = Path(tempfile.mkdtemp(prefix='console-token-trend-'))
    errors, checks, requests = [], [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, executable_path=os.environ.get(
            'PLAYWRIGHT_CHROMIUM_EXECUTABLE', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        context = await browser.new_context(viewport={'width': 1440, 'height': 1000}, reduced_motion='reduce')
        await context.add_init_script("""localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');
            sessionStorage.setItem('rcodexConsoleView','providers');""")
        await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))

        async def route_handler(route):
            url = urlsplit(route.request.url)
            assert url.netloc == 'console-chart.test', route.request.url
            path = url.path
            if path == '/console' or path.startswith('/console/'):
                target = ASSETS / ('index.html' if path == '/console' else path[len('/console/'):])
                assert target.is_file(), path
                return await route.fulfill(path=str(target), content_type=mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
            assert route.request.method in ['GET', 'HEAD'], path
            requests.append(path)
            if path == '/console-api/summary':
                return await route.fulfill(json={'gateway': {'version': '1.5.34', 'timestamp': STAMP},
                    'workspaces': [], 'models': {'providers': []}, 'usage': {}, 'diagnostics': [], 'approvals': []})
            if path == '/console-api/usage-analytics':
                return await route.fulfill(json=analytics(parse_qs(url.query).get('period', ['today'])[0]))
            if path == '/sessions':
                return await route.fulfill(json={'items': [], 'hasMore': False, 'summary': {'totalCount': 0}})
            return await route.fulfill(json={})

        await context.route('**/*', route_handler)
        page = await context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        try:
            await page.goto('http://console-chart.test/console')
            await page.locator('[data-view="providers"]').click()
            await page.locator('#providerUsageTab').click()
            chart = page.locator('#tokenTrend')
            await expect(chart.locator('.trend-bar')).to_have_count(24)
            await page.locator('[data-period="7d"]').click()
            await expect(chart.locator('.trend-bar')).to_have_count(7)
            await chart.scroll_into_view_if_needed()
            await expect(chart.locator('.trend-point-detail')).to_contain_text('14,000')
            for width, theme, mode in [(1440, 'professional', 'light'), (390, 'professional', 'dark'), (320, 'rcoding', 'light')]:
                await page.set_viewport_size({'width': width, 'height': 950})
                await page.evaluate('([theme,mode]) => {document.documentElement.dataset.theme=theme;document.documentElement.dataset.themeMode=mode}', [theme, mode])
                await page.wait_for_timeout(150)
                await chart.scroll_into_view_if_needed()
                geometry = await chart.evaluate('''root => {
                    const fills=[...root.querySelectorAll('.trend-bar-fill')];
                    const labels=[...root.querySelectorAll('.trend-value:not([hidden])')].map(x=>x.getBoundingClientRect());
                    return {zero:fills[0].getBoundingClientRect().height, widths:fills.map(x=>x.getBoundingClientRect().width),
                        colors:[...new Set(fills.map(x=>getComputedStyle(x).backgroundColor))],
                        collision:labels.some((a,i)=>labels.slice(i+1).some(b=>a.left<b.right && b.left<a.right && a.top<b.bottom && b.top<a.bottom)),
                        overflow:document.documentElement.scrollWidth>innerWidth,
                        viewport:root.querySelector('.trend-viewport').clientWidth};
                }''')
                assert geometry['zero'] == 0, geometry
                assert max(geometry['widths']) <= 40, geometry
                if width == 1440:
                    assert min(geometry['widths']) == 40, geometry
                await expect(chart.locator('.trend-value').nth(3)).to_have_text('0.014M')
                assert len(geometry['colors']) == 1, geometry
                assert not geometry['collision'] and not geometry['overflow'], geometry
                await chart.locator('.trend-bar').nth(1).focus()
                await expect(chart.locator('.trend-point-detail')).to_contain_text('1,200')
                await chart.locator('.trend-bar').nth(2).hover()
                await expect(chart.locator('.trend-point-detail')).to_contain_text('3,200')
                await chart.locator('summary').click()
                await expect(chart.locator('tbody tr')).to_have_count(7)
                await expect(chart.locator('tbody tr').nth(3)).to_contain_text('14,000')
                await chart.locator('summary').click()
                await page.screenshot(path=str(evidence / f'provider-{width}-{theme}-{mode}.png'))
                checks.append({'screenWidth': width, 'theme': theme, 'mode': mode, **geometry})
            await page.locator('[data-period="30d"]').click()
            await expect(chart.locator('.trend-bar')).to_have_count(30)
            await chart.locator('.trend-bar').last.focus()
            await expect(chart.locator('.trend-point-detail')).to_contain_text('1,200')
            checks.append({'case': '30-points-keyboard-last-accessible'})
            await page.locator('#localeToggleButton').click()
            await expect(chart.locator('summary')).to_have_text('Details')
            await chart.locator('.trend-bar').last.focus()
            await expect(chart.locator('.trend-point-detail')).to_contain_text('1,200')
            await page.screenshot(path=str(evidence / 'provider-320-30-days-english.png'))
            checks.append({'case': 'english-labels-and-30-day-scroll'})
            # 只替换图表输入做极端值/文本安全验证，不替代上述真实页面请求链路。
            result = await page.evaluate('''async () => {
                const {createUsageTrendRenderer}=await import('/console/console-usage-trend.js?v=provider-token-chart-20261030');
                const el=(tag, cls, text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n};
                const render=createUsageTrendRenderer({el,clearNode:n=>n.replaceChildren(),emptyState:s=>el('p','',s),t:s=>s,
                    formatFullNumber:n=>n.toLocaleString('en-US'),formatHourLabel:h=>String(h)});
                const root=document.querySelector('#tokenTrend');const start=performance.now();
                for(let i=0;i<100;i++)render(root,Array.from({length:30},(_,j)=>({label:String(j),rawTokens:j*1000})));
                const elapsed=performance.now()-start;
                render(root,[{label:'<img src=x onerror=alert(1)>',rawTokens:0},{label:'zero',rawTokens:0}]);
                const zero=[...root.querySelectorAll('.trend-bar-fill')].every(x=>x.style.height==='0px');
                const safe=!root.querySelector('img');
                render(root,[]);return {elapsed,zero,safe,empty:!root.querySelector('.trend-bar')};
            }''')
            assert result['zero'] and result['safe'] and result['empty'], result
            assert not errors, errors
            checks.append(result)
            report = {'checks': checks, 'errors': errors, 'requests': requests, 'evidence': str(evidence)}
            (evidence / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
            print(json.dumps(report, ensure_ascii=False))
        finally:
            await browser.close()


if __name__ == '__main__':
    asyncio.run(main())
