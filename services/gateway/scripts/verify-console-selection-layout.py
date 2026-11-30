"""用真实选择器模块验证长文本、悬浮勾选与窄屏布局；仅本地静态 fixture。"""
import asyncio
import json
import mimetypes
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright

ASSETS = Path(__file__).resolve().parents[1] / 'src/console-assets'
BASE = 'http://selection-layout.test'
LABEL = 'Claude Enterprise 超长模型名称 ExtendedContextWithoutSpaces20261029 / 完整描述需要自动换行'


async def main():
    evidence = Path(tempfile.mkdtemp(prefix='console-selection-layout-'))
    results, errors = [], []
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(
            executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE', '/usr/bin/google-chrome'),
            args=['--no-sandbox'])
        page = await browser.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))

        async def route_handler(route):
            path = urlsplit(route.request.url).path
            if path == '/':
                return await route.fulfill(content_type='text/html', body='''<!doctype html>
                  <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
                  <link rel="stylesheet" href="/console/console.css">
                  <link rel="stylesheet" href="/console/console-model-picker.css">
                  </head><body style="padding:16px">
                  <label style="display:block;width:96px"><select id="choice"></select></label>
                  <button id="model" style="margin-top:20px">选择模型</button>
                  <div id="picker" hidden></div></body></html>''')
            file = ASSETS / path.removeprefix('/console/')
            if path.startswith('/console/') and file.is_file():
                return await route.fulfill(body=file.read_bytes(), content_type=mimetypes.guess_type(file)[0] or 'application/octet-stream')
            await route.abort()

        await page.route('**/*', route_handler)
        try:
            for width, theme in [(320, 'light'), (390, 'dark'), (1440, 'light')]:
                await page.set_viewport_size({'width': width, 'height': 800})
                await page.emulate_media(color_scheme=theme)
                await page.goto(BASE)
                await page.evaluate('(theme) => document.documentElement.dataset.themeMode = theme', theme)
                await page.evaluate('''async label => {
                  const {enhanceSelects} = await import('/console/console-select.js');
                  const select = document.getElementById('choice');
                  select.add(new Option(label, 'long'));
                  select.add(new Option('另一项 Other option', 'other'));
                  enhanceSelects([select]);
                  const {createModelPicker} = await import('/console/console-model-picker.js');
                  window.fixturePicker = createModelPicker({
                    anchor: document.getElementById('model'), popover: document.getElementById('picker'),
                    getCatalog: () => [{providerConfigId:'fixture', label:'长 Provider Enterprise 专用配置名称',
                      models:[{id:'long',label},{id:'other',label:'另一项 Other option'}]}],
                    getSelection: () => ({providerConfigId:'fixture',modelId:'long'}), onSelect: () => {}
                  });
                }''', LABEL)
                for kind, trigger, option, label, check in [
                    ('select', '.themed-select-trigger', '.themed-select-option', '.themed-select-option-label', '.themed-select-check'),
                    ('model', '#model', '.console-model-picker-option', '.console-model-picker-label', '.console-model-picker-check'),
                ]:
                    await page.locator(trigger).click()
                    selected = page.locator(option + '[aria-selected="true"]')
                    await selected.wait_for(state='visible')
                    metrics = await selected.evaluate('''(row, selectors) => {
                      const text = row.querySelector(selectors.label), check = row.querySelector(selectors.check);
                      const before = text.getBoundingClientRect(), rowBefore = row.getBoundingClientRect();
                      const mark = check.getBoundingClientRect();
                      const range = document.createRange(); range.selectNodeContents(text);
                      const lines = [...range.getClientRects()];
                      const overlap = lines.some(r => r.left < mark.right && r.right > mark.left && r.top < mark.bottom && r.bottom > mark.top);
                      check.style.display='none';
                      const without = text.getBoundingClientRect();
                      check.style.display='';
                      return {width:before.width, withoutCheck:without.width, lines:lines.length,
                        overflow:text.scrollWidth > text.clientWidth + 1, overlap,
                        ellipsis:getComputedStyle(text).textOverflow,
                        rowLeft:rowBefore.left,rowRight:rowBefore.right,
                        contained:lines.every(r=>r.left >= rowBefore.left && r.right <= rowBefore.right + 1 && r.bottom <= rowBefore.bottom + 1),
                        absolute:getComputedStyle(check).position, viewport:innerWidth};
                    }''', {'label': label, 'check': check})
                    assert metrics['width'] == metrics['withoutCheck'], metrics
                    assert metrics['lines'] > 1 and not metrics['overflow'], metrics
                    assert not metrics['overlap'] and metrics['contained'], metrics
                    assert metrics['ellipsis'] != 'ellipsis' and metrics['absolute'] == 'absolute', metrics
                    assert metrics['rowLeft'] >= 0 and metrics['rowRight'] <= width, metrics
                    results.append({'viewportWidth': width, 'kind': kind, **metrics})
                    await page.screenshot(path=str(evidence / f'{kind}-{width}-{theme}.png'))
                    await page.keyboard.press('Escape')
            assert not errors, errors
        finally:
            await browser.close()
            report = {'results': results, 'errors': errors, 'evidence': str(evidence)}
            (evidence / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
            print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    asyncio.run(main())
