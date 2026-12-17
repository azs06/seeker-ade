/**
 * Browser-tab branding for a Web client whose build carries another product
 * title and favicon, such as the published `@deepseek-ai/dsh-web-frontend`
 * that `npx seeker-ade` serves.
 */

/** Dolphin paths in a 24 by 24 view box; the same drawing as `DolphinMark` in `Brand.tsx`. */
const DOLPHIN_PATHS = [
  'M3.4 12.9C2.9 12.8 2.8 12.1 3.3 11.9L5.1 11.4C5.4 9.5 7.2 8 9.9 7.7C13.8 7.3 17 8.9 18.9 11.6L21.6 9.6C21.2 11.3 21.3 12.5 22.2 14.4L19 13.3C16.7 12.3 13.8 12.5 11.2 13.4C9 14.1 6.8 14 5 13.2Z M7.7 10.3A0.7 0.7 0 1 0 6.3 10.3A0.7 0.7 0 1 0 7.7 10.3Z',
  'M11.4 7.9C12.6 6.4 14 5.3 16.2 5C15.2 6.1 14.8 7.1 14.9 8.3Z',
  'M9.6 13.6C9.1 15 8.1 16 6.8 16.6C8.7 16.8 10.4 16 11.6 13.3Z',
]
const WAVE_PATH = 'M2.5 19.5C4 18.5 5.5 18.5 7 19.5S10 20.5 11.5 19.5S14.5 18.5 16 19.5S19 20.5 20.5 19.5'

/** Favicon colors, matching `apps/web/public/favicon.svg` and `favicon-dark.svg`. */
const LIGHT_ICON_COLOR = '#0f766e'
const DARK_ICON_COLOR = '#2dd4bf'

/**
 * Build the dolphin favicon as an SVG data URL.
 * @param color - fill and stroke color.
 * @returns a `data:image/svg+xml` URL.
 */
export function dolphinIconUrl(color: string): string {
  const fills = DOLPHIN_PATHS.map(d => `<path fill-rule="evenodd" d="${d}"/>`).join('')
  const wave = `<path fill="none" stroke="${color}" stroke-width="1.3" stroke-linecap="round" d="${WAVE_PATH}"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${color}">${fills}${wave}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/**
 * Replace a client-built product title in the tab title, keep it replaced as
 * the title changes, and point the page's SVG favicons at the dolphin. A
 * title that does not carry `replacedTitle` is left as it is.
 * @param doc - document whose head holds the title and icon links.
 * @param replacedTitle - product title the client build writes, as the whole title or after ` — `.
 * @param title - product title to show instead.
 * @returns a disposer that stops watching the title and restores the original favicon links.
 */
export function brandDocument(doc: Document, replacedTitle: string, title: () => string): () => void {
  const suffix = ` — ${replacedTitle}`
  const rename = (): void => {
    const current = doc.title
    if (current === replacedTitle) doc.title = title()
    else if (current.endsWith(suffix)) doc.title = `${current.slice(0, -replacedTitle.length)}${title()}`
  }
  const icons = [...doc.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')]
  const originals = icons.map(link => link.getAttribute('href'))
  for (const link of icons) {
    link.setAttribute('href', dolphinIconUrl(link.media.includes('dark') ? DARK_ICON_COLOR : LIGHT_ICON_COLOR))
  }
  rename()
  const observer = new MutationObserver(rename)
  observer.observe(doc.head, { subtree: true, childList: true, characterData: true })
  return () => {
    observer.disconnect()
    icons.forEach((link, index) => {
      const href = originals[index]
      if (href === null || href === undefined) link.removeAttribute('href')
      else link.setAttribute('href', href)
    })
  }
}
