"""五个管理页的真实 DOM 验收；所有 HTTP/WS 均隔离，不读取真实配置。"""
import argparse
import asyncio
import importlib.util
import json
import mimetypes
import subprocess
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlsplit, unquote

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'src/console-assets'
STAMP = '2026-11-04T08:00:00Z'
spec = importlib.util.spec_from_file_location('trend_fixture', Path(__file__).with_name('verify-console-token-trend.py'))
trend_fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trend_fixture)


def provider(id, name, kind='openai-compatible'):
    return {'id': id, 'displayName': name, 'providerName': id, 'type': kind, 'enabled': True,
            'baseUrl': 'https://api.example/v1', 'hasApiKey': kind != 'codex',
            'models': ['gpt-5.2', 'gpt-5.2-codex', 'gpt-5-mini', 'o3', 'o4-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano'],
            'defaultModel': 'gpt-5.2-codex', 'updatedAt': STAMP, 'order': 0}


async def main(output):
    output.mkdir(parents=True, exist_ok=True)
    checks, errors = [], []
    qr_svg = subprocess.check_output(['node', '--input-type=module', '-e',
        'import QRCode from "qrcode"; const value="rcoding://connect?url=http://gateway.example:8787"; '
        'const width=(QRCode.create(value,{errorCorrectionLevel:"M"}).modules.size+8)*6; '
        'process.stdout.write(await QRCode.toString(value, {type:"svg",errorCorrectionLevel:"M",margin:4,width}));'], cwd=ROOT, text=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        for width, theme, mode in [(1440, 'openclaw', 'light'), (1024, 'openclaw', 'light'),
                (390, 'openclaw', 'light'), (320, 'openclaw', 'light'), (1440, 'openclaw', 'dark'),
                (390, 'openclaw', 'dark'), (320, 'rcoding', 'dark')]:
            context = await browser.new_context(viewport={'width': width, 'height': 1000},
                has_touch=width <= 390, reduced_motion='reduce')
            context.set_default_timeout(10000)
            await context.add_init_script("localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');sessionStorage.setItem('rcodexConsoleView','providers');")
            await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))
            providers = [provider('primary', 'OpenAI / 主服务'), provider('official', 'Codex 官方', 'codex'),
                         provider('backup', '团队备用服务 / 开发与持续集成环境')]
            requests, writes, extension_requests, provider_creates = [], [], [], []
            source_catalog = [
                {'sourceId': 'deepseek-harness:team', 'displayName': 'DeepSeek Harness / 团队环境',
                 'runtimeType': 'deepseek-harness', 'enabled': True, 'availability': 'available',
                 'categories': [{'id': 'skills', 'label': '技能', 'mode': 'read', 'requiresWorkspace': True},
                                {'id': 'mcp', 'label': 'MCP', 'mode': 'read', 'requiresWorkspace': False}]},
                {'sourceId': 'claude-code:personal', 'displayName': 'Claude Code / 个人环境',
                 'runtimeType': 'claude-code', 'enabled': True, 'availability': 'available',
                 'categories': [{'id': 'skills', 'label': '技能', 'mode': 'read', 'requiresWorkspace': False}]},
            ]
            extension_item_count = 4
            extension_hold = None
            extension_fail_once = False
            tasks = [{'id': f'task-{i}', 'name': ['每日代码巡检', '依赖更新检查', '发布前回归'][i % 3],
                'prompt': '检查工作区最近改动，归纳测试结果和需要处理的问题。',
                'providerDisplayName': 'OpenAI / 主服务', 'model': 'gpt-5.2-codex',
                'executionMode': 'heartbeat' if i % 3 == 2 else 'development',
                'workspaceId': '/workspace/project', 'status': 'paused' if i % 3 == 2 else 'active',
                'trigger': {'type': 'cron', 'expression': '0 9 * * 1-5', 'timezone': 'Asia/Shanghai'},
                'nextRunAt': '2026-11-05T01:00:00Z'} for i in range(23)]
            summary = {'gateway': {'version': '1.5.35', 'timestamp': STAMP},
                'workspaces': [{'id': '/workspace/project', 'label': 'rCoding', 'sessionCount': 3},
                               {'id': '/workspace/tools', 'label': '开发工具', 'sessionCount': 0}],
                'models': {'providers': []}, 'usage': {}, 'diagnostics': [
                    {'id': 'gateway', 'label': 'Gateway', 'status': 'ok', 'message': '服务运行正常'},
                    {'id': 'workspace', 'label': '工作区', 'status': 'ok', 'message': '工作区可访问'}],
                'approvals': {'pending': [], 'rules': []}}

            async def handler(route):
                nonlocal extension_fail_once
                url = urlsplit(route.request.url)
                assert url.netloc == 'console-admin.test', route.request.url
                path, method = url.path, route.request.method
                if path == '/console' or path.startswith('/console/'):
                    target = ASSETS / ('index.html' if path == '/console' else path.removeprefix('/console/'))
                    assert target.is_file(), path
                    return await route.fulfill(path=str(target), content_type=mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
                requests.append((method, path))
                if path.startswith('/extensions/sources'):
                    if extension_hold is not None:
                        await extension_hold.wait()
                    if extension_fail_once:
                        extension_fail_once = False
                        return await route.fulfill(status=503, json={'message': '测试加载失败'})
                query = parse_qs(url.query)
                if method == 'PUT' and path == '/providers/primary':
                    body = route.request.post_data_json
                    if set(body) != {'enabled'}:
                        assert body['type'] == 'openai-compatible' and body['providerName'] == 'primary'
                        assert body['apiKey'] == 'synthetic-test-key'
                        assert body['displayName'] == '保存后的服务名称'
                    providers[0].update({key: value for key, value in body.items() if key != 'apiKey'})
                    writes.append(body)
                    return await route.fulfill(json={'config': providers[0]})
                if method == 'POST' and path == '/providers':
                    body = route.request.post_data_json
                    assert body == {'type': 'openai-compatible'}
                    created = provider('inline-new', '新建 API 服务')
                    providers.append(created)
                    provider_creates.append(body)
                    return await route.fulfill(json={'config': created})
                assert method in ['GET', 'HEAD'], (path, method)
                payload = {}
                if path == '/providers':
                    payload = {'providers': providers}
                elif path == '/console-api/summary':
                    payload = summary
                elif path == '/console-api/usage-analytics':
                    payload = trend_fixture.analytics(query.get('period', ['today'])[0])
                elif path == '/sessions':
                    payload = {'items': [], 'hasMore': False, 'summary': {'totalCount': 0}}
                elif path == '/extensions/sources':
                    payload = {'sources': source_catalog}
                elif path.startswith('/extensions/sources/'):
                    extension_requests.append((unquote(path), query))
                    payload = {'items': [{'id': f'ext-{i}', 'name': name, 'displayName': name,
                        'description': description, 'scope': 'user', 'status': 'available', 'enabled': True}
                        for i, (name, description) in enumerate([
                            ('code-review', '检查代码质量、潜在错误和变更风险。'),
                            ('workspace-search', '搜索当前工作区的文件、符号与相关代码。'),
                            ('release-notes', '根据提交记录整理发布说明。'),
                            ('test-runner', '执行项目检查并归纳测试结果。')])], 'mode': 'read'}
                    if extension_item_count > 4:
                        payload['items'] = [{'id': f'ext-{i}', 'name': f'extension-{i}', 'displayName': f'extension-{i}',
                            'description': '检查项目与工作区', 'scope': 'user', 'status': 'available', 'enabled': True}
                            for i in range(extension_item_count)]
                elif path in ['/schedules', '/schedule-runs']:
                    limit, offset = int(query.get('limit', ['20'])[0]), int(query.get('offset', ['0'])[0])
                    assert 1 <= limit <= 100
                    items = tasks if path == '/schedules' else [{'id': 'run-1', 'scheduleId': 'task-0',
                        'status': 'succeeded', 'plannedAt': STAMP, 'finishedAt': STAMP,
                        'providerDisplayName': 'OpenAI / 主服务', 'model': 'gpt-5.2-codex',
                        'resultSummary': '检查完成，全部测试通过。', 'totalTokens': 12480, 'notificationResults': []}]
                    if query.get('status'): items = [item for item in items if item['status'] == query['status'][0]]
                    payload = {'items': items[offset:offset + limit], 'total': len(items), 'offset': offset, 'limit': limit}
                elif path == '/schedule-options':
                    payload = {'providers': providers, 'channels': [], 'workspaces': summary['workspaces']}
                elif path == '/memory/config':
                    payload = {'available': True, 'config': {'mode': 'automatic', 'revision': 1}}
                elif path == '/memory/options':
                    payload = {'providers': providers, 'projects': []}
                elif path == '/memory/graph':
                    payload = {'items': [], 'counts': {}, 'total': 0}
                elif path in ['/memory/entries', '/memory/jobs']:
                    payload = {'items': [], 'total': 0}
                elif path == '/channel-plugins':
                    payload = {'plugins': [{'id': 'feishu', 'installed': True, 'enabled': True, 'workerStatus': 'ready'}]}
                elif path == '/model-reasoning-policy':
                    payload = {'policy': {'models': []}, 'protocols': [{'id': 'codex'}], 'customModels': []}
                elif path == '/notification-channels':
                    payload = {'channels': [{'id': 'feishu', 'name': '研发通知', 'type': 'feishu', 'enabled': True,
                        'status': 'connected', 'feishu': {'botName': 'rCoding', 'appId': 'cli_test_fixture'}, 'lastConnectedAt': STAMP}]}
                elif path == '/console-api/connection':
                    payload = {'gateway': {'name': 'rCoding', 'version': '1.5.35', 'host': '0.0.0.0', 'port': 8787},
                        'sampledAt': STAMP, 'urls': {'primary': 'http://gateway.example:8787', 'current': 'http://gateway.example:8787',
                        'local': 'http://127.0.0.1:8787', 'lan': ['http://gateway.lan:8787']},
                        'qr': {'gatewayConnectUri': 'rcoding://connect?url=http://gateway.example:8787',
                               'gatewayConnectSvg': qr_svg, 'expiresAt': (datetime.now(timezone.utc) + timedelta(minutes=30)).isoformat()}}
                elif path == '/console-api/relay':
                    payload = {'configured': True, 'enabled': True, 'connectionState': 'connected',
                        'gatewayId': 'team-gateway', 'publicBaseUrl': 'https://gateway.example'}
                elif path == '/console-api/server-health':
                    payload = {'status': 'ok', 'sampledAt': STAMP, 'cpu': {'usagePercent': 12, 'coreCount': 8, 'model': '8-core CPU'},
                        'memory': {'usedPercent': 36, 'usedBytes': 6_000_000_000, 'totalBytes': 16_000_000_000},
                        'disks': [{'label': '/', 'usedPercent': 28}], 'runtime': {'pid': 1024, 'nodeVersion': 'v22', 'platform': 'linux',
                        'arch': 'arm64', 'processUptimeSeconds': 32000}, 'network': {'host': '0.0.0.0', 'port': 8787}, 'risks': []}
                return await route.fulfill(json=payload)

            await context.route('**/*', handler)
            page = await context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            try:
                await page.goto('http://console-admin.test/console')
                await expect(page.locator('#providerConfigGrid')).to_contain_text('OpenAI / 主服务')
                await page.evaluate('([theme,mode])=>Object.assign(document.documentElement.dataset,{theme,themeMode:mode,resolvedTheme:mode})', [theme, mode])
                assert not [r for r in requests if r[1] == '/console-api/usage-analytics'], requests
                baseline = len(requests)
                await page.locator('.provider-strip-item').nth(2).locator('[data-role=providerSelect]').click()
                await expect(page.locator('#providerConfigGrid')).to_contain_text('团队备用服务')
                assert len(requests) == baseline, requests[baseline:]
                await page.locator('#providerSearchInput').fill('主服务')
                await expect(page.locator('.provider-strip-item:visible')).to_have_count(1)
                await page.locator('.provider-strip-item:visible [data-role=providerSelect]').click()
                await page.locator('#providerSearchInput').fill('')
                await expect(page.locator('#providerStrip [role=switch]')).to_have_count(0)
                await expect(page.locator('#providerEditDialog')).to_be_visible()
                await page.locator('[data-provider-tab=models]').click()
                await expect(page.locator('[data-provider-panel=models]')).to_be_visible()
                await page.locator('[data-provider-tab=connection]').click()
                await page.locator('#providerConfigGrid [name=displayName]').fill('未保存的服务名称')
                await page.locator('.provider-strip-item').nth(2).locator('[data-role=providerSelect]').click()
                await page.locator('.provider-strip-item').first.locator('[data-role=providerSelect]').click()
                await expect(page.locator('#providerConfigGrid [name=displayName]')).to_have_value('未保存的服务名称')
                await page.locator('#addProviderButton').click()
                await expect(page.locator('#providerAddDialog')).to_be_visible()
                await expect(page.locator('#providerEditDialog')).to_be_hidden()
                assert await page.locator('#providerAddDialog').get_attribute('role') == 'region'
                assert not await page.locator('#providerAddDialog').get_attribute('aria-modal')
                await page.locator('#providerAddDialogCancel').click()
                await expect(page.locator('#providerConfigGrid [name=displayName]')).to_have_value('未保存的服务名称')
                assert len(writes) == 0
                await page.locator('#providerConfigTab').focus()
                await page.keyboard.press('ArrowRight')
                await expect(page.locator('#providerUsagePanel')).to_be_visible()
                await expect(page.locator('#tokenTrend .trend-bar')).to_have_count(24)
                await page.locator('#providerConfigTab').click()
                await page.locator('#providerConfigGrid .provider-toggle-track').click()
                await expect(page.locator('#providerConfigGrid')).to_contain_text('已停用')
                assert writes == [{'enabled': False}]
                await page.locator('#providerConfigGrid .provider-toggle-track').click()
                await expect(page.locator('#providerConfigGrid')).to_contain_text('已启用')
                if await page.locator('#sessionNoticeClose').is_visible():
                    await page.locator('#sessionNoticeClose').click()

                async def check_fields(root, cap=None):
                    fields = await page.locator(root).evaluate("""root => [...root.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]), select:not(.native-select-enhanced), .themed-select-trigger')]
                        .filter(n => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden')
                        .map(n => { const r=n.getBoundingClientRect(); return {id:n.id || n.name || n.dataset.role || n.className,width:r.width,height:r.height}; })""")
                    assert fields, root
                    for field in fields:
                        assert field['height'] >= (44 if width <= 390 else 40), (root, field)
                        assert field['width'] <= (cap or width), (root, field)
                    checks.append({'case': 'field-proportions', 'root': root, 'width': width, 'mode': mode, 'fields': fields})

                async def capture(view, surface):
                    await page.evaluate('scrollTo(0,0)')
                    geometry = await page.locator(surface).first.evaluate('''n=>{const s=getComputedStyle(n);return {
                        border:s.borderWidth,shadow:s.boxShadow,radius:s.borderRadius,
                        overflow:document.documentElement.scrollWidth>innerWidth}}''')
                    assert geometry['border'] == '0px' and geometry['shadow'] == 'none', geometry
                    assert not geometry['overflow'], (view, width, geometry)
                    await page.screenshot(path=str(output / f'{view}-{width}-{theme}-{mode}.png'), full_page=width <= 390)
                    checks.append({'view': view, 'width': width, 'theme': theme, 'mode': mode, **geometry})

                await check_fields('#view-providers', 680)
                await capture('providers', '.provider-settings-workspace')
                await page.locator('[data-provider-tab=models]').click()
                await capture('provider-models', '.provider-settings-workspace')
                await page.locator('#addProviderButton').click()
                await capture('provider-add', '.provider-settings-workspace')
                await page.locator('#providerAddDialogCancel').click()
                if width == 1440 and mode == 'light':
                    await page.locator('[data-provider-tab=connection]').click()
                    await page.locator('#providerConfigGrid [name=displayName]').fill('保存后的服务名称')
                    await page.locator('#providerConfigGrid [name=apiKey]').fill('synthetic-test-key')
                    await page.locator('#providerConfigGrid button[type=submit]').click()
                    await expect(page.locator('#providerConfigGrid [name=displayName]')).to_have_value('保存后的服务名称')
                    await expect(page.locator('#providerConfigGrid [name=apiKey]')).to_have_value('')
                    await expect(page.locator('#providerEditDialog')).to_be_visible()
                    await expect(page.locator('#providerStrip')).to_contain_text('保存后的服务名称')
                    await page.locator('#providerConfigGrid [name=displayName]').fill('新增前的草稿')
                    await page.locator('#addProviderButton').click()
                    await page.locator('#providerAddDialog [data-provider-type=openai-compatible]').click()
                    await expect(page.locator('#providerAddDialog')).to_be_hidden()
                    await expect(page.locator('#providerConfigGrid [name=displayName]')).to_have_value('新建 API 服务')
                    assert provider_creates == [{'type': 'openai-compatible'}]
                    await page.locator('.provider-strip-item').first.locator('[data-role=providerSelect]').click()
                    await expect(page.locator('#providerConfigGrid [name=displayName]')).to_have_value('新增前的草稿')
                    await page.locator('#providerConfigGrid [data-role=resetConfig]').click()
                    await expect(page.locator('#providerConfigGrid [name=displayName]')).to_have_value('保存后的服务名称')
                    await page.locator('[data-provider-tab=advanced]').click()
                    assert not [r for r in requests if r[1].endswith('/usage')]
                    await page.locator('.provider-usage-details summary').click()
                    await expect(page.locator('[data-role=providerUsagePanel]')).to_be_visible()
                    assert len([r for r in requests if r[1] == '/providers/primary/usage']) == 1
                    checks.append({'case': 'inline-create-save-reset-drafts-lazy-usage'})
                await page.locator('[data-view=extensions]').click()
                await expect(page.locator('#extensionList .extension-row')).to_have_count(4)
                await expect(page.locator('#extensionWorkspaceField')).to_be_visible()
                source_buttons = page.locator('#extensionSourceSwitcher button')
                await expect(source_buttons).to_have_count(2)
                primary = source_buttons.nth(0)
                original_source_node = await primary.element_handle()
                baseline = len(requests)
                await page.locator('#extensionSearchInput').fill('code-review')
                await expect(page.locator('#extensionList .extension-row')).to_have_count(1)
                assert len(requests) == baseline
                assert await original_source_node.evaluate('n=>n===document.querySelector("#extensionSourceSwitcher button")')
                await page.locator('#extensionSearchInput').press('Escape')
                await expect(page.locator('#extensionList .extension-row')).to_have_count(4)
                await primary.focus()
                await page.keyboard.press('ArrowRight')
                await expect(source_buttons.nth(1)).to_be_focused()
                assert len(requests) == baseline
                await page.keyboard.press('Enter')
                await expect(source_buttons.nth(1)).to_have_attribute('aria-pressed', 'true')
                await expect(source_buttons.nth(1)).to_have_attribute('aria-disabled', 'false')
                await expect(page.locator('#extensionWorkspaceField')).to_be_hidden()
                assert 'claude-code:personal' in extension_requests[-1][0]
                await primary.click()
                await expect(primary).to_have_attribute('aria-disabled', 'false')
                await expect(page.locator('#extensionWorkspaceField')).to_be_visible()
                await page.locator('#extensionWorkspaceField .themed-select-trigger').click()
                await page.get_by_role('option', name='开发工具', exact=True).click()
                await expect(primary).to_have_attribute('aria-disabled', 'false')
                assert extension_requests[-1][1].get('cwd') == ['/workspace/tools'], extension_requests[-1]
                await page.locator('#extensionWorkspaceField .themed-select-trigger').click()
                await page.get_by_role('option', name='rCoding', exact=True).click()
                await expect(primary).to_have_attribute('aria-disabled', 'false')
                await check_fields('#view-extensions')
                await capture('extensions', '#extensionList')
                if width == 1440 and mode == 'light':
                    before_loading = await page.locator('#extensionList').bounding_box()
                    gate = asyncio.Event()
                    extension_hold = gate
                    await page.locator('#extensionRefreshButton').click()
                    await expect(page.locator('.console-load-progress')).to_be_visible()
                    await expect(page.locator('#extensionList')).to_have_attribute('aria-busy', 'true')
                    await expect(page.locator('.console-load-person')).to_have_count(0)
                    during_loading = await page.locator('#extensionList').bounding_box()
                    assert abs(before_loading['y'] - during_loading['y']) < 1, (before_loading, during_loading)
                    indicator = await page.locator('.console-load-progress').evaluate("n=>({position:getComputedStyle(n).position,height:n.getBoundingClientRect().height,pointerEvents:getComputedStyle(n).pointerEvents,animation:getComputedStyle(n,'::after').animationName})")
                    assert indicator == {'position': 'fixed', 'height': 2, 'pointerEvents': 'none', 'animation': 'none'}, indicator
                    baseline = len(requests)
                    # aria-disabled 会被浏览器驱动视为禁用；注入事件验证控制器也拒绝切换。
                    await source_buttons.nth(1).dispatch_event('click')
                    await expect(primary).to_have_attribute('aria-pressed', 'true')
                    assert len(requests) == baseline
                    extension_hold = None
                    gate.set()
                    await expect(page.locator('.console-load-progress')).to_be_hidden()
                    await expect(primary).to_have_attribute('aria-disabled', 'false')
                    extension_fail_once = True
                    await page.locator('#extensionRefreshButton').click()
                    retry = page.locator('.console-load-state.is-error .console-load-retry')
                    await expect(retry).to_be_visible()
                    await expect(page.locator('.console-load-progress')).to_be_hidden()
                    await retry.click()
                    await expect(retry).to_have_count(0)
                    await expect(primary).to_have_attribute('aria-disabled', 'false')
                    checks.append({'case': 'light-loading-no-layout-shift-retry', **indicator})
                    original_catalog = list(source_catalog)
                    source_catalog.extend([{**source_catalog[0], 'sourceId': f'deepseek-harness:team-{i}',
                        'displayName': f'团队 {i} / ' + '长名称工作区' * 10} for i in range(63)])
                    extension_item_count = 1000
                    await page.locator('#extensionRefreshButton').click()
                    await expect(source_buttons).to_have_count(65)
                    await expect(page.locator('#extensionList .extension-row')).to_have_count(60)
                    await primary.focus()
                    baseline = len(requests)
                    await page.keyboard.press('End')
                    await expect(source_buttons.last).to_be_focused()
                    assert len(requests) == baseline
                    assert not await page.evaluate('document.documentElement.scrollWidth>innerWidth')
                    await page.locator('#extensionSearchInput').fill('extension-999')
                    await expect(page.locator('#extensionList .extension-row')).to_have_count(1)
                    assert len(requests) == baseline
                    checks.append({'case': '65-sources-1000-extensions-search', 'renderLimit': 60, 'searchRequests': 0})
                    source_catalog.clear()
                    await page.locator('#extensionSearchInput').press('Escape')
                    await page.locator('#extensionRefreshButton').click()
                    await expect(source_buttons).to_have_count(0)
                    await expect(page.locator('#extensionSourceSwitcher')).to_contain_text('没有可用扩展来源')
                    source_catalog.extend(original_catalog)
                    extension_item_count = 4
                    await page.locator('#extensionRefreshButton').click()
                    await expect(source_buttons).to_have_count(2)
                    await expect(primary).to_have_attribute('aria-pressed', 'true')
                    await expect(page.locator('#extensionList .extension-row')).to_have_count(4)
                await page.locator('[data-view=automation]').click()
                await expect(page.locator('#scheduleTaskList .schedule-task-row')).to_have_count(20)
                await page.locator('#scheduleTaskNext').click()
                await expect(page.locator('#scheduleTaskList .schedule-task-row')).to_have_count(3)
                await page.locator('#scheduleTaskPrev').click()
                await expect(page.locator('#scheduleTaskList .schedule-task-row')).to_have_count(20)
                await check_fields('#view-automation', 360)
                await capture('automation', '.schedule-table-shell')
                trigger = page.locator('#scheduleStatusFilter + .themed-select-trigger')
                await trigger.click()
                menu = page.locator('.themed-select-menu:visible')
                await expect(menu).to_be_visible()
                reference = page.locator('.session-message-filter-menu').first
                skin = 'e=>[getComputedStyle(e).borderRadius,getComputedStyle(e).boxShadow,getComputedStyle(e).backgroundColor]'
                assert await menu.evaluate(skin) == await reference.evaluate(skin)
                option = await menu.get_by_role('option').first.bounding_box()
                assert option['height'] >= (44 if width <= 390 else 32)
                await page.screenshot(path=str(output / f'menu-{width}-{theme}-{mode}.png'))
                await page.keyboard.press('Escape')
                await expect(trigger).to_be_focused()
                await expect(menu).to_have_count(0)
                await page.locator('[data-schedule-tab=runs]').click()
                await expect(page.locator('#scheduleRunList .schedule-run-row')).to_have_count(1)
                await page.locator('#scheduleCreateButton').click()
                await expect(page.locator('#scheduleEditorDialog')).to_be_visible()
                await check_fields('#scheduleEditorDialog')
                await page.screenshot(path=str(output / f'fields-schedule-{width}-{mode}.png'))
                await page.keyboard.press('Escape')
                await page.locator('[data-view=system]').click()
                await expect(page.locator('#connectionPrimaryUrl')).to_have_text('http://gateway.example:8787')
                await expect(page.locator('#gatewayConnectionQr svg')).to_be_visible()
                await expect(page.locator('.system-tab-list')).to_have_attribute('aria-orientation', 'horizontal')
                navigation = await page.locator('.system-navigation').bounding_box()
                content = await page.locator('.system-content').bounding_box()
                assert navigation['y'] + navigation['height'] <= content['y'], (navigation, content)
                await capture('system', '#gatewayConnectionSection')
                qr = await page.locator('#gatewayConnectionQr svg').element_handle()
                await page.wait_for_function("document.querySelector('#gatewayChannelSummary').textContent !== '未加载'")
                baseline = len(requests)
                await page.locator('#systemConnectionTab').focus()
                await page.keyboard.press('ArrowRight')
                await expect(page.locator('#gatewayNotificationSection')).to_be_visible()
                await expect(page.locator('#gatewayConnectionSection')).to_be_hidden()
                await page.locator('#systemDiagnosticsTab').click()
                await expect(page.locator('#gatewayDiagnosticsSection')).to_be_visible()
                await capture('system-diagnostics', '#gatewayDiagnosticsSection')
                await page.locator('#systemSecurityTab').click()
                await expect(page.locator('#approvalPendingList')).to_be_visible()
                await expect(page.locator('#approvalSecurityPendingCount')).to_be_visible()
                await page.locator('#systemConnectionTab').click()
                assert await qr.evaluate('n=>n===document.querySelector("#gatewayConnectionQr svg")')
                assert len(requests) == baseline, requests[baseline:]
                await page.locator('#systemNotificationsTab').click()
                await page.locator('[data-channel-action=manage]').first.click()
                await expect(page.locator('#scheduleFeishuConfigSection')).to_be_visible()
                await check_fields('#scheduleFeishuDialog')
                await page.screenshot(path=str(output / f'fields-feishu-{width}-{mode}.png'))
                await page.locator('#scheduleFeishuClose').click()
                await page.locator('[data-view=providers]').click()
                await page.locator('#modelReasoningTrigger').click()
                await expect(page.locator('#modelReasoningSearch')).to_be_enabled()
                await check_fields('#modelReasoningDialog', 240 if width > 760 else width)
                await page.screenshot(path=str(output / f'fields-model-rules-{width}-{mode}.png'))
                await page.locator('#modelReasoningClose').click()
                await page.locator('[data-view=memory]').click()
                memory = page.locator('#memoryPanel-settings')
                await page.locator('[aria-controls=memoryPanel-settings]').click()
                await expect(memory).to_be_visible()
                assert await memory.evaluate(skin) == await reference.evaluate(skin)
                await page.screenshot(path=str(output / f'memory-{width}-{theme}-{mode}.png'))
                assert not await page.evaluate('document.documentElement.scrollWidth>innerWidth')
                await memory.locator('.memory-close').click()
                await expect(memory).to_be_hidden()
                await page.locator('[data-view=sessions]').click()
                session_unchanged = await page.evaluate("""() => {
                    const sheet = [...document.styleSheets].find(s=>s.href?.includes('console-admin-fields.css'));
                    const read = () => [...document.querySelectorAll('#view-sessions input, #view-sessions textarea, #view-sessions .themed-select-trigger, #sessionActionNameInput')].map(n => {
                        const s=getComputedStyle(n); return [n.id,s.height,s.width,s.padding,s.borderRadius,s.boxShadow,s.fontSize];
                    });
                    const before=read(); sheet.disabled=true; const without=read(); sheet.disabled=false;
                    return before.length > 0 && JSON.stringify(before)===JSON.stringify(without);
                }""")
                assert session_unchanged
                checks.append({'case': 'session-input-styles-unchanged', 'width': width, 'mode': mode})
                await page.locator('[data-view=system]').click()
                if width == 1440 and mode == 'light':
                    await page.locator('#localeToggleButton').click()
                    await expect(page.locator('#systemConnectionTab')).to_have_text('Connections and devices')
                    await page.locator('[data-view=providers]').click()
                    await expect(page.locator('[data-provider-tab=models]')).to_have_text('Models')
                    await expect(page.locator('#providerConfigGrid button[type=submit]')).to_have_text('Save configuration')
                    checks.append({'case': 'language-switch-preserves-inline-settings'})
                assert not errors, errors
            except Exception:
                await page.screenshot(path=str(output / f'failure-{width}-{mode}.png'), full_page=True)
                print(json.dumps({'errors': errors, 'requests': requests, 'evidence': str(output)}, ensure_ascii=False), flush=True)
                raise
            finally:
                await context.close()
        await browser.close()
    report = {'checks': checks, 'errors': errors, 'evidence': str(output)}
    (output / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=Path(tempfile.mkdtemp(prefix='console-admin-layout-')))
    asyncio.run(main(parser.parse_args().output))
