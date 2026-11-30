"""驱动完整 Console 新增 Codex；所有业务请求隔离，不读写真实 Provider。"""
import asyncio
import json
import mimetypes
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect

ASSETS = Path(__file__).resolve().parents[1] / 'src/console-assets'
OFFICIAL = {'id': 'official-test', 'type': 'codex', 'providerName': 'openai',
    'displayName': 'Codex 官方', 'enabled': False, 'baseUrl': '', 'models': [],
    'defaultModel': '', 'hasApiKey': False, 'order': 0}


async def main():
    evidence = Path(tempfile.mkdtemp(prefix='console-codex-provider-add-'))
    checks, errors = [], []
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        for scenario, width in [('existing', 1440), ('existing', 320), ('missing', 1440), ('race', 1440)]:
            context = await browser.new_context(viewport={'width': width, 'height': 800}, reduced_motion='reduce')
            await context.add_init_script("localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');sessionStorage.setItem('rcodexConsoleView','providers');")
            await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))
            providers = [dict(OFFICIAL)] if scenario == 'existing' else []
            posts, reads = [], []

            async def route_handler(route):
                url = urlsplit(route.request.url)
                assert url.netloc == 'console-codex-add.test'
                path = url.path
                if path == '/console' or path.startswith('/console/'):
                    name = 'index.html' if path == '/console' else path[len('/console/'):]
                    return await route.fulfill(path=str(ASSETS / name),
                        content_type=mimetypes.guess_type(name)[0] or 'application/octet-stream')
                if path == '/providers' and route.request.method == 'POST':
                    posts.append(route.request.post_data_json)
                    assert posts[-1] == {'type': 'codex'}
                    providers.append(dict(OFFICIAL))
                    if scenario == 'race':
                        return await route.fulfill(status=400, json={'error': 'provider_name_conflict'})
                    assert scenario == 'missing'
                    return await route.fulfill(json={'config': providers[0]})
                assert route.request.method in ['GET', 'HEAD'], (path, route.request.method)
                if path == '/providers':
                    reads.append(path)
                    return await route.fulfill(json={'providers': providers})
                if path.endswith('/codex-account'):
                    return await route.fulfill(json={'loggedIn': False})
                if path == '/console-api/summary':
                    return await route.fulfill(json={'gateway': {'version': '1.5.34'}, 'workspaces': [],
                        'models': {'providers': []}, 'usage': {}, 'diagnostics': [], 'approvals': []})
                if path == '/sessions':
                    return await route.fulfill(json={'items': [], 'hasMore': False, 'summary': {'totalCount': 0}})
                return await route.fulfill(json={})

            await context.route('**/*', route_handler)
            page = await context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            await page.goto('http://console-codex-add.test/console')
            await page.locator('[data-view="providers"]').click()
            await expect(page.locator('#addProviderButton')).to_be_enabled()
            before_reads = len(reads)
            await page.locator('#addProviderButton').click()
            await page.locator('#providerAddDialog [data-provider-type="codex"]').click()
            await expect(page.locator('#providerAddDialog')).to_be_hidden()
            await expect(page.locator('#providerConfigGrid')).to_contain_text('Codex 官方')
            assert await page.locator('#providerAddDialogStatus').inner_text() == ''
            assert len(posts) == (0 if scenario == 'existing' else 1)
            assert len(providers) == 1 and not providers[0]['enabled']
            assert len(reads) - before_reads == (2 if scenario == 'race' else 1)
            await page.screenshot(path=str(evidence / f'{scenario}-{width}.png'))
            checks.append({'scenario': scenario, 'width': width, 'postCount': len(posts),
                'listReads': len(reads) - before_reads, 'providerCount': len(providers), 'enabled': providers[0]['enabled']})
            await context.close()
        await browser.close()
    assert not errors, errors
    report = {'checks': checks, 'errors': errors, 'evidence': str(evidence)}
    (evidence / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    asyncio.run(main())
