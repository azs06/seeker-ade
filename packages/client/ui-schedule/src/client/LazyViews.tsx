/** Defer the Schedule task manager page and right-sidebar task tab (and Temporal/rrule dependencies) until mounted. */
import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react'

const LoadedTaskManagerPage = lazy(async () => ({ default: (await import('./TaskManagerPage.tsx')).TaskManagerPage }))
const LoadedScheduleTaskTab = lazy(async () => ({ default: (await import('./ScheduleTaskTab.tsx')).ScheduleTaskTab }))

/** Suspend while the package-local TaskManagerPage chunk arrives. */
export function LazyTaskManagerPage(props: ComponentProps<typeof import('./TaskManagerPage.tsx').TaskManagerPage>): ReactNode {
  return <Suspense fallback={null}><LoadedTaskManagerPage {...props} /></Suspense>
}

/** Suspend while the package-local ScheduleTaskTab chunk arrives. */
export function LazyScheduleTaskTab(props: ComponentProps<typeof import('./ScheduleTaskTab.tsx').ScheduleTaskTab>): ReactNode {
  return <Suspense fallback={null}><LoadedScheduleTaskTab {...props} /></Suspense>
}
