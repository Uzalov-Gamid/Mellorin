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
    }))
    let revision = 0
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        transformCallback: () => 1,
        async invoke(
          command: string,
          args: { handler?: number; id?: string; model?: string; prompt?: string; apiKey?: string } = {},
        ) {
          if (command === 'account_status') return { phase: 'active', email: 'local@example.org' }
          if (command === 'read_calendar') return { revision: 0, rows: [] }
          if (command === 'commit_calendar') return ++revision
          if (command === 'take_task_links') return []
          if (command === 'plugin:event|listen') return args.handler
          if (command === 'agents_status') return structuredClone(agents)
          if (command === 'mail_status') return { supported: true, accounts: [] }
          const agent = agents.find((a) => a.id === args.id)
          if (!agent) return
          if (command === 'agent_check_cli') return
          if (command === 'agent_connect') {
            if (agent.id === 'claude') throw 'agent-install'
            if (agent.id === 'openai' && args.apiKey !== 'fake-test-only') throw 'agent-key'
            agent.connected = true
            agent.model = args.model ?? ''
          }
          if (command === 'agent_disconnect') agent.connected = false
          if (command === 'agent_ask' && agent.connected) {
            if (args.prompt === 'Ping') return 'Prompt only'
            const sent = JSON.parse(args.prompt!)
            if (!sent.untrustedReference.day) throw 'agent-network'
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
