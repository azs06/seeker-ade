// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { Providers } from '../src/client/Providers.tsx'
import { Mode } from '../src/client/Mode.tsx'
import en from '../locale/en.json'

afterEach(cleanup)

const pi = { provider: 'pi', name: 'Pi', command: 'pi-acp', args: [], enabled: true }
const view = { agents: [pi], builtins: [pi], primary: 'pi', deepseek: false, forced: false, revision: '1' }
async function show(discover: Parameters<typeof Providers>[0]['discover'] = async () => []) {
  const save = vi.fn(async () => view)
  render(<Providers discover={discover} t={makeTranslate(en.panel)} read={async () => view} save={save} />)
  await screen.findByText('Pi', { selector: 'strong' })
  return save
}

it('requires a default, falls back to native and restores a removed agent', async () => {
  const save = await show()
  fireEvent.click(screen.getByLabelText('Remove Pi'))
  expect(screen.getByRole('button', { name: 'Save changes' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('switch', { name: 'DeepSeek Harness' }))
  fireEvent.click(screen.getByText('Restore Pi'))
  fireEvent.click(screen.getByText('Save changes'))
  await screen.findByText('Changes saved')
  expect(save).toHaveBeenCalledWith({ agents: [pi], primary: 'deepseek-official', deepseek: true }, '1')
})

it('sends a custom command with a separate argument per line only on save', async () => {
  const save = await show()
  fireEvent.click(screen.getByText(/Add provider/u))
  for (const [label, value] of [['Display name', 'Local'], ['Provider ID', 'local'], ['ACP command', 'agent'], ['Arguments, one per line', 'acp\na b']] as const) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Save changes'))
  await screen.findByText('Changes saved')
  expect(save).toHaveBeenCalledWith({
    primary: 'pi', deepseek: false,
    agents: [pi, { provider: 'local', name: 'Local', command: 'agent', args: ['acp', 'a b'], enabled: true }],
  }, '1')
})

it('shows a read-only mode and follows the provider through a rapid switch back', () => {
  const sync = vi.fn(async () => true)
  const mode = (provider: string) => <Mode useRoute={(() => provider) as Parameters<typeof Mode>[0]['useRoute']} sync={sync} t={makeTranslate(en.panel)} />
  const { rerender } = render(mode('pi'))
  expect(screen.getByText('ADE')).toBeDefined()
  expect(screen.queryByRole('button')).toBeNull()
  rerender(mode('deepseek-official'))
  expect(screen.getByText('DeepSeek Harness')).toBeDefined()
  rerender(mode('codex'))
  expect(sync.mock.calls).toEqual([['ade'], ['standard'], ['ade']])
})

it('scans on demand and opens a new command for review before saving', async () => {
  const agent = { provider: 'kiro-cli', name: 'Kiro CLI', command: '/bin/kiro-cli', args: ['acp'], enabled: true }
  const discover = vi.fn(async () => [{ agent, path: agent.command }])
  const save = await show(discover)
  expect(discover).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Auto-discover'))
  await screen.findByText(agent.command)
  fireEvent.click(screen.getByText('Add provider'))
  expect(screen.getByDisplayValue(agent.command)).toBeDefined()
  expect(screen.getByDisplayValue('acp')).toBeDefined()
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Save changes'))
  await screen.findByText('Changes saved')
  expect(save).toHaveBeenCalledWith({ primary: 'pi', deepseek: false, agents: [pi, agent] }, '1')
})

it('keeps disabled agents disabled until explicitly enabled and handles a rescan', async () => {
  const discover = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([{ agent: pi, path: '/bin/pi' }])
  const save = await show(discover)
  fireEvent.click(screen.getByRole('switch', { name: 'Pi' }))
  fireEvent.click(screen.getByText('Auto-discover'))
  await screen.findByText(en.panel.noResults)
  fireEvent.click(screen.getByText('Auto-discover'))
  fireEvent.click(await screen.findByText('Enable'))
  expect(screen.getByText('Added')).toBeDefined()
  expect(screen.getAllByRole('switch', { name: 'Pi' })).toHaveLength(1)
  expect(save).not.toHaveBeenCalled()
})
