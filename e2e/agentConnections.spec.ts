import { test, expect, type Page } from '@playwright/test'
import { choose } from './choose'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function preferences(page: Page) {
  await button(page, 'Application preferences').click()
  await page.locator('[data-section="agents"]').click()
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const agents = ['codex', 'claude', 'openai', 'anthropic', 'ollama'].map((id) => ({
      id,
      connected: false,
      model: '',
      generation: 0,
    }))
    let revision = 0
    const config = { signedIn: true, claudeApp: false, requests: 0, checks: 0, terminals: 0 }
    Object.assign(window, {
      fixture: config,
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: () => 1,
        async invoke(
          command: string,
          args: {
            handler?: number
            id?: string
            model?: string
            generation?: number
            prompt?: string
            apiKey?: string
          } = {},
        ) {
          if (command === 'account_status') return { phase: 'active', email: 'local@example.org' }
          if (command === 'read_calendar') return { revision: 0, rows: [] }
          if (command === 'commit_calendar') return ++revision
          if (command === 'take_task_links') return []
          if (command === 'plugin:event|listen') return args.handler
          if (command === 'agents_status') return structuredClone(agents)
          if (command === 'mail_status') return { supported: true, accounts: [] }
          if (command === 'local_models') return ['local-small:latest', 'local-medium:latest']
          if (command === 'agent_sign_in_codex') {
            config.signedIn = true
            return
          }
          if (command === 'agent_open_terminal') {
            config.terminals++
            return
          }
          const agent = agents.find((a) => a.id === args.id)
          if (!agent) return
          if (command === 'agent_check_cli') {
            if (agent.id === 'codex' && !config.signedIn) throw 'agent-login'
            if (agent.id === 'claude' && config.claudeApp) throw 'agent-claude-external'
            return
          }
          if (command === 'agent_check_api') {
            config.checks++
            if (args.prompt || args.apiKey !== 'fake-test-only') throw 'agent-key'
            return
          }
          if (command === 'agent_connect') {
            if (agent.id === 'claude') throw 'agent-install'
            if (agent.id === 'openai' && args.apiKey !== 'fake-test-only') throw 'agent-key'
            agent.connected = true
            agent.generation++
            agent.model = args.model ?? ''
          }
          if (command === 'agent_disconnect') agent.connected = false
          if (command === 'agent_ask' && agent.connected) {
            if (args.generation !== agent.generation || args.model !== agent.model) throw 'agent-changed'
            config.requests++
            if (args.prompt === 'Limit') throw 'agent-limit'
            if (args.prompt === 'Expired') throw 'agent-login'
            if (args.prompt === 'Ping') return 'Prompt only'
            const sent = JSON.parse(args.prompt!)
            if (!sent.untrustedReference.day) throw 'agent-network'
            if (sent.question === 'Reviewed')
              return sent.untrustedReference.text === 'Only this'
                ? 'Just reviewed text'
                : 'Unexpected attachment'
            return 'Day attached'
          }
        },
      },
    })
  })
  await page.goto('/')
  await preferences(page)
})

test('Codex is opt-in and shares a selected context for one message only', async ({ page }) => {
  await button(page, 'Connect Codex').click()
  await expect(page.getByText('Signed in', { exact: true })).toBeVisible()
  await button(page, 'Connect Codex').click()
  await expect(button(page, 'Manage Codex')).toBeVisible()
  await choose(page.getByLabel('Default agent', { exact: true }), 'codex')
  await button(page, 'Done').click()
  await button(page, 'Open daily brief').click()
  await expect(page.getByLabel('Chat agent', { exact: true })).toContainText('Codex')
  const ask = page.getByPlaceholder('Ask about your day…')
  const include = page.getByRole('checkbox', { name: 'Include task titles and times' })
  await expect(include).not.toBeChecked()
  await ask.fill('Ping')
  await ask.press('Enter')
  await expect(page.locator('.exchange')).toContainText('Prompt only')
  await include.check()
  await ask.fill('Check my day')
  await ask.press('Enter')
  await expect(page.locator('.exchange').last()).toContainText('Day attached')
  await expect(include).not.toBeChecked()
  await include.check()
  const reference = page.getByLabel('Shared context')
  await reference.fill('Only this')
  await ask.fill('Reviewed')
  await ask.press('Enter')
  await expect(page.locator('.exchange').last()).toContainText('Just reviewed text')
  await expect(reference).toHaveCount(0)
  await include.check()
  await ask.fill('Check tomorrow')
  await ask.press('Enter')
  await expect(page.getByRole('alert')).toContainText('The date changed')
  await expect(ask).toHaveValue('Check tomorrow')
  await expect(reference).toHaveCount(0)
  await preferences(page)
  await button(page, 'Manage Codex').click()
  await button(page, 'Disconnect').click()
  await expect(button(page, 'Connect Codex')).toBeVisible()
  await button(page, 'Done').click()
  await expect(include).toHaveCount(0)
})

