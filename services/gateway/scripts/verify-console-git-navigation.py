"""隔离网络验收 Git 浮窗：分支、滚动分页、提交文件和差异阅读。"""
import argparse
import asyncio
import json
import mimetypes
import re
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.async_api import async_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'src/console-assets'
STAMP = '2026-11-05T08:00:00Z'
HASH = 'a' * 40
SESSION = dict(id='source', provider='codex', providerConfigId='codex-test', sessionType='development',
    status='completed', canResume=True, displayName='Git 工作区', title='Git 工作区', prompt='检查代码',
    latestPrompt='检查代码', workspacePath='/projects/demo', command='codex', args=[], providerSessionId='thread-test',
    createdAt=STAMP, lastUpdatedAt=STAMP)

async def scenario(browser, output, width, mode):
    context = await browser.new_context(viewport={'width': width, 'height': 1000}, reduced_motion='reduce')
    context.set_default_timeout(10000)
    await context.add_init_script("localStorage.setItem('rcodexConsoleToken:'+location.origin,'test-only');sessionStorage.setItem('rcodexConsoleView','sessions');sessionStorage.setItem('rcodexConsoleSessionTabs',JSON.stringify({order:['source'],activeId:'source'}));")
    await context.route_web_socket('**/*', lambda ws: ws.on_message(lambda msg: None))
    calls, errors, writes = [], [], []
    branch = 'main'
    fail_switch = True
    files = [dict(path=f'src/features/module-{i:04}.ts', indexStatus=' ', worktreeStatus='M') for i in range(2505)]
    commits = [dict(hash=f'{i:040x}', shortHash=f'{i:07x}', subject=f'完善模块 {i} 的配置行为', author='Developer', committedAt=STAMP) for i in range(1, 26)]
    async def handler(route):
        nonlocal branch, fail_switch
        req = route.request
        url = urlsplit(req.url)
        assert url.netloc == 'console-git.test', req.url
        path, query = url.path, parse_qs(url.query)
        if path == '/console' or path.startswith('/console/'):
            name = 'index.html' if path == '/console' else path.removeprefix('/console/')
            target = ASSETS / name
            if not target.is_file(): target = ROOT / 'dist/console-assets' / name
            assert target.is_file(), name
            return await route.fulfill(path=str(target), content_type=mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
        calls.append((path, query))
        if path == '/filesystem/workspace/git-switch':
            body = req.post_data_json
            writes.append(body)
            assert req.method == 'POST' and body['workspacePath'] == '/projects/demo'
            if fail_switch:
                fail_switch = False
                return await route.fulfill(status=409, json={'error': 'workspace_git_switch_conflict', 'message': '本地改动可能被覆盖，请先处理。'})
            branch = body['ref'].removeprefix('refs/heads/')
            return await route.fulfill(json={'branch': branch})
        assert req.method == 'GET', (path, req.method)
        payload = {}
        if path == '/console-api/summary':
            payload = {'gateway': {'version': '1.5.35', 'timestamp': STAMP}, 'workspaces': [],
                'models': {'providers': [{'provider': 'codex', 'providerConfigId': 'codex-test', 'label': 'Codex', 'enabled': True,
                    'models': [{'id': 'gpt-test', 'label': 'GPT Test'}]}]}, 'usage': {}, 'diagnostics': [], 'approvals': []}
        elif path == '/sessions': payload = {'items': [SESSION], 'hasMore': False, 'summary': {'totalCount': 1}}
        elif path == '/sessions/source': payload = {'session': SESSION}
        elif path == '/sessions/source/workbench': payload = {'session': SESSION, 'events': {'events': [], 'hasMore': False}, 'approvals': [], 'inputRequests': []}
        elif path == '/sessions/source/timeline': payload = {'items': [], 'hasMore': False, 'latestSequence': 0}
        elif path == '/filesystem/workspace/git-status':
            offset = int(query.get('offset', ['0'])[0])
            payload = dict(state='repository', repositoryRoot='/projects/demo', branch=branch, detached=False,
                commit={'hash': HASH, 'shortHash': HASH[:7], 'subject': '整理工作区'}, snapshotId='snapshot-' + branch,
                counts={'staged': 0, 'unstaged': len(files), 'untracked': 0}, entries=files[offset:offset+50],
                sampledAt=STAMP, hasMore=offset+50<len(files), nextOffset=offset+50, truncated=False)
        elif path == '/filesystem/workspace/git-history':
            offset = int(query.get('cursor', ['0'])[0]); limit = int(query.get('limit', ['10'])[0])
            payload = dict(state='repository', entries=commits[offset:offset+limit], snapshotHead=HASH,
                hasMore=offset+limit<len(commits), nextCursor=str(offset+limit), truncated=False)
        elif path == '/filesystem/workspace/git-branches':
            entries = [dict(name=name, ref='refs/heads/'+name, remote=False, current=name==branch, occupied=False)
                for name in ['main', 'feature/compact-git', 'fix/provider-select']]
            entries = [e for e in entries if query.get('query', [''])[0] in e['name']]
            payload = {'entries': entries, 'hasMore': False, 'nextOffset': len(entries)}
        elif path == '/filesystem/workspace/git-commit-files':
            offset = int(query.get('offset', ['0'])[0])
            entries = [dict(path=f'src/commit/file-{i:03}.ts', status='M') for i in range(125)]
            payload = {'entries': entries[offset:offset+50], 'hasMore': offset+50<125, 'nextOffset': offset+50, 'total': 125}
        elif path == '/filesystem/workspace/git-diff':
            cursor = int(query.get('cursor', ['0'])[0])
            content = 'diff --git a/example.ts b/example.ts\n--- a/example.ts\n+++ b/example.ts\n@@ -1,2 +1,2 @@\n-old value\n+new value\n context\n'
            payload = {'path': query['path'][0], 'diff': content, 'cursor': cursor, 'nextCursor': 300 if cursor==0 else None,
                'maxLines': 300, 'totalLines': 560, 'snapshotId': 'diff-stable', 'binary': False, 'oldLineStart': 1, 'newLineStart': 1}
        await route.fulfill(json=payload)
    await context.route('**/*', handler)
    page = await context.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    await page.goto('http://console-git.test/console')
    await expect(page.locator('#sessionTabs .active .session-tab-label')).to_have_text('Git 工作区')
    if await page.locator('#sessionToolDockToggle').is_visible():
        await page.locator('#sessionToolDockToggle').click()
    await page.evaluate('(mode)=>Object.assign(document.documentElement.dataset,{theme:"professional",themeMode:mode,resolvedTheme:mode})', mode)
    await page.locator('#sessionPromptInput').fill('保留这段未发送草稿')
    await page.locator('#sessionGitToggle').click()
    await expect(page.locator('#sessionGitFilesContent .session-git-file-button')).to_have_count(50)
    assert not [x for x in calls if x[0].endswith(('git-branches', 'git-commit-files', 'git-diff'))]
    assert not await page.get_by_text('仅展示部分数据，请在本机查看完整结果。', exact=True).count()
    await page.locator('.session-git-branch').click()
    await page.locator('.workspace-git-branch-search').fill('compact')
    row = page.locator('.workspace-git-branch-option').filter(has_text='feature/compact-git')
    await expect(row).to_have_count(1)
    await row.click()
    await expect(page.locator('.workspace-git-branches')).to_contain_text('本地改动可能被覆盖')
    await expect(page.locator('.session-git-branch')).to_contain_text('main')
    await row.click()
    await expect(page.locator('.session-git-branch')).to_contain_text('feature/compact-git')
    await expect(page.locator('.workspace-git-branches')).to_be_hidden()
    listing = page.locator('#sessionGitFilesList')
    await listing.hover()
    await page.mouse.wheel(0, 3000)
    await expect(page.locator('#sessionGitFilesContent .session-git-file-button')).to_have_count(100)
    if width == 1440 and mode == 'light':
        # 用真实滚动意图逐页追加，越过旧的2000条硬上限。
        for count in range(150, 2150, 50):
            await listing.hover()
            await page.mouse.wheel(0, 4000)
            await expect(page.locator('#sessionGitFilesContent .session-git-file-button')).to_have_count(count)
    await page.locator('#sessionGitHistoryTab').click()
    await page.locator('.workspace-git-commit-summary').first.click()
    commit_files = page.locator('.workspace-git-commit-files').first
    await expect(commit_files.locator('button')).to_have_count(50)
    await commit_files.hover(); await page.mouse.wheel(0, 3000)
    await expect(commit_files.locator('button')).to_have_count(100)
    await commit_files.locator('button').first.click()
    await expect(page.locator('.workspace-git-diff')).to_be_visible()
    await expect(page.locator('.workspace-git-diff-title')).to_have_text('file-000.ts')
    await expect(page.locator('.workspace-git-diff .cm-editor')).to_have_count(1)
    await page.locator('.workspace-git-diff').get_by_role('button', name='并排', exact=True).click()
    await expect(page.locator('.workspace-git-diff .cm-editor')).to_have_count(2)
    # 独立 diff 容器必须继承当前主题，避免深色页面里出现白色代码区。
    reader_colors = await page.locator('.workspace-git-diff .cm-editor').first.evaluate('(node)=>({bg:getComputedStyle(node).backgroundColor,fg:getComputedStyle(node).color,panel:getComputedStyle(node.closest(".workspace-git-diff")).backgroundColor})')
    assert reader_colors['bg'] == reader_colors['panel'], reader_colors
    if mode == 'dark': assert reader_colors['bg'] != 'rgb(255, 255, 255)', reader_colors
    diff_rect = await page.locator('.workspace-git-diff').bounding_box()
    host_rect = await page.locator('.session-tool-layer').bounding_box()
    assert abs(diff_rect['width']-min(760, host_rect['width'])) <= 1, diff_rect
    await page.screenshot(path=str(output/f'git-{width}-{mode}.png'), full_page=True)
    await page.locator('.workspace-git-diff').get_by_role('button', name='下一页', exact=True).click()
    await expect(page.locator('.workspace-git-diff-footer')).to_contain_text('301–560')
    await page.locator('.workspace-git-diff').get_by_role('button', name='上一页', exact=True).click()
    await expect(page.locator('.workspace-git-diff-footer')).to_contain_text('1–300')
    await page.locator('.workspace-git-diff').get_by_role('button', name='返回会话', exact=True).click()
    await expect(page.locator('#sessionPromptInput')).to_have_value('保留这段未发送草稿')
    await expect(page.locator('.workspace-git-commit-details').first).to_have_attribute('open', '')
    await page.locator('#sessionGitFilesTab').click()
    async with page.expect_response(lambda response: '/git-diff?' in response.url and 'group=unstaged' in response.url):
        await page.locator('#sessionGitFilesContent .session-git-file-button').first.click()
    await expect(page.locator('.workspace-git-diff')).to_be_visible()
    assert [x for x in calls if x[0].endswith('git-diff')][-1][1].get('group') == ['unstaged']
    await page.keyboard.press('Escape')
    await expect(page.locator('.workspace-git-diff')).to_be_hidden()
    assert not errors, errors
    report = {'width': width, 'mode': mode, 'gitRequests': len([x for x in calls if '/git-' in x[0]]),
        'switches': len(writes), 'errors': errors, 'loadedFiles': await page.locator('#sessionGitFilesContent .session-git-file-button').count()}
    await context.close()
    return report

async def main(output):
    output.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--no-sandbox'])
        results = []
        for width, mode in [(1440, 'light'), (1440, 'dark'), (390, 'light'), (390, 'dark'), (320, 'dark')]:
            results.append(await scenario(browser, output, width, mode))
        await browser.close()
    (output/'report.json').write_text(json.dumps(results, ensure_ascii=False, indent=2))
    print(json.dumps({'scenarios': len(results), 'errors': []}))
if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('--output', type=Path, required=True)
    asyncio.run(main(parser.parse_args().output))
