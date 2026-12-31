"""Silent, disconnected Edge smoke test. External dependency: Python Playwright."""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

page_file = Path(sys.argv[1]).resolve(strict=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='msedge', headless=True,
                                args=['--mute-audio', '--disable-background-networking'])
    page = browser.new_page(offline=True)
    page.set_default_timeout(4000)
    errors, outgoing = [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('request', lambda req: outgoing.append(req.url) if req.url.startswith('http') else None)
    page.goto(page_file.as_uri())
    # Poll using DevTools, not an eval-dependent script on the CSP-protected page.
    for attempt in range(100):
        if page.evaluate('Object.values(songs).filter(x=>x.model).length===3'):
            break
        page.wait_for_timeout(100)
    assert page.evaluate('Object.values(songs).map(s=>s.duration)') == [12, 12, 10]
    assert page.evaluate('Object.values(songs).every(s=>s.model?.bytes>0 && s.pitch)')
    assert not page.evaluate('!!ctx || playing')
    page.click('[data-song=executing]')
    for w in [320, 375, 480, 700, 768, 850, 960, 1024, 1280]:
        page.set_viewport_size({'width':w,'height':740})
        extra = page.evaluate('Array.from(document.querySelectorAll("body,section,label,button,.row")).filter(b=>b.scrollWidth>b.clientWidth+1).map(b=>b.className)')
        assert not extra, (w,extra)
    print('PASS: offline decode and analysis, no autoplay, responsive 320..1280px')
    page.click('#play')
    for track in ['thinking','executing','waiting']:
        page.click(f'[data-song={track}]')
        for version in ['original','pure','hybrid']:
            before = page.evaluate('position()')
            page.click(f'[data-mode={version}]')
            page.wait_for_timeout(480)
            pos, peak, current, alive = page.evaluate('[position(),Math.max(...samples),mode,playing]')
            assert current == version and alive and peak > .0001 and .1 < pos-before < 1.8, (track,version,pos,peak,before)
            print(f'PASS: {track} {version} peak={peak:.4f}, playhead +{pos-before:.2f}s')
    assert page.evaluate('rate < 1')
    for layer in ['bass','body','air','attack']:
        page.uncheck('#on-'+layer)
    page.wait_for_timeout(800)
    assert page.evaluate('Math.max(...samples)<.0001')
    page.click('#reset')
    page.click('[data-song=thinking]')
    page.focus('#tps')
    page.keyboard.press('End')
    page.wait_for_timeout(1700)
    assert page.evaluate('rate>1.003 && rate<=1.08 && Math.max(...samples)>.0001')
    page.uncheck('#adaptive')
    assert page.evaluate('rate===1')
    page.evaluate('''() => {const seek=document.querySelector('#seek'); seek.value=980; seek.dispatchEvent(new Event('change'));}''')
    page.wait_for_timeout(700)
    assert page.evaluate('position()<1.5 && Math.max(...samples)>.0001')
    if not page.evaluate('prepare'):
        assert page.evaluate('Number.isFinite(voice.getLoad())')
    page.click('[data-mode=original]')
    page.evaluate('''() => {const seek=document.querySelector('#seek'); seek.value=980; seek.dispatchEvent(new Event('change'));}''')
    page.wait_for_timeout(700)
    assert page.evaluate('position()<1.5 && Math.max(...samples)>.0001')
    page.click('#play')
    before = page.evaluate('position()')
    page.wait_for_timeout(100)
    assert page.evaluate('!playing && position()') == before
    page.click('#restart')
    assert page.evaluate('position()===0')
    print('PASS: layer mutes, reset, TPS and fixed rates, pause & restart, AudioWorklet:',page.evaluate('prepare'))
    browser.close()
    assert not errors and not outgoing, (errors,outgoing)
