// @vitest-environment jsdom
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { greetingAt, HomeGreeting } from '../src/client/HomeGreeting.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const at = (hour: number, second: number): Date => new Date(2026, 11, 10, hour, 30, second)

it.each([
  [0, 'greeting.night'], [4, 'greeting.night'],
  [5, 'greeting.morning'], [11, 'greeting.morning'],
  [12, 'greeting.afternoon'], [17, 'greeting.afternoon'],
  [18, 'greeting.evening'], [23, 'greeting.evening'],
])('greets by the hour at %i:30', (hour, greeting) => {
  expect(greetingAt(at(hour, 0))).toBe(greeting)
})

it('shows each line for any time of day equally often, and the line of the hour in half of the cases', () => {
  const counts: Record<string, number> = {}
  for (let second = 0; second < 60; second++) {
    const greeting = greetingAt(at(9, second))
    counts[greeting] = (counts[greeting] ?? 0) + 1
  }
  expect(counts).toEqual({ 'greeting.morning': 30, 'greeting.next': 10, 'greeting.dive': 10, 'greeting.seek': 10 })
})

it('replaces the default headline and keeps its line while the home stays open', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(at(20, 0))
  const home = () => <HomeGreeting t={makeTranslate(en)}><span>Default headline</span></HomeGreeting>
  const view = render(home())
  expect(view.container.textContent).toBe('Good evening, what are we building?')
  vi.setSystemTime(at(8, 3))
  view.rerender(home())
  expect(view.container.textContent).toBe('Good evening, what are we building?')
  cleanup()
  expect(render(home()).container.textContent).toBe('Where do we dive in?')
})
