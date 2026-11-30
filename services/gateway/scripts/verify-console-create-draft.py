"""隔离 Console 新建草稿选项卡与分组模型菜单回归，不连接真实 Gateway 或模型。

运行：PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome python3 services/gateway/scripts/verify-console-create-draft.py
证据（截图与 report.json）写入系统临时目录，不进入仓库。
"""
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
BASE = 'http://console-draft.test'
STAMP = '2026-10-29T08:00:00.000Z'
WORKSPACE = '/projects/console-demo'
SAME_MODEL = 'shared-model'


def session(id, title, **extra):
    base = dict(id=id, provider='codex', providerConfigId='codex-a', sessionType='development',
                status='completed', canResume=True, displayName=title, title=title, prompt=title,
                workspacePath=WORKSPACE, command='codex', args=[], providerSessionId='thread-' + id,
                createdAt=STAMP, lastUpdatedAt=STAMP)
    return {**base, **extra}


def catalogs(extra_models=0):
    # 两份配置都含同名模型，用来验证按配置实体分组、不串 Provider。
    many = [{'id': f'bulk-{i:04d}', 'label': f'Bulk Model {i:04d}'} for i in range(extra_models)]
    return [
        {'provider': 'codex', 'providerConfigId': 'codex-a', 'label': 'Team Codex', 'enabled': True,
         'defaultModel': 'gpt-a', 'defaultModelSource': 'config',
         'models': [{'id': 'gpt-a', 'label': 'GPT A', 'supportedReasoningEfforts': ['low', 'medium', 'high'],
                     'reasoning': {'defaultEffort': 'medium'}, 'supportedServiceTiers': ['fast']},
                    {'id': SAME_MODEL, 'label': 'Shared Model'}] + many},
        {'provider': 'codex', 'providerConfigId': 'codex-b', 'label': 'Personal Codex', 'enabled': True,
         'defaultModel': 'gpt-b', 'defaultModelSource': 'config',
         'models': [{'id': 'gpt-b', 'label': 'GPT B'}, {'id': SAME_MODEL, 'label': 'Shared Model',
                 'supportedReasoningEfforts': ['low', 'medium', 'high'], 'supportedServiceTiers': ['fast']}]},
    ]


