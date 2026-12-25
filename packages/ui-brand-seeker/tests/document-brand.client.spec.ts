// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { brandDocument, dolphinIconUrl } from '../src/client/document-brand.ts'

/** MutationObserver callbacks run as microtasks. */
const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

afterEach(() => {
  document.head.innerHTML = ''
  document.title = ''
})

function icons(): HTMLLinkElement[] {
  document.head.innerHTML = [
    '<link rel="icon" href="./favicon-dark.svg" media="(prefers-color-scheme: dark)">',
    '<link rel="icon" href="./favicon.svg" media="(prefers-color-scheme: light)">',
    '<link rel="apple-touch-icon" href="./apple-touch-icon.png">',
  ].join('')
  return [...document.head.querySelectorAll('link')]
}

describe('browser tab branding', () => {
  it('replaces the published product title now and after later title changes', async () => {
    document.title = 'DeepSeek Harness'
    const dispose = brandDocument(document, 'DeepSeek Harness', () => 'Seeker ADE')
    expect(document.title).toBe('Seeker ADE')
    document.title = 'Fix the build — DeepSeek Harness'
    await settle()
    expect(document.title).toBe('Fix the build — Seeker ADE')
    dispose()
    document.title = 'Other — DeepSeek Harness'
    await settle()
    expect(document.title).toBe('Other — DeepSeek Harness')
  })

  it('leaves a title without the published product title unchanged', async () => {
    document.title = 'Fix the build — Seeker ADE'
    const dispose = brandDocument(document, 'DeepSeek Harness', () => 'Seeker ADE')
    await settle()
    expect(document.title).toBe('Fix the build — Seeker ADE')
    dispose()
  })

  it('points the light and dark SVG favicons at the dolphin and restores them on dispose', () => {
    const [dark, light, touch] = icons()
    const dispose = brandDocument(document, 'DeepSeek Harness', () => 'Seeker ADE')
    expect(dark!.getAttribute('href')).toBe(dolphinIconUrl('#2dd4bf'))
    expect(light!.getAttribute('href')).toBe(dolphinIconUrl('#0f766e'))
    expect(touch!.getAttribute('href')).toBe('./apple-touch-icon.png')
    dispose()
    expect(dark!.getAttribute('href')).toBe('./favicon-dark.svg')
    expect(light!.getAttribute('href')).toBe('./favicon.svg')
  })

  it('removes an href it added to an icon link that had none', () => {
    document.head.innerHTML = '<link rel="icon">'
    const link = document.head.querySelector('link')!
    const dispose = brandDocument(document, 'DeepSeek Harness', () => 'Seeker ADE')
    expect(link.getAttribute('href')).toMatch(/^data:image\/svg\+xml,/)
    dispose()
    expect(link.hasAttribute('href')).toBe(false)
  })

  it('draws the dolphin in the requested color', () => {
    const svg = decodeURIComponent(dolphinIconUrl('#123456').slice('data:image/svg+xml,'.length))
    expect(svg).toContain('fill="#123456"')
    expect(svg).toContain('stroke="#123456"')
  })
})
