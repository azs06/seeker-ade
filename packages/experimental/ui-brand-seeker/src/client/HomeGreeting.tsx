/** Seeker ADE's greeting in place of the default blank-home headline. */
import { useState } from 'react'
import type { HocShare, PropsLocale, SlotMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { BrandKey, NS } from './locales.ts'
import css from './HomeGreeting.module.css'

/** Lines that fit any time of day. */
const ANYTIME: readonly BrandKey[] = ['greeting.next', 'greeting.dive', 'greeting.seek']

function greetingOfHour(hour: number): BrandKey {
  if (hour < 5) return 'greeting.night'
  if (hour < 12) return 'greeting.morning'
  if (hour < 18) return 'greeting.afternoon'
  return 'greeting.evening'
}

/**
 * Choose a greeting. The line for the hour takes half of the seconds in a minute and the other
 * lines share the rest, so a fixed clock reproduces the choice.
 * @param at - device-local time the home appeared.
 * @returns the greeting's dictionary key.
 */
export function greetingAt(at: Date): BrandKey {
  const second = at.getSeconds()
  return (second % 2 === 0 ? undefined : ANYTIME[(second - 1) / 2 % ANYTIME.length]) ?? greetingOfHour(at.getHours())
}

/**
 * Render the greeting instead of the default headline. It is chosen once, when the home appears.
 * @param props - the brand copy.
 * @returns the greeting.
 */
export function HomeGreeting(props: PropsLocale<typeof NS> & HocShare<SlotMap['conversation.hero.headline']>) {
  const [greeting] = useState(() => greetingAt(new Date()))
  return <span className={css.greeting}>{props.t(greeting)}</span>
}
