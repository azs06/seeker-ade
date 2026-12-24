/** Defer the Trajectory view table and timeline chunk until the Trajectory tab is mounted. */
import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react'

const LoadedTrajectoryView = lazy(async () => ({ default: (await import('./TrajectoryView.tsx')).TrajectoryView }))

/** Suspend while the package-local TrajectoryView chunk arrives. */
export function LazyTrajectoryView(props: ComponentProps<typeof import('./TrajectoryView.tsx').TrajectoryView>): ReactNode {
  return <Suspense fallback={null}><LoadedTrajectoryView {...props} /></Suspense>
}
