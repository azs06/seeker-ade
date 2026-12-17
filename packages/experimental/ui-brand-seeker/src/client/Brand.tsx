import type { SidebarBrandMarkOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import css from './Brand.module.css'

/**
 * Render the placeholder dolphin mark in the current text color.
 * @param props - Host-supplied square edge in pixels.
 * @returns the dolphin mark.
 */
export function DolphinMark({ size }: SidebarBrandMarkOwnerProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" d="M3.4 12.9C2.9 12.8 2.8 12.1 3.3 11.9L5.1 11.4C5.4 9.5 7.2 8 9.9 7.7C13.8 7.3 17 8.9 18.9 11.6L21.6 9.6C21.2 11.3 21.3 12.5 22.2 14.4L19 13.3C16.7 12.3 13.8 12.5 11.2 13.4C9 14.1 6.8 14 5 13.2Z M7.7 10.3A0.7 0.7 0 1 0 6.3 10.3A0.7 0.7 0 1 0 7.7 10.3Z" />
      <path d="M11.4 7.9C12.6 6.4 14 5.3 16.2 5C15.2 6.1 14.8 7.1 14.9 8.3Z" />
      <path d="M9.6 13.6C9.1 15 8.1 16 6.8 16.6C8.7 16.8 10.4 16 11.6 13.3Z" />
      <path fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" d="M2.5 19.5C4 18.5 5.5 18.5 7 19.5S10 20.5 11.5 19.5S14.5 18.5 16 19.5S19 20.5 20.5 19.5" />
    </svg>
  )
}

/**
 * Create the sidebar product-name occupant.
 * @param name - Localized product name.
 * @returns a component that renders the name.
 */
export function brandName(name: () => string) {
  return function SeekerName() {
    return <span className={css.name}>{name()}</span>
  }
}