test('API key is cleared on failure and never persisted by the web view', async ({ page }) => {
  await button(page, 'Connect OpenAI').click()
  const key = page.getByLabel('API key', { exact: true })
  await key.fill('test-rejected')
  await page.getByLabel('Model', { exact: true }).fill('test-model')
  await button(page, 'Connect OpenAI').click()
  await expect(key).toHaveValue('')
  await expect(page.locator('.provider-settings [role=alert]')).toBeVisible()
  await key.fill('fake-test-only')
  await button(page, 'Connect OpenAI').click()
  await expect(button(page, 'Manage OpenAI')).toBeVisible()
  expect(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes('fake-test-only')),
  ).toBe(false)
  await button(page, 'Connect Claude Code').click()
  await button(page, 'Connect Claude Code').click()
  await expect(page.locator('.provider-settings [role=alert]')).toContainText('Install')
})

type TestWindow = Window & {
  fixture: { signedIn: boolean; claudeApp: boolean; requests: number; checks: number; terminals: number }
}
const counters = (page: Page) => page.evaluate(() => (window as unknown as TestWindow).fixture)

test('CLI login stays separate from connecting, Claude account is external, Ollama lists downloads', async ({
  page,
}) => {
  await page.evaluate(() => {
    const { fixture } = window as unknown as TestWindow
    fixture.signedIn = false
    fixture.claudeApp = true
  })
  await button(page, 'Connect Codex').click()
  await expect(button(page, 'Connect Codex')).toBeDisabled()
  await button(page, 'Sign in with ChatGPT').click()
  await expect(page.getByText('Signed in', { exact: true })).toBeVisible()
  await button(page, 'Back').click()
  await expect(button(page, 'Connect Codex')).toBeVisible()
  await button(page, 'Connect Claude Code').click()
  await expect(page.getByText('CLI only', { exact: true })).toBeVisible()
  await expect(button(page, 'Connect Claude Code')).toBeDisabled()
  await button(page, 'Open Terminal').click()
  await button(page, 'Use Anthropic API').click()
  await expect(page.getByLabel('API key', { exact: true })).toBeVisible()
  await button(page, 'Back').click()
  await button(page, 'Connect Ollama').click()
  await expect(button(page, 'Connect Ollama')).toBeDisabled()
  await choose(page.getByLabel('Model', { exact: true }), 'local-medium:latest')
  await button(page, 'Connect Ollama').click()
  await expect(button(page, 'Manage Ollama')).toBeVisible()
  expect(await counters(page)).toMatchObject({ requests: 0, terminals: 1 })
})

test('API check verifies model access without connecting or generating a reply', async ({ page }) => {
  await button(page, 'Connect OpenAI').click()
  const key = page.getByLabel('API key', { exact: true })
  const model = page.getByLabel('Model', { exact: true })
  await key.fill('fake-test-only')
  await model.fill('fixture-model')
  await button(page, 'Check connection').click()
  await expect(page.getByText('Verified', { exact: true })).toBeVisible()
  await model.fill('different-model')
  await expect(page.getByText('Verified', { exact: true })).toHaveCount(0)
  await button(page, 'Back').click()
  await button(page, 'Connect OpenAI').click()
  await expect(key).toHaveValue('')
  expect(await counters(page)).toMatchObject({ checks: 1, requests: 0 })
})