async def main():
    evidence = Path(tempfile.mkdtemp(prefix='console-create-draft-'))
    errors, checks, posts, session_reads = [], [], [], []
    sessions = {'existing': session('existing', '已有会话')}
    created = {}
    roots, root_posts = ['/projects'], []
    root_gate = {'started': asyncio.Event(), 'release': asyncio.Event(), 'delay': False, 'list_error': False}
    mode = {'create': 'ok', 'gate': None, 'started': None, 'models': 0}

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, executable_path=os.environ.get(
            'PLAYWRIGHT_CHROMIUM_EXECUTABLE', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        context = await browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
        await context.add_init_script("""localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');
            sessionStorage.setItem('rcodexConsoleView','sessions');
            if (!sessionStorage.getItem('fixtureInitialized')) {
                sessionStorage.setItem('rcodexConsoleSessionTabs',JSON.stringify({order:['existing'],activeId:'existing'}));
                sessionStorage.setItem('fixtureInitialized','1');
            }
            if (sessionStorage.getItem('fixtureNextTabs')) {
                sessionStorage.setItem('rcodexConsoleSessionTabs', sessionStorage.getItem('fixtureNextTabs'));
                sessionStorage.removeItem('fixtureNextTabs');
            }""")
        sockets = []
        def bind_socket(ws):
            sockets.append(ws)
            ws.on_message(lambda msg: None)
        await context.route_web_socket('**/*', bind_socket)

        async def refresh_summary():
            snapshot = {'type': 'console-snapshot', 'payload': {'summary': {
                'gateway': {'version': '1.5.33', 'timestamp': STAMP},
                'workspaces': [{'id': WORKSPACE}] + [{'id': f'/projects/demo-{i:02d}'} for i in range(1, 12)],
                'models': {'providers': catalogs(mode['models'])},
                'usage': {}, 'diagnostics': [], 'approvals': []}}}
            console_sockets = [ws for ws in sockets if '/console' in ws.url]
            assert console_sockets, [ws.url for ws in sockets]
            for ws in console_sockets:
                ws.send(json.dumps(snapshot))
            await page.wait_for_timeout(150)

        async def route_handler(route):
            req = route.request
            url = urlsplit(req.url)
            assert url.netloc == 'console-draft.test', req.url
            path = url.path
            if path == '/console' or path.startswith('/console/'):
                target = ASSETS / ('index.html' if path == '/console' else path[len('/console/'):])
                assert target.is_file(), path
                return await route.fulfill(path=str(target), content_type=mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
            if path == '/console-api/summary':
                return await route.fulfill(json={'gateway': {'version': '1.5.33', 'timestamp': STAMP},
                    'workspaces': [{'id': WORKSPACE}] + [{'id': f'/projects/demo-{i:02d}'} for i in range(1, 12)],
                    'models': {'providers': catalogs(mode['models'])},
                    'usage': {}, 'diagnostics': [], 'approvals': []})
            if path == '/filesystem/roots':
                if req.method == 'POST':
                    added = req.post_data_json['path']
                    root_posts.append(added)
                    if added == '/missing':
                        return await route.fulfill(status=400, json={'error': 'invalid_root', 'message': '目录不存在'})
                    if root_gate['delay']:
                        root_gate['started'].set()
                        await root_gate['release'].wait()
                    if added not in roots:
                        roots.append(added)
                    return await route.fulfill(json={'roots': roots, 'defaultRoot': roots[0], 'path': added})
                return await route.fulfill(json={'roots': roots, 'defaultRoot': roots[0] if roots else ''})
            if path == '/filesystem/list':
                folder = parse_qs(url.query)['path'][0]
                if root_gate['list_error']:
                    return await route.fulfill(status=400, json={'error': 'directory_unavailable', 'message': '无法读取目录'})
                return await route.fulfill(json={'path': folder, 'parentPath': None,
                    'entries': [{'name': 'project-one', 'path': folder + '/project-one', 'type': 'directory'}],
                    'truncated': False, 'limit': 500})
            if path == '/protocol':
                return await route.fulfill(json={'capabilities': {'assistantSessions': {'supported': True}}})
            if path == '/sessions' and req.method == 'GET':
                items = [] if url.query.find('visibility=hidden') >= 0 else list(sessions.values())
                query = parse_qs(url.query)
                offset = int(query.get('cursor', ['0'])[0])
                limit = int(query.get('limit', ['200'])[0])
                batch = items[offset:offset + limit]
                more = offset + len(batch) < len(items)
                return await route.fulfill(json={'items': batch, 'hasMore': more,
                    'nextCursor': str(offset + len(batch)) if more else None, 'summary': {'totalCount': len(items)}})
            if path == '/sessions' and req.method == 'POST':
                body = req.post_data_json
                posts.append(body)
                if mode['create'] == 'error':
                    return await route.fulfill(status=502, json={'error': 'create_failed', 'message': '模拟创建失败'})
                if mode['create'] == 'delayed':
                    mode['started'].set()
                    await mode['gate'].wait()
                id = f'created-{len(posts)}'
                sessions[id] = created[id] = session(id, '新建结果 ' + str(len(posts)),
                    providerConfigId=body.get('providerConfigId', ''), modelOverride=body.get('model'))
                return await route.fulfill(status=201, json={'session': sessions[id]})
            if path.startswith('/sessions/') and path.count('/') >= 2:
                id = path.split('/')[2]
                session_reads.append(id)
                # 草稿身份绝不能作为真实会话被请求。
                assert id != '__create_session_draft__', path
                if path.endswith('/workbench'):
                    return await route.fulfill(json={'session': sessions[id], 'events': {'events': [], 'hasMore': False},
                        'approvals': [], 'inputRequests': []})
                if path.endswith('/timeline'):
                    return await route.fulfill(json={'items': [], 'hasMore': False, 'latestSequence': 0})
                if req.method in ['GET', 'HEAD']:
                    return await route.fulfill(json={'session': sessions.get(id)})
            if path.endswith('/agent-presets'):
                return await route.fulfill(json={'presets': []})
            if req.method not in ['GET', 'HEAD']:
                raise AssertionError('Unexpected mutation ' + path)
            return await route.fulfill(json={})

        await context.route('**/*', route_handler)
        page = await context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))

        async def shot(name):
            await page.screenshot(path=str(evidence / f'{name}.png'))

        draft_tab = page.locator('[data-session-tab-id="__create_session_draft__"]')
        prompt = page.locator('#sessionCreatePrompt')
        picker_button = page.locator('#sessionCreateModelPickerButton')
        picker = page.locator('#sessionCreateModelPickerPopover')
        try:
            await page.goto(BASE + '/console')
            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text('已有会话')

            # 1. 新建打开草稿选项卡，不发创建请求，项目默认取当前会话。
            await page.locator('#sessionCreateToggle').click()
            await expect(draft_tab).to_be_visible()
            await expect(page.locator('#sessionCreateDialog')).to_be_visible()
            await expect(page.locator('#sessionCreateWorkspace')).to_have_value(WORKSPACE)
            await expect(prompt).to_be_focused()
            assert not posts, posts
            layout = await page.evaluate("""() => {
                const box = id => document.getElementById(id).getBoundingClientRect();
                const ctx = document.querySelector('.session-create-context').getBoundingClientRect();
                const compose = document.querySelector('.session-create-compose').getBoundingClientRect();
                const controls = document.querySelector('.session-create-controls').getBoundingClientRect();
                return {ctxBottom: ctx.bottom, composeTop: compose.top, composeBottom: compose.bottom, controlsTop: controls.top,
                    sendInside: box('sessionCreateSubmit').right <= compose.right + 0.5,
                    modalBackdrop: getComputedStyle(document.getElementById('sessionCreateDialog')).position};
            }""")
            # 项目在输入上方、模型与参数在下方，且不是覆盖全屏的模态遮罩。
            assert layout['ctxBottom'] <= layout['composeTop'] + 0.5, layout
            assert layout['composeBottom'] <= layout['controlsTop'] + 0.5, layout
            assert layout['sendInside'] and layout['modalBackdrop'] != 'fixed', layout
            # 新建直接复用流水按钮，避免另一套尺寸、图标或主题颜色再次漂移。
            send_style = await page.evaluate("""() => {
                const style = id => {
                    const button = document.getElementById(id), s = getComputedStyle(button);
                    const svg = getComputedStyle(button.querySelector('svg'));
                    return [s.width, s.height, s.borderRadius, s.backgroundColor, s.color,
                        svg.width, svg.height, [...button.querySelectorAll('.session-send-icon path')].map(p => p.getAttribute('d'))];
                };
                return {create: style('sessionCreateSubmit'), feed: style('sessionSubmitButton')};
            }""")
            assert send_style['create'] == send_style['feed'], send_style
            await expect(page.locator('#sessionCreateSubmit')).to_have_accessible_name('发送')
            # 参数入口不直接修改值；弹层复用会话页，隐藏 select 仅保存草稿。
            runtime_button = page.locator('#sessionCreateRuntimeConfigButton')
            runtime_popover = page.locator('#sessionCreateRuntimeConfigPopover')
            await expect(runtime_popover).to_be_hidden()
            await expect(page.locator('#sessionCreateReasoning')).to_be_hidden()
            await runtime_button.click()
            await expect(runtime_popover).to_be_visible()
            track = page.locator('#sessionCreateRuntimeReasoningGroup')
            track_box = await track.bounding_box()
            assert track_box and track_box['width'] >= 200 and track_box['height'] >= 36, track_box
            stops = track.get_by_role('radio')
            await expect(stops).to_have_count(3)
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('')
            await stops.nth(1).click()
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('medium')
            await stops.last.click()
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('high')
            await stops.last.press('ArrowLeft')
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('medium')
            # 点击标题、空白轨道与拖动不能被外层 label 额外激活为首档 Low。
            await page.locator('#sessionCreateRuntimeReasoningValue').click()
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('medium')
            await track.click(position={'x': track_box['width'] - 35, 'y': 4})
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('high')
            await page.mouse.move(track_box['x'] + 35, track_box['y'] + 4)
            await page.mouse.down()
            await page.mouse.move(track_box['x'] + track_box['width'] - 35, track_box['y'] + 4, steps=6)
            await refresh_summary()
            await page.mouse.up()
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('high')
            fast = page.locator('#sessionCreateRuntimeFastToggle')
            await expect(fast).to_be_visible()
            await fast.click()
            await expect(fast).to_have_attribute('aria-pressed', 'true')
            await expect(page.locator('#sessionCreateSpeed')).to_have_value('fast')
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('high')
            await fast.click()
            await expect(page.locator('#sessionCreateSpeed')).to_have_value('')
            # 用真实 WebSocket 消息入口刷新 Summary，不增加产品测试接口。
            await refresh_summary()
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('high')
            await expect(stops.last).to_have_attribute('aria-checked', 'true')
            await shot('desktop-runtime-popover')
            await page.keyboard.press('Escape')
            await expect(runtime_button).to_be_focused()
            await expect(runtime_popover).to_be_hidden()
            await runtime_button.click()
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('high')
            checks.append({'case': 'reasoning-popover-click-keyboard-drag-no-low-reset', **track_box})
            permission_button = page.locator('#sessionCreatePermissionButton')
            await permission_button.click()
            await expect(runtime_popover).to_be_hidden()
            await expect(page.locator('#sessionCreatePermissionPopover')).to_be_visible()
            await page.locator('#sessionCreatePermissionOptions [data-permission-mode="full"]').click()
            await expect(page.locator('#sessionCreatePermission')).to_have_value('full')
            await expect(permission_button).to_have_class('session-permission-button is-full')
            await expect(page.locator('#sessionCreatePermissionPopover')).to_be_hidden()
            await expect(permission_button).to_be_focused()
            option_boxes = [await permission_button.bounding_box()]
            assert all(box['width'] >= 44 and box['height'] >= 44 for box in option_boxes), option_boxes
            await permission_button.click()
            await shot('desktop-permission-popover')
            await page.keyboard.press('Escape')
            assert not posts, posts
            await shot('desktop-draft-empty')
            checks.append({'case': 'open-draft-tab-no-request-layout', 'options': option_boxes})

            # 目录先显示全部，筛选留在下拉内；搜索不会修改草稿或触发表单发送。
            workspace_input = page.locator('#sessionCreateWorkspace')
            workspace_dropdown = page.locator('#sessionWorkspaceDropdown')
            workspace_search = page.locator('#sessionWorkspaceSearch')
            workspace_options = page.locator('#sessionWorkspaceSuggestions [role="option"]')
            await workspace_input.click()
            await expect(workspace_options).to_have_count(12)
            await shot('desktop-workspace-all-options')
            await workspace_search.fill('demo-11')
            await expect(workspace_options).to_have_count(1)
            await expect(workspace_input).to_have_value(WORKSPACE)
            await workspace_search.press('Enter')
            assert not posts, posts
            await workspace_search.press('ArrowDown')
            await workspace_search.press('Enter')
            await expect(workspace_input).to_have_value('/projects/demo-11')
            await expect(workspace_dropdown).to_be_hidden()
            await workspace_input.click()
            await expect(workspace_search).to_have_value('')
            await expect(workspace_options).to_have_count(12)
            await workspace_search.fill('console-demo')
            await workspace_options.first.click()
            await expect(workspace_input).to_have_value(WORKSPACE)
            await expect(workspace_dropdown).to_be_hidden()
            await prompt.click()
            checks.append('workspace-all-options-inner-search-select-close')

            # 在目录选择器添加授权根，失败保留输入，成功进入新增目录；不会提前创建会话。
            await page.locator('#sessionWorkspacePickerOpen').click()
            await expect(page.locator('#sessionWorkspacePickerList [role="option"]')).to_have_count(1)
            await page.locator('#sessionWorkspaceRootAdd').click()
            root_input = page.locator('#sessionWorkspaceRootPath')
            await root_input.fill('/missing')
            await page.locator('#sessionWorkspaceRootSave').click()
            await expect(page.locator('#sessionWorkspaceRootError')).to_contain_text('目录不存在')
            await expect(root_input).to_have_value('/missing')
            added_root = '/extra projects '
            await root_input.fill(added_root)
            root_gate['delay'] = True
            await page.locator('#sessionWorkspaceRootSave').click()
            await asyncio.wait_for(root_gate['started'].wait(), 5)
            for selector in ['#sessionWorkspaceRootSave', '#sessionWorkspaceRootCancel',
                             '#sessionWorkspacePickerClose', '#sessionWorkspacePickerSelect',
                             '#sessionWorkspacePickerRoot', '#sessionWorkspacePickerList [role="option"]']:
                await expect(page.locator(selector)).to_be_disabled()
            await page.keyboard.press('Escape')
            await page.locator('#sessionWorkspaceRootForm').dispatch_event('submit')
            await expect(page.locator('#sessionWorkspacePickerDialog')).to_be_visible()
            assert root_posts == ['/missing', added_root], root_posts
            root_gate['release'].set()
            root_gate['delay'] = False
            await expect(page.locator('#sessionWorkspaceRootForm')).to_be_hidden()
            await expect(page.locator('#sessionWorkspacePickerRoot')).to_have_value(added_root)
            await shot('workspace-added-root')
            await page.locator('#sessionWorkspacePickerList [role="option"]').click()
            await expect(page.locator('#sessionWorkspacePickerPath')).to_have_text(added_root + '/project-one')
            await page.locator('#sessionWorkspacePickerSelect').click()
            await expect(workspace_input).to_have_value(added_root + '/project-one')
            await page.locator('#sessionWorkspacePickerOpen').click()
            await expect(page.locator('#sessionWorkspacePickerRoot')).to_have_value(added_root)
            await page.locator('#sessionWorkspaceRootAdd').click()
            await root_input.fill('/cancelled')
            await root_input.press('Escape')
            await expect(page.locator('#sessionWorkspaceRootForm')).to_be_hidden()
            await expect(page.locator('#sessionWorkspacePickerDialog')).to_be_visible()
            await page.keyboard.press('Escape')
            assert root_posts == ['/missing', added_root], root_posts
            assert not posts, posts
            await workspace_input.fill(WORKSPACE)
            checks.append('add-root-error-retry-spaces-subfolder-select-reopen-cancel-saving-lock')

            # 无授权根仍可添加；目录加载失败时不允许选择失效目录。
            saved_roots = roots[:]
            roots.clear()
            await page.locator('#sessionWorkspacePickerOpen').click()
            await expect(page.locator('#sessionWorkspacePickerSelect')).to_be_disabled()
            await page.locator('#sessionWorkspaceRootAdd').click()
            await root_input.fill('/first-root')
            await page.locator('#sessionWorkspaceRootSave').click()
            await expect(page.locator('#sessionWorkspacePickerRoot')).to_have_value('/first-root')
            root_gate['list_error'] = True
            await page.locator('#sessionWorkspacePickerRefresh').click()
            await expect(page.locator('#sessionWorkspacePickerStatus')).to_contain_text('无法读取目录')
            await expect(page.locator('#sessionWorkspacePickerSelect')).to_be_disabled()
            root_gate['list_error'] = False
            await page.locator('#sessionWorkspacePickerRefresh').click()
            await expect(page.locator('#sessionWorkspacePickerSelect')).to_be_enabled()
            await page.keyboard.press('Escape')
            roots[:] = saved_roots
            checks.append('empty-roots-add-and-list-failure-recovery')

            for width, height in [(320, 480), (390, 400)]:
                if width == 390:
                    await page.locator('#localeToggleButton').click()
                await page.set_viewport_size({'width': width, 'height': height})
                await page.locator('#sessionWorkspacePickerOpen').click()
                await page.locator('#sessionWorkspaceRootAdd').click()
                await root_input.fill('/projects/new-root')
                await expect(page.locator('#sessionWorkspaceRootSave')).to_be_in_viewport(ratio=1)
                if width == 390:
                    await expect(page.locator('#sessionWorkspaceRootSave')).to_have_text('Authorize and add')
                    await expect(page.locator('#sessionWorkspaceRootPathLabel')).to_have_text('Root folder path')
                await expect(page.locator('#sessionWorkspacePickerSelect')).to_be_hidden()
                metrics = await page.locator('.session-workspace-picker-card').evaluate('''el => {
                    const r=el.getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,
                    overflow:el.scrollWidth>el.clientWidth}; }''')
                assert metrics['left'] >= 0 and metrics['right'] <= width and not metrics['overflow'], metrics
                assert metrics['top'] >= 0 and metrics['bottom'] <= height, metrics
                await shot(f'workspace-add-root-{width}')
                await root_input.press('Escape')
                await page.keyboard.press('Escape')
                checks.append({'case': f'workspace-add-root-{width}', **metrics})
                if width == 390:
                    await page.locator('#localeToggleButton').click()
            await page.set_viewport_size({'width': 1440, 'height': 900})

            # 2. 分组模型菜单：按配置分组，同名模型不串，一次点击同时选定配置和模型。
            await picker_button.click()
            await expect(picker).to_be_visible()
            headings = await picker.locator('.console-model-picker-group-label').all_text_contents()
            assert headings == ['Team Codex', 'Personal Codex'], headings
            await expect(picker.locator('.console-model-picker-option')).to_have_count(0)
            await expect(picker.locator('.console-model-picker-group-toggle[aria-expanded="false"]')).to_have_count(2)
            borders = await picker.evaluate("""el => [el, el.querySelector('input'),
                ...el.querySelectorAll('.console-model-picker-group')].map(node => {
                    const s = getComputedStyle(node);
                    return [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth];
                })""")
            assert all(set(widths) == {'0px'} for widths in borders), borders
            await shot('desktop-model-picker')
            await picker.locator('.console-model-picker-group-toggle').nth(1).click()
            await picker.locator('.console-model-picker-group').nth(1).locator('.console-model-picker-option', has_text='Shared Model').click()
            await expect(picker).to_be_hidden()
            assert await page.locator('#sessionCreateProvider').input_value() == 'codex-b'
            assert await page.locator('#sessionCreateModel').input_value() == SAME_MODEL
            await expect(page.locator('#sessionCreateModelPickerLabel')).to_have_text('Personal Codex / Shared Model')
            # 键盘：方向键打开，Escape 关闭并把焦点还给入口。
            await picker_button.focus()
            await page.keyboard.press('ArrowDown')
            await expect(picker).to_be_visible()
            await page.keyboard.press('Escape')
            await expect(picker).to_be_hidden()
            await expect(picker_button).to_be_focused()
            checks.append('grouped-picker-same-name-isolated-keyboard')
            checks.append({'case': 'shared-send-style-borderless-provider', 'style': send_style['create']})

            await runtime_button.click()
            await track.get_by_role('radio').last.click()
            await page.locator('#sessionCreateRuntimeFastToggle').click()
            await page.keyboard.press('Escape')
            await permission_button.click()
            await page.locator('#sessionCreatePermissionOptions [data-permission-mode="full"]').click()
            # 3. 填写草稿后切回已有会话再返回，正文与选择保留，期间不请求草稿身份。
            await prompt.fill('  保留缩进\n第二行')
            await page.locator('[data-session-tab-id="existing"]').click()
            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text('已有会话')
            await expect(page.locator('#sessionCreateDialog')).to_be_hidden()
            await draft_tab.click()
            await expect(prompt).to_have_value('  保留缩进\n第二行')
            assert await page.locator('#sessionCreateProvider').input_value() == 'codex-b'
            assert await page.locator('#sessionCreateModel').input_value() == SAME_MODEL
            # 切到其他顶层页面再回来同样保留。
            await page.locator('[data-view="system"]').click()
            await page.locator('[data-view="sessions"]').click()
            await expect(prompt).to_have_value('  保留缩进\n第二行')
            # 再次点新建只激活同一个草稿，不重置。
            await page.locator('#sessionCreateToggle').click()
            await expect(draft_tab).to_have_count(1)
            await expect(prompt).to_have_value('  保留缩进\n第二行')
            checks.append('draft-preserved-across-tabs-views-reopen')

            # 4. 关闭有内容的草稿需确认；取消后内容不变。
            await page.locator('[data-session-tab-close="__create_session_draft__"]').click()
            await expect(page.locator('#consoleConfirmDialog')).to_be_visible()
            await shot('desktop-discard-confirm')
            await page.keyboard.press('Escape')
            await expect(page.locator('#consoleConfirmDialog')).to_be_hidden()
            await expect(draft_tab).to_be_visible()
            await expect(prompt).to_have_value('  保留缩进\n第二行')
            checks.append('discard-confirm-cancel-keeps-draft')

            # 5. 创建失败保留全部输入，可重试。
            mode['create'] = 'error'
            await page.locator('#sessionCreateSubmit').click()
            await expect(page.locator('#sessionCreateError')).to_contain_text('模拟创建失败')
            await expect(prompt).to_have_value('  保留缩进\n第二行')
            await expect(draft_tab).to_be_visible()
            assert posts[-1]['prompt'] == '  保留缩进\n第二行', posts[-1]
            assert posts[-1]['providerConfigId'] == 'codex-b' and posts[-1]['model'] == SAME_MODEL, posts[-1]
            assert posts[-1]['reasoningEffort'] == 'high' and posts[-1]['serviceTier'] == 'fast', posts[-1]
            assert posts[-1]['permissionMode'] == 'full', posts[-1]
            await expect(page.locator('#sessionCreateReasoning')).to_have_value('high')
            await expect(page.locator('#sessionCreateSpeed')).to_have_value('fast')
            await expect(page.locator('#sessionCreatePermission')).to_have_value('full')
            checks.append('create-failure-keeps-input-and-runtime-request-values')

            # 6. 慢请求期间切走：结果在后台原位转成正式标签，不抢当前标签。
            mode['create'] = 'delayed'
            mode['gate'] = asyncio.Event()
            mode['started'] = asyncio.Event()
            before = await page.locator('[data-session-tab-id]').evaluate_all('n=>n.map(x=>x.dataset.sessionTabId)')
            draft_index = before.index('__create_session_draft__')
            await prompt.focus()
            await page.keyboard.press('Control+Enter')
            await asyncio.wait_for(mode['started'].wait(), 5)
            await expect(page.locator('#sessionCreateSubmitLabel')).to_have_text('创建中')
            assert await prompt.get_attribute('readonly') is not None
            await page.locator('[data-session-tab-id="existing"]').click()
            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text('已有会话')
            mode['gate'].set()
            await expect(draft_tab).to_have_count(0)
            after = await page.locator('[data-session-tab-id]').evaluate_all('n=>n.map(x=>x.dataset.sessionTabId)')
            created_id = after[draft_index]
            assert created_id.startswith('created-') and len(after) == len(before), (before, after)
            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text('已有会话')
            await page.locator(f'[data-session-tab-id="{created_id}"]').click()
            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text(sessions[created_id]['title'])
            assert len(posts) == 2, posts
            checks.append('background-success-in-place-no-focus-steal')

            # 7. 新的草稿从空白开始，不残留上一次正文和参数。
            await page.locator('#sessionCreateToggle').click()
            await expect(prompt).to_have_value('')
            # 沿用原新建语义：保留上次的 Provider 偏好，但型号与运行参数回到默认值。
            assert await page.locator('#sessionCreateModel').input_value() == 'gpt-b'
            await expect(page.locator('#sessionCreateModelPickerLabel')).to_have_text('Personal Codex / GPT B')
            # 未修改的空草稿直接关闭，不弹确认。
            await page.locator('[data-session-tab-close="__create_session_draft__"]').click()
            await expect(page.locator('#consoleConfirmDialog')).to_be_hidden()
            await expect(draft_tab).to_have_count(0)
            checks.append('fresh-draft-and-clean-close')

            # 8. 前台成功：原位转化并直接进入会话。
            mode['create'] = 'ok'
            await page.locator('#sessionCreateToggle').click()
            await prompt.fill('前台创建')
            await page.locator('#sessionCreateSubmit').click()
            await expect(draft_tab).to_have_count(0)
            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text('新建结果 3')
            checks.append('foreground-success-opens-session')

            # 9. 模型多时菜单分批且可搜索。
            mode['models'] = 1000
            await page.reload()
            await expect(page.locator('[data-session-tab-id]:not([data-session-tab-id="__create_session_draft__"])').first).to_be_visible()
            await page.locator('#sessionCreateToggle').click()
            start = time.perf_counter()
            await picker_button.click()
            await expect(picker).to_be_visible()
            open_ms = (time.perf_counter() - start) * 1000
            first_batch = await picker.locator('.console-model-picker-option').count()
            search = picker.locator('.console-model-picker-search')
            await expect(search).to_be_visible()
            start = time.perf_counter()
            await search.fill('0999')
            await expect(picker.locator('.console-model-picker-option')).to_have_count(1)
            search_ms = (time.perf_counter() - start) * 1000
            await shot('desktop-model-picker-search')
            await page.keyboard.press('Escape')
            assert first_batch == 0, first_batch
            checks.append({'case': 'bounded-picker-1000-models', 'firstBatchOptions': first_batch,
                           'openMs': round(open_ms, 1), 'searchMs': round(search_ms, 1)})

            # 10. 窄屏与深色主题：无整页横溢、主控件可点。
            for width, height, theme in [(390, 844, 'light'), (320, 640, 'dark'), (768, 1024, 'light')]:
                await page.set_viewport_size({'width': width, 'height': height})
                await page.emulate_media(color_scheme=theme)
                await page.evaluate('(theme) => document.documentElement.dataset.themeMode = theme', theme)
                await expect(page.locator('#sessionCreateDialog')).to_be_visible()
                metrics = await page.evaluate("""() => {
                    const send = document.getElementById('sessionCreateSubmit').getBoundingClientRect();
                    const model = document.getElementById('sessionCreateModelPickerButton').getBoundingClientRect();
                    return {overflow: document.documentElement.scrollWidth > innerWidth,
                        sendHeight: send.height, modelHeight: model.height, sendRight: send.right, width: innerWidth};
                }""")
                assert not metrics['overflow'], metrics
                if width <= 760:
                    assert metrics['sendHeight'] >= 44 and metrics['modelHeight'] >= 44, metrics
                assert metrics['sendRight'] <= metrics['width'], metrics
                await picker_button.click()
                await expect(picker).to_be_visible()
                box = await picker.bounding_box()
                assert box['x'] >= 0 and box['x'] + box['width'] <= width + 0.5, box
                assert box['y'] >= 0 and box['y'] + box['height'] <= height + 0.5, box
                await shot(f'draft-{width}-{theme}-picker')
                await page.keyboard.press('Escape')
                await expect(picker).to_be_hidden()
                for button_id, popover_id in [('sessionCreateRuntimeConfigButton', 'sessionCreateRuntimeConfigPopover'),
                                               ('sessionCreatePermissionButton', 'sessionCreatePermissionPopover')]:
                    await page.locator('#' + button_id).click()
                    popover = page.locator('#' + popover_id)
                    await expect(popover).to_be_visible()
                    box = await popover.bounding_box()
                    assert box['x'] >= 0 and box['x'] + box['width'] <= width + 0.5, box
                    assert box['y'] >= 0 and box['y'] + box['height'] <= height + 0.5, box
                    await shot(f'draft-{width}-{theme}-{popover_id}')
                    await page.keyboard.press('Escape')
                    await expect(page.locator('#' + button_id)).to_be_focused()
                await shot(f'draft-{width}-{theme}')
                checks.append({'case': f'viewport-{width}-{theme}', **metrics})

            # 无恢复标签时直接进入本地新建页；不自动选最近会话，也不请求草稿后端。
            await page.set_viewport_size({'width': 1440, 'height': 900})
            # beforeunload 会保存当前标签，使用下一次初始化覆盖值模拟全新浏览器标签页。
            await page.evaluate("sessionStorage.setItem('fixtureNextTabs', JSON.stringify({order:[],activeId:''}))")
            reads_before = len(session_reads)
            posts_before = len(posts)
            await page.reload()
            await expect(draft_tab).to_be_visible()
            await expect(prompt).to_be_visible()
            await expect(prompt).to_have_value('')
            await expect(page.locator('#sessionDetailEmpty')).to_be_hidden()
            assert len(posts) == posts_before
            assert len(session_reads) == reads_before, session_reads[reads_before:]
            # 桌面输入区处于工作区的中线略偏下。
            geometry = await page.evaluate("""() => {
                const panel = document.getElementById('sessionCreateDialog').getBoundingClientRect();
                const pane = document.querySelector('.session-detail-pane').getBoundingClientRect();
                const input = document.querySelector('.session-create-compose').getBoundingClientRect();
                return {fraction: ((input.top+input.bottom)/2-pane.top)/pane.height,
                    fillsPane: panel.bottom >= pane.bottom - 1};
            }""")
            assert 0.50 <= geometry['fraction'] <= 0.72, geometry
            assert geometry['fillsPane'], geometry
            await shot('default-new-session-desktop')
            # 关闭最后的空草稿仍保留可输入的新建页，没有确认弹窗或业务请求。
            await page.locator('[data-session-tab-close="__create_session_draft__"]').click()
            await expect(draft_tab).to_be_visible()
            await expect(prompt).to_have_value('')
            await expect(page.locator('#consoleConfirmDialog')).to_be_hidden()
            # 关闭最后一个正式标签也直接回到新建页。
            await page.evaluate("sessionStorage.setItem('fixtureNextTabs', JSON.stringify({order:['existing'],activeId:'existing'}))")
            await page.reload()
            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text('已有会话')
            await page.locator('[data-session-tab-close="existing"]').click()
            await expect(draft_tab).to_be_visible()
            await expect(prompt).to_have_value('')
            # 切换真实英文界面；使用 200% 缩放等效 CSS 视口和短窗口检查可达性。
            await page.locator('#localeToggleButton').click()
            await expect(page.locator('html')).to_have_attribute('lang', 'en')
            await expect(page.locator('#sessionCreateSubmitLabel')).to_have_text('Send')
            for width, height in [(720, 450), (390, 400), (320, 480)]:
                await page.set_viewport_size({'width': width, 'height': height})
                await expect(prompt).to_be_visible()
                await page.locator('#sessionCreateSubmit').scroll_into_view_if_needed()
                await expect(page.locator('#sessionCreateSubmit')).to_be_in_viewport()
                assert not await page.evaluate('document.documentElement.scrollWidth > innerWidth')
                await shot(f'default-new-session-en-{width}-{height}')
            checks.append({'case': 'empty-tabs-create-home-close-refresh', **geometry})
            assert '__create_session_draft__' not in session_reads
            # 超过两批的列表自动取完，无需用户触发加载更多，也不预取正文。
            for i in range(451):
                sessions[f'bulk-session-{i}'] = session(f'bulk-session-{i}', f'批量会话{i:03d}')
            reads_before = len(session_reads)
            await page.set_viewport_size({'width': 1440, 'height': 900})
            started = time.perf_counter()
            await page.reload()
            await expect(page.locator('#sessionList')).to_contain_text('批量会话450', timeout=15000)
            await expect(page.locator('#sessionList .session-list-load-more')).to_have_count(0)
            assert len(session_reads) == reads_before, session_reads[reads_before:]
            await shot('all-sessions-auto-loaded')
            checks.append({'case': 'all-sessions-451-auto-load-no-history', 'ms': round((time.perf_counter() - started) * 1000, 1)})
            assert not errors, errors
        except Exception:
            await shot('failure')
            print('failure-state', await page.evaluate("""() => ({
                view: sessionStorage.getItem('rcodexConsoleView'),
                tabs: sessionStorage.getItem('rcodexConsoleSessionTabs'),
                body: document.body.innerText.slice(-2500)
            })"""))
            raise
        finally:
            await context.unroute_all(behavior='wait')
            await browser.close()
            (evidence / 'report.json').write_text(json.dumps(
                {'checks': checks, 'errors': errors, 'posts': posts}, ensure_ascii=False, indent=2))
            print(json.dumps({'evidence': str(evidence), 'checks': checks, 'errors': errors, 'posts': len(posts)},
                             ensure_ascii=False))


if __name__ == '__main__':
    asyncio.run(main())
