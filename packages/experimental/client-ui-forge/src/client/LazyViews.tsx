/** Defer Forge secondary views (Changes tab, Review page/detail/tab, and Plugin settings) until mounted. */
import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react'

const LoadedChangesTab = lazy(async () => ({ default: (await import('./ChangesTab.tsx')).ChangesTab }))
const LoadedHostSettings = lazy(async () => ({ default: (await import('./HostSettings.tsx')).HostSettings }))
const LoadedWorktreeSettings = lazy(async () => ({ default: (await import('./WorktreeSettings.tsx')).WorktreeSettings }))
const LoadedReviewPage = lazy(async () => ({ default: (await import('./review-page/ReviewPage.tsx')).ReviewPage }))
const LoadedReviewDetailPane = lazy(async () => ({ default: (await import('./review-page/ReviewDetailPane.tsx')).ReviewDetailPane }))
const LoadedReviewConversation = lazy(async () => ({ default: (await import('./review-page/ReviewChat.tsx')).ReviewConversation }))
const LoadedReviewTabBody = lazy(async () => ({ default: (await import('./ReviewTab.tsx')).ReviewTabBody }))

/** Suspend while the package-local ChangesTab chunk arrives. */
export function LazyChangesTab(props: ComponentProps<typeof import('./ChangesTab.tsx').ChangesTab>): ReactNode {
  return <Suspense fallback={null}><LoadedChangesTab {...props} /></Suspense>
}

/** Suspend while the package-local HostSettings chunk arrives. */
export function LazyHostSettings(props: ComponentProps<typeof import('./HostSettings.tsx').HostSettings>): ReactNode {
  return <Suspense fallback={null}><LoadedHostSettings {...props} /></Suspense>
}

/** Suspend while the package-local WorktreeSettings chunk arrives. */
export function LazyWorktreeSettings(props: ComponentProps<typeof import('./WorktreeSettings.tsx').WorktreeSettings>): ReactNode {
  return <Suspense fallback={null}><LoadedWorktreeSettings {...props} /></Suspense>
}

/** Suspend while the package-local ReviewPage chunk arrives. */
export function LazyReviewPage(props: ComponentProps<typeof import('./review-page/ReviewPage.tsx').ReviewPage>): ReactNode {
  return <Suspense fallback={null}><LoadedReviewPage {...props} /></Suspense>
}

/** Suspend while the package-local ReviewDetailPane chunk arrives. */
export function LazyReviewDetailPane(
  props: ComponentProps<typeof import('./review-page/ReviewDetailPane.tsx').ReviewDetailPane>,
): ReactNode {
  return <Suspense fallback={null}><LoadedReviewDetailPane {...props} /></Suspense>
}

/** Suspend while the package-local ReviewConversation chunk arrives. */
export function LazyReviewConversation(
  props: ComponentProps<typeof import('./review-page/ReviewChat.tsx').ReviewConversation>,
): ReactNode {
  return <Suspense fallback={null}><LoadedReviewConversation {...props} /></Suspense>
}

/** Suspend while the package-local ReviewTabBody chunk arrives. */
export function LazyReviewTabBody(props: ComponentProps<typeof import('./ReviewTab.tsx').ReviewTabBody>): ReactNode {
  return <Suspense fallback={null}><LoadedReviewTabBody {...props} /></Suspense>
}
