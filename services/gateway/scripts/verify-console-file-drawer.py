"""真实 Console 页面 + 隔离 HTTP/WS 文件夹具；不访问用户会话或执行业务写操作。

运行 python3 services/gateway/scripts/verify-console-file-drawer.py。
截图、下载文件、report.json 留在 /tmp/console-file-drawer-*。
"""
import asyncio
import base64
import json
import mimetypes
import os
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit, parse_qs

from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'src/console-assets'
DIST = ROOT / 'dist/console-assets'
BASE = 'http://console-file.test'
STAMP = '2026-10-29T08:00:00Z'
PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aC1sAAAAASUVORK5CYII=')
CONTENT = {'README.md': '# 文件抽屉\n\n这是项目说明。\n', 'src/main.ts': '// ' + 'long code ' * 30 + '\n' + 'export const greeting = "hello";\n' * 100,
           'slow.txt': 'OLD RESPONSE', 'photo.png': PNG, 'archive.zip': bytes(range(256)) * 30,
           'empty.txt': b'', 'huge.bin': b'large-file-placeholder'}


def entry(path, kind='file'):
    content = CONTENT.get(path, b'')
    return dict(path=path, name=path.split('/')[-1], type=kind, modifiedAt=STAMP,
                size=20 * 1048576 if path == 'huge.bin' else len(content.encode() if isinstance(content, str) else content))


def session(id):
    return dict(id=id, provider='codex', providerConfigId='codex-a', sessionType='development',
                status='completed', canResume=True, displayName='文件抽屉演示 ' + id, title='文件抽屉演示 ' + id,
                prompt='整理项目说明和资源文件', workspacePath='/projects/file-demo', command='codex', args=[],
                createdAt=STAMP, lastUpdatedAt=STAMP)


