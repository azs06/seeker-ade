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
async function show() {
  const save = vi.fn(async () => view)
  render(<Providers t={makeTranslate(en.panel)} read={async () => view} save={save} />)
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