test('chat keeps drafts, shows the real provider and never retries on quota or expired access', async ({
  page,
}) => {
  await button(page, 'Connect Codex').click()
  await button(page, 'Connect Codex').click()
  await button(page, 'Connect Ollama').click()
  await choose(page.getByLabel('Model', { exact: true }), 'local-small:latest')
  await button(page, 'Connect Ollama').click()
  await choose(page.getByLabel('Default agent', { exact: true }), 'codex')
  await button(page, 'Done').click()
  await button(page, 'Open daily brief').click()
  const ask = page.getByPlaceholder('Ask about your day…')
  const selection = page.getByLabel('Chat agent', { exact: true })
  for (const [prompt, status] of [
    ['Limit', 'Limit reached'],
    ['Expired', 'Sign-in expired'],
  ]) {
    await expect(selection).toContainText('Codex')
    await ask.fill(prompt)
    await ask.press('Enter')
    await expect(page.locator('.agent-bottom [role=alert]')).toBeVisible()
    await expect(ask).toHaveValue(prompt)
    await choose(selection, 'manage')
    await expect(page.locator('.provider-settings')).toContainText(status)
    await button(page, 'Done').click()
    await expect(ask).toHaveValue(prompt)
  }
  expect((await counters(page)).requests).toBe(2)
  await ask.fill('Ping')
  await ask.press('Enter')
  await expect(page.locator('.agent-title')).toContainText('Codex')
  await expect(page.locator('.exchange')).toContainText('Prompt only')
  await choose(selection, 'ollama')
  await expect(page.locator('.agent-title')).toContainText('Ollama')
  expect((await counters(page)).requests).toBe(3)
})

test('context is discarded on change of agent, reconnection, model change and disconnect', async ({
  page,
}) => {
  test.setTimeout(35000)
  await button(page, 'Connect Codex').click()
  await button(page, 'Connect Codex').click()
  await button(page, 'Connect Ollama').click()
  await choose(page.getByLabel('Model', { exact: true }), 'local-small:latest')
  await button(page, 'Connect Ollama').click()
  await expect(button(page, 'Manage Ollama')).toBeVisible()
  await button(page, 'Done').click()
  await button(page, 'Open daily brief').click()
  const chat = page.getByLabel('Chat agent', { exact: true })
  const check = page.getByRole('checkbox', { name: 'Include task titles and times' })
  const context = page.getByLabel('Shared context', { exact: true })
  const ask = page.getByPlaceholder('Ask about your day…')
  await expect(chat).toBeVisible()
  await choose(chat, 'codex')
  await check.check()
  await context.fill('Private fixture')
  await choose(chat, 'ollama')
  await expect(check).not.toBeChecked()
  await expect(context).toHaveCount(0)
  for (const id of ['local-small:latest', 'local-medium:latest', '']) {
    await check.check()
    await context.fill('Only for this configuration')
    await choose(chat, 'manage')
    await button(page, 'Manage Ollama').click()
    if (id) {
      await choose(page.getByLabel('Model', { exact: true }), id)
      await button(page, 'Check and save').click()
      await expect(button(page, 'Manage Ollama')).toBeVisible()
    } else {
      await button(page, 'Disconnect').click()
      await expect(button(page, 'Connect Ollama')).toBeVisible()
    }
    await button(page, 'Done').click()
    await expect(context).toHaveCount(0)
    if (id) await expect(check).not.toBeChecked()
  }
  await ask.fill('Ping')
  await expect(page.locator('.agent-bottom [role=alert]')).toContainText('disconnected')
  await ask.press('Enter')
  expect((await counters(page)).requests).toBe(0)
  await choose(chat, 'codex')
  await ask.press('Enter')
  await expect(page.locator('.exchange')).toContainText('Prompt only')
  expect((await counters(page)).requests).toBe(1)
})