async def main():
    evidence = Path(tempfile.mkdtemp(prefix='console-file-drawer-'))
    errors, checks, requests, mutations = [], [], [], []
    slow_started, slow_release = asyncio.Event(), asyncio.Event()
    mode = {"many": False}
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, executable_path=os.environ.get(
            'PLAYWRIGHT_CHROMIUM_EXECUTABLE', '/usr/bin/google-chrome'), args=['--no-sandbox'])
        context = await browser.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce')
        await context.add_init_script("""localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');
          sessionStorage.setItem('rcodexConsoleView','sessions');
          sessionStorage.setItem('rcodexConsoleSessionTabs',JSON.stringify({order:['one','two'],activeId:'one'}));
          window.showSaveFilePicker = undefined;""")
        await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))

        async def handler(route):
            req, u = route.request, urlsplit(route.request.url)
            assert u.netloc == 'console-file.test', req.url
            path, query = u.path, parse_qs(u.query)
            if path == '/console' or path.startswith('/console/'):
                rel = 'index.html' if path == '/console' else path[len('/console/'):]
                target = ASSETS / rel
                if not target.is_file():
                    target = DIST / rel
                assert target.is_file(), path
                return await route.fulfill(path=str(target), content_type=mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
            requests.append({'path': path, 'query': query, 'range': req.headers.get('range')})
            if req.method not in ['GET', 'HEAD']:
                mutations.append(path)
                return await route.fulfill(status=405, json={'message': 'fixture rejects writes'})
            if path == '/console-api/summary':
                return await route.fulfill(json={'gateway': {'version': '1.5.34', 'timestamp': STAMP},
                    'workspaces': [{'id': '/projects/file-demo'}], 'usage': {}, 'diagnostics': [], 'approvals': [],
                    'models': {'providers': [{'provider': 'codex', 'providerConfigId': 'codex-a', 'label': 'Codex',
                        'enabled': True, 'defaultModel': 'gpt-a', 'models': [{'id': 'gpt-a', 'label': 'GPT A'}]}]}})
            if path == '/protocol':
                return await route.fulfill(json={'capabilities': {'assistantSessions': {'supported': True}}})
            if path == '/sessions':
                items = [] if query.get('visibility') == ['hidden'] else [session('one'), session('two')]
                return await route.fulfill(json={'items': items, 'hasMore': False, 'summary': {'totalCount': len(items)}})
            if path.endswith('/files'):
                directory = query.get('path', [''])[0]
                entries = [entry('src/main.ts')] if directory == 'src' else [entry('src', 'directory')] + [entry(f) for f in CONTENT if '/' not in f]
                if mode['many'] and not directory:
                    entries += [entry(f'file-{i:03}.txt') for i in range(500-len(entries))]
                return await route.fulfill(json={'listing': {'path': directory, 'entries': entries, 'totalCount': len(entries), 'truncated': False}})
            if path.endswith('/files/content'):
                file = query['path'][0]
                if file == 'slow.txt':
                    slow_started.set()
                    await slow_release.wait()
                body = CONTENT[file]
                return await route.fulfill(body=body, content_type='text/plain; charset=utf-8')
            if path.endswith('/images'):
                return await route.fulfill(body=PNG, content_type='image/png')
            if path.endswith('/files/download'):
                data = CONTENT[query['path'][0]]
                if isinstance(data, str):
                    data = data.encode()
                if not data:
                    return await route.fulfill(status=416, headers={'content-range': 'bytes */0'})
                start, end = map(int, req.headers['range'].removeprefix('bytes=').split('-'))
                end = min(end, len(data) - 1)
                return await route.fulfill(status=206, body=data[start:end+1], headers={
                    'content-type': 'application/octet-stream', 'content-range': f'bytes {start}-{end}/{len(data)}', 'etag': '"fixture-v1"'})
            if path == '/filesystem/workspace/search':
                q = query.get('query', [''])[0]
                return await route.fulfill(json={'results': [entry(f) for f in CONTENT if q in f]})
            if path.startswith('/sessions/'):
                id = path.split('/')[2]
                if path.endswith('/workbench'):
                    return await route.fulfill(json={'session': session(id), 'events': {'events': [], 'hasMore': False}, 'approvals': [], 'inputRequests': []})
                if path.endswith('/timeline'):
                    return await route.fulfill(json={'items': [], 'hasMore': False, 'latestSequence': 0})
                return await route.fulfill(json={'session': session(id)})
            return await route.fulfill(json={})

        await context.route('**/*', handler)
        page = await context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        row = lambda name: page.locator('#sessionFileTree [data-file-path]').filter(has=page.locator(f'.session-file-name:text-is("{name}")'))
        reader = page.locator('#sessionFileReader')
        async def screenshot(name):
            await page.screenshot(path=str(evidence / (name + '.png')))
        try:
            await page.goto(BASE + '/console')
            await expect(page.locator('[data-session-tab-id="one"]')).to_be_visible()
            await expect(page.locator('#sessionTabs .active .session-tab-label')).to_be_visible()
            await expect(page.locator('#sessionDrawer')).to_be_visible()
            await expect(page.locator('#sessionDrawerTitle')).to_have_text('会话信息')
            await expect(page.locator('#sessionInfoPanel dt').first).to_have_text('当前项目')
            await expect(page.locator('#sessionInfoPanel .session-drawer-project')).to_have_text('/projects/file-demo')
            checks.append('会话信息默认显示当前项目及完整路径')
            await page.locator('#sessionFilesToggle').click()
            await expect(row('README.md')).to_be_visible()
            await expect(page.locator('#sessionDrawer')).to_be_hidden()
            assert await page.locator('#sessionFilePane').get_attribute('role') == 'dialog'
            assert await page.locator('#sessionFilePane').get_attribute('aria-modal') is None
            await row('README.md').click()
            await expect(reader.locator('h1')).to_have_text('文件抽屉')
            assert await reader.evaluate('(el) => el.parentElement.classList.contains("session-tool-layer")')
            await expect(row('src').locator('.session-file-meta')).to_have_count(0)
            geometry = await reader.evaluate('''el => {
              const r=el.getBoundingClientRect(), p=el.parentElement.getBoundingClientRect();
              return {width:r.width,height:r.height,gap:p.right-r.right,paneHeight:p.height};
            }''')
            assert geometry['width'] == 760 and abs(geometry['gap']) <= 1, geometry
            assert 0 < geometry['height'] <= geometry['paneHeight'] + 1, geometry
            await screenshot('desktop-markdown')
            await page.locator('#sessionFileReaderClose').click()
            await expect(reader).to_be_hidden()
            await row('src').click()
            await row('main.ts').click()
            await expect(reader.locator('.cm-content')).to_contain_text('greeting')
            await expect(page.locator('#sessionFileWrapToggle')).to_have_attribute('aria-pressed','false')
            assert await reader.locator('.cm-scroller').evaluate('(el) => el.scrollWidth > el.clientWidth'), '长代码应能横向滚动'
            await reader.locator('.cm-scroller').evaluate('(el) => {el.scrollLeft=150; el.scrollTop=100;}')
            assert await reader.locator('.cm-scroller').evaluate('(el) => el.scrollLeft') > 0
            await page.locator('#sessionFileTree').evaluate('(el) => el.scrollTop=100')
            assert await reader.locator('.cm-scroller').evaluate('(el) => el.scrollTop') > 0
            await page.locator('#sessionFileWrapToggle').click()
            await expect(reader.locator('.cm-lineWrapping')).to_be_visible()
            await page.locator('#sessionFileSearchCode').click()
            await expect(reader.locator('.cm-search')).to_be_visible()
            await page.keyboard.press('Escape')
            await expect(reader.locator('.cm-search')).to_have_count(0)
            await expect(reader).to_be_visible()
            await page.locator('#sessionFileWrapToggle').click()
            await screenshot('desktop-code-wide')
            await page.locator('#sessionFileReaderClose').click()
            await expect(reader).to_be_hidden()
            await expect(row('main.ts')).to_be_focused()
            await expect(page.locator('#sessionFilePane')).to_be_visible()
            await row('src').click()
            await expect(reader).to_be_hidden()
            checks.append({'case':'同一浮窗进入阅读、返回原目录、代码横向滚动/换行/查找',**geometry})
            await row('photo.png').click()
            await expect(reader.locator('img')).to_be_visible()
            await expect(reader.locator('img')).to_have_js_property('naturalWidth', 1)
            await screenshot('desktop-image')
            for file in ['photo.png', 'archive.zip', 'empty.txt', 'src/main.ts']:
                if file == 'src/main.ts':
                    await row('src').click()
                if file != 'photo.png':
                    await row(file.split('/')[-1]).click()
                await expect(page.locator('#sessionFileDownload')).to_be_enabled()
                async with page.expect_download() as pending:
                    await page.locator('#sessionFileDownload').click()
                download = await pending.value
                destination = evidence / download.suggested_filename
                await download.save_as(destination)
                data = CONTENT[file]
                if isinstance(data, str):
                    data = data.encode()
                assert destination.read_bytes() == data
                checks.append('下载字节一致: ' + file)
                await page.locator('#sessionFileReaderClose').click()
            await row('huge.bin').click()
            await expect(reader).to_contain_text('此文件不提供预览')
            assert not any(r['path'].endswith('/files/content') and r['query'].get('path') == ['huge.bin'] for r in requests)
            await page.locator('#sessionFileReaderClose').click()
            await row('slow.txt').click()
            await asyncio.wait_for(slow_started.wait(), 5)
            await page.locator('#sessionFileReaderClose').click()
            await row('README.md').click()
            await expect(reader.locator('h1')).to_have_text('文件抽屉')
            slow_release.set()
            await page.wait_for_timeout(200)
            await expect(reader).not_to_contain_text('OLD RESPONSE')
            checks.append('大文件只提供下载；迟到内容不能覆盖新预览')
            await page.locator('#sessionFileReaderClose').click()
            await page.locator('#sessionFileSearchInput').fill('archive')
            await expect(row('archive.zip')).to_be_visible()
            await row('archive.zip').click()
            await expect(reader).to_contain_text('此文件不提供预览')
            await expect(page.locator('#sessionFilePreviewTitle')).to_have_text('archive.zip')
            await page.locator('#sessionFileReaderClose').click()
            await page.locator('#sessionFileSearchInput').fill('')
            await expect(reader).to_be_hidden()
            await page.locator('#sessionDrawerToggle').click()
            await expect(page.locator('#sessionFilePane')).to_be_hidden()
            await expect(page.locator('#sessionDrawer')).to_be_visible()
            await page.locator('#sessionFilesToggle').click()
            await row('README.md').click()
            await page.locator('#sessionFileReaderClose').click()
            await page.locator('[data-session-tab-id="two"]').click()
            await expect(page.locator('#sessionFilePane')).to_be_hidden()
            checks.append('搜索、详情互斥、切会话清理文件内容')
            for width, theme in [(1440, 'dark'), (1024, 'light'), (900, 'light'), (390, 'light'), (320, 'dark')]:
                await page.set_viewport_size({'width': width, 'height': 844})
                await page.evaluate('(theme) => {document.documentElement.dataset.themeMode=theme;}', theme)
                dock = page.locator('#sessionToolDockToggle')
                if await dock.is_visible() and await dock.get_attribute('aria-expanded') == 'false':
                    await dock.click()
                await page.locator('#sessionFilesToggle').click()
                await row('README.md').click()
                await expect(reader.locator('h1')).to_be_visible()
                await screenshot(f'{width}-{theme}-drawer')
                geometry = await page.evaluate('''() => {
                  const pane=document.querySelector('.session-tool-layer').getBoundingClientRect();
                  const body=document.getElementById('sessionFilePreviewBody');
                  const reader=document.getElementById('sessionFileReader').getBoundingClientRect();
                  const workbench=document.getElementById('sessionWorkbench').getBoundingClientRect();
                  return {left:pane.left,right:pane.right,width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,
                    contentOverflow:body.scrollWidth>body.clientWidth+1,readerWidth:reader.width,readerRight:reader.right,readerLeft:reader.left,workbenchWidth:workbench.width};
                }''')
                assert geometry['left'] >= -1 and geometry['right'] <= width+1 and not geometry['overflow'], geometry
                assert geometry['readerLeft'] >= -1 and geometry['readerRight'] <= width+1, geometry
                assert abs(geometry['readerWidth']-min(760, geometry['right']-geometry['left'])) <= 1, geometry
                assert abs(geometry['readerRight']-geometry['right']) <= 1, geometry
                await page.locator('#sessionFileReaderClose').focus()
                await page.keyboard.press('Escape')
                await expect(reader).to_be_hidden()
                await expect(page.locator('#sessionFilePane')).to_be_visible()
                await expect(row('README.md')).to_be_focused()
                await page.keyboard.press('Escape')
                await expect(page.locator('#sessionFilePane')).to_be_hidden()
                await expect(page.locator('#sessionFilesToggle')).to_be_focused()
                checks.append(f'{width}/{theme}阅读区边界、两级Escape关闭与焦点返回')
            # 单目录上限500项；相同预览状态的工具栏操作不重建树或阅读器。
            mode['many'] = True
            await page.set_viewport_size({'width': 1440, 'height': 900})
            started = time.monotonic()
            await page.locator('#sessionFilesToggle').click()
            await expect(page.locator('#sessionFileTree .session-file-row')).to_have_count(500)
            elapsed = round((time.monotonic()-started)*1000, 1)
            await row('README.md').click()
            await expect(reader.locator('h1')).to_be_visible()
            await page.evaluate("window.fixtureRow=document.querySelector('[data-file-path=\"README.md\"]');window.fixtureReader=document.getElementById('sessionFileReader')")
            await page.locator('#sessionFileMarkdownToggle').click()
            await expect(reader.locator('.cm-content')).to_be_visible()
            assert await page.evaluate("window.fixtureRow===document.querySelector('[data-file-path=\"README.md\"]') && window.fixtureReader===document.getElementById('sessionFileReader')")
            await page.keyboard.press('Escape')
            await expect(reader).to_be_hidden()
            await expect(row('README.md')).to_be_focused()
            await page.keyboard.press('ArrowRight')
            await expect(reader).to_be_visible()
            checks.append(f'500文件目录打开{elapsed}ms，节点复用、Esc 返回、方向键重开')
            assert not errors, errors
            assert not mutations, mutations
        finally:
            slow_release.set()
            await screenshot('final')
            report = {'checks': checks, 'errors': errors, 'unexpectedMutations': mutations, 'requests': requests, 'evidence': str(evidence)}
            (evidence / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
            print(json.dumps({k: v for k, v in report.items() if k != 'requests'}, ensure_ascii=False))
            await context.close()
            await browser.close()


if __name__ == '__main__':
    asyncio.run(main())
