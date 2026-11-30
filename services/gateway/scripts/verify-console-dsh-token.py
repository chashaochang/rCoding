"""用生产静态产物验证 DSH Token 表单；API 全部拦截，不改在用 Provider。"""
import asyncio
import json
import mimetypes
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[3]
ASSETS = ROOT / 'services/gateway/dist/console-assets'
EVIDENCE = ROOT / 'dist/review/dsh-token-20261016'
STAMP = '2026-10-16T12:00:00.000Z'


async def main():
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    checks = []
    async with async_playwright() as p:
        executable = os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE')
        browser = await p.chromium.launch(headless=True, args=['--no-sandbox'],
                                         **({'executable_path': executable} if executable else {}))
        for width, theme in [(1440, 'light'), (390, 'dark')]:
            provider = dict(id='dsh', type='deepseek-harness', displayName='DSH', enabled=True,
                            baseUrl='http://localhost:3080', hasApiKey=False, hasAuthToken=True,
                            requiresApiKey=False, models=['model'], defaultModel='model',
                            modelsSource='manual', order=0, updatedAt=STAMP, command='dsh')
            context = await browser.new_context(viewport=dict(width=width, height=900), reduced_motion='reduce')
            await context.add_init_script("localStorage.setItem('rcodexConsoleTheme'," + json.dumps(theme) + ");" + """
                localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');
                sessionStorage.setItem('rcodexConsoleView','providers');""")
            await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda _: None))
            requests, errors, failures = [], [], []

            async def route_handler(route):
                req = route.request
                path = urlsplit(req.url).path
                if path == '/console' or path.startswith('/console/'):
                    target = ASSETS / ('index.html' if path == '/console' else path[len('/console/'):])
                    if target.is_file():
                        return await route.fulfill(path=str(target), content_type=mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
                    failures.append(path)
                    return await route.fulfill(status=404, json={})
                if path == '/providers':
                    return await route.fulfill(json=dict(providers=[provider]))
                if path == '/providers/dsh/test':
                    draft = req.post_data_json
                    requests.append(dict(path=path, body=draft))
                    assert draft.get('baseUrl') == 'http://localhost:3080'
                    if draft.get('authToken') == 'bad-test-token':
                        return await route.fulfill(json=dict(ok=False, message='DSH Token 无效或已失效，请填写当前 DSH 启动链接中的 Token。'))
                    assert draft.get('authToken') == 'pasted-test-token'
                    return await route.fulfill(json=dict(ok=True, models=['model']))
                if path == '/providers/dsh' and req.method == 'PUT':
                    draft = req.post_data_json
                    requests.append(dict(path=path, body=draft))
                    assert not draft.get('apiKey')
                    if draft.get('clearAuthToken'):
                        provider['hasAuthToken'] = False
                    elif draft.get('authToken'):
                        provider['hasAuthToken'] = True
                    return await route.fulfill(json=dict(config=provider))
                if path == '/console-api/summary':
                    return await route.fulfill(json=dict(gateway=dict(version='1.5.22', timestamp=STAMP),
                        workspaces=[], models=dict(providers=[]), usage={}, diagnostics=[], approvals=[]))
                if path == '/sessions':
                    return await route.fulfill(json=dict(items=[], hasMore=False, summary=dict(totalCount=0)))
                if path == '/protocol':
                    return await route.fulfill(json=dict(capabilities={}))
                assert req.method in ['GET', 'HEAD'], path
                return await route.fulfill(json={})

            await context.route('**/*', route_handler)
            page = await context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            await page.goto('http://dsh-token.test/console')
            await expect(page.locator('html')).to_have_attribute('data-theme-mode', theme)
            await page.locator('[data-role="providerSelect"]').click()
            token = page.locator('[name="authToken"]')
            await expect(token).to_be_visible()
            await expect(token).to_have_attribute('type', 'password')
            await expect(token).to_have_value('')
            await expect(page.locator('[name="apiKey"]')).to_have_count(0)
            await page.locator('[name="baseUrl"]').fill('http://localhost:3080/?token=pasted-test-token')
            await token.focus()
            await expect(token).to_have_value('pasted-test-token')
            await expect(page.locator('[name="baseUrl"]')).to_have_value('http://localhost:3080')
            await page.locator('[data-role="testConfig"]').click()
            await page.get_by_role('button', name='替换模型', exact=True).click()
            await expect(page.locator('[data-role="configMessage"]')).to_contain_text('连接可用')
            await page.locator('[data-role="refreshModels"]').click()
            await page.get_by_role('button', name='替换模型', exact=True).click()
            await expect(page.locator('[data-role="configMessage"]')).to_contain_text('保存后生效')
            assert len(requests) == 2 and all(req['path'].endswith('/test') for req in requests)
            await page.get_by_role('button', name='保存 DSH', exact=True).click()
            await expect(token).to_have_value('')
            assert requests[-1]['body']['authToken'] == 'pasted-test-token'
            await expect(page.locator('[data-role="configMessage"]')).to_contain_text('配置已保存')
            assert await token.get_attribute('placeholder') == 'Token 已保存，留空保持不变'
            await page.screenshot(path=str(EVIDENCE / f'provider-{width}.png'), full_page=True)
            await token.fill('bad-test-token')
            await page.locator('[data-role="testConfig"]').click()
            await expect(page.locator('[data-role="configMessage"]')).to_contain_text('Token 无效或已失效')
            assert 'bad-test-token' not in await page.locator('[data-role="configMessage"]').inner_text()
            await token.fill('')
            await page.locator('[name="clearAuthToken"]').check()
            await page.get_by_role('button', name='保存 DSH', exact=True).click()
            await expect(token).to_have_attribute('placeholder', '填写 DSH 启动链接中的 token')
            assert requests[-1]['body']['clearAuthToken'] is True
            assert not requests[-1]['body'].get('authToken')
            overflow = await page.evaluate('document.documentElement.scrollWidth > innerWidth')
            assert not overflow and not errors and not failures, (overflow, errors, failures)
            checks.append(dict(width=width, theme=theme, requests=len(requests), errors=errors, resourceFailures=failures, horizontalOverflow=overflow))
            await context.close()
        await browser.close()
    (EVIDENCE / 'browser.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2))
    print(json.dumps(checks, ensure_ascii=False))


asyncio.run(main())
