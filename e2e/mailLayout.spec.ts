import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
const letter = `<!doctype html><html><head>
<style>
@import "https://example.net/style.css";
h1{font-size:30px;color:#13162b}
@media (max-width: 470px) {h1{font-size:21px}}
@keyframes pulse{from{opacity:0.6} to{opacity:1}}
.badge{animation:pulse 2s infinite}
</style></head>
<body style="padding:0;margin:0;background-color:#eee;height:100% !important;width:100% !important">
<div style="display:none">Inbox preview only.</div>
<table height="100%" align="center" width="600" cellspacing="0" cellpadding="0" bgcolor="#c7f7e6">
<tr><td style="padding:16px;background:#4255ff;color:white;font-size:26px"><strong>Example</strong></td></tr>
<tr><td align="center"><img class="illustration" alt="Cover" src="https://cdn.example.org/show.gif" width="600">
<h1>Совет по учёбе!</h1>
<p>Материалы для следующего теста</p>
<a style="display:inline-block;background-color:#4255ff;color:white;border-radius:20px;padding:12px 20px" href="https://example.org/study?ref=short">Открыть материалы</a>
<p><img class="badge" src="cid:local" alt="Badge"> <img src="https://cdn.example.org/show.gif" alt="Another" width="60"></p>
</td></tr></table>
<img height="1" src="https://tracker.example.net/pixel">
<form><input><button>File</button></form>
<script>parent.document.title="Untrusted"</script>
<iframe src="https://example.org/frame"></iframe>
</body></html>`
test('letter keeps typography, images, animation and links only in an isolated reader', async ({
  page,
  baseURL,
}) => {
  const paths: string[] = []
  await page.route('**/*', async (r) => {
    if (new URL(r.request().url()).origin !== new URL(baseURL!).origin) {
      paths.push(r.request().url())
      await r.abort()
      return
    }
    if (r.request().resourceType() === 'document') {
      const response = await r.fetch()
      await r.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': config.app.security.devCsp },
      })
    } else await r.continue()
  })
  await page.addInitScript(
    ({ html, gif }) => {
      const account = { id: 'google-mail', email: 'demo@example.org', provider: 'google' }
      const calls: string[] = []
      Object.assign(window, {
        isTauri: true,
        mailCalls: calls,
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: 'main' } },
          transformCallback: () => 1,
          async invoke(name: string, args: { handler?: number; url?: string } = {}) {
            if (name === 'account_status') return { phase: 'legacy' }
            if (name === 'read_calendar') return { revision: 0, rows: [] }
            if (name === 'commit_calendar') return 1
            if (name === 'take_task_links') return []
            if (name === 'plugin:event|listen') return args.handler
            if (name === 'mail_status')
              return { supported: true, google: true, microsoft: false, accounts: [account] }
            if (name === 'mail_inbox')
              return {
                messages: [
                  {
                    id: 'sample1',
                    accountId: account.id,
                    from: 'news@example.org',
                    fromName: 'Newsletter',
                    subject: 'Study tips',
                    body: 'Read more https://example.org/' + 'x'.repeat(220),
                    date: Date.now(),
                    unread: true,
                    html,
                    inlineImages: [{ cid: 'local', src: gif }],
                  },
                ],
                readOnly: false,
              }
            if (name === 'mail_fetch_image') {
              calls.push('image ' + args.url)
              return gif
            }
            if (name === 'mail_open_link') calls.push('visit ' + args.url)
          },
        },
      })
    },
    { html: letter, gif },
  )
  const calls = () => page.evaluate(() => Reflect.get(window, 'mailCalls'))
  const btn = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await btn('Open mail').click()
  await btn('Refresh inbox').click()
  await page.locator('.mail-item').filter({ hasText: 'Study tips' }).click()
  const frame = page.frameLocator('.mail-frame iframe')
  await expect(frame.locator('h1')).toHaveText('Совет по учёбе!')
  await expect(frame.locator('h1')).toHaveCSS('color', 'rgb(19, 22, 43)')
  await expect(frame.locator('.badge')).toHaveCSS('animation-name', 'pulse')
  await expect(frame.locator('.badge')).toHaveJSProperty('naturalWidth', 1)
  await expect(frame.locator('script,form,iframe,input,button,[href],[srcset]')).toHaveCount(0)
  await expect(frame.locator('div').first()).toBeHidden()
  await expect(btn('Show images')).toHaveCount(0)
  await expect(frame.locator('.illustration')).toHaveJSProperty('naturalWidth', 1)
  const stableHeight = async () => {
    const sample = await page.locator('.mail-frame').evaluate(async (box) => {
      const heights: number[] = []
      for (let i = 0; i < 24; i++) {
        await new Promise(requestAnimationFrame)
        heights.push(box.clientHeight)
      }
      return heights.slice(-16)
    })
    expect(Math.max(...sample) - Math.min(...sample)).toBeLessThanOrEqual(1)
    return sample.at(-1)!
  }
  const full = await stableHeight()
  expect(full).toBeLessThan(1400)
  expect(await calls()).toEqual(['image https://cdn.example.org/show.gif'])
  await expect(frame.locator('table tr:first-child td')).toHaveCSS(
    'background-color',
    'rgb(66, 85, 255)',
  )
  await page.getByRole('link', { name: 'Открыть материалы' }).click()
  expect(await calls()).toEqual([
    'image https://cdn.example.org/show.gif',
    'visit https://example.org/study?ref=short',
  ])
  await page.setViewportSize({ width: 405, height: 760 })
  await expect(frame.locator('h1')).toHaveCSS('font-size', '21px')
  await expect
    .poll(() => page.locator('.mail-frame').evaluate((e) => e.clientHeight))
    .toBeGreaterThan(300)
  expect(
    await page
      .locator('.mail-scroll')
      .last()
      .evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThan(2)
  expect(await stableHeight()).toBeLessThan(full)
  await page.setViewportSize({ width: 1400, height: 840 })
  await stableHeight()
  await page.setViewportSize({ width: 405, height: 760 })
  await stableHeight()
  await btn('Plain text').click()
  await expect(page.locator('.mail-text-link')).toHaveText('example.org')
  await btn('Original layout').click()
  await expect(frame.locator('h1')).toBeVisible()
  await expect(btn('Show images')).toHaveCount(0)
  await expect(frame.locator('.illustration')).toHaveJSProperty('naturalWidth', 1)
  await page.getByRole('link', { name: 'Открыть материалы' }).press('Enter')
  await expect.poll(calls).toHaveLength(3)
  expect(paths).toEqual([])
})
