/** One external-agent tool call: a disclosure row over its command output, file changes, plan, or text. */
import { memo, useMemo } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import clsx from 'clsx'
import {
  DiffBlock, diffTotals, DisclosureRow, IconApiOutlineRegular, IconBrowseOutlineRegular, IconCheckOutlineRegular,
  IconChecklistOutlineRegular, IconEditOutlineRegular, IconGlobeOutlineRegular, IconPlayOutlineRegular, IconSearchOutlineRegular,
  IconSparkleRegular, IconThinkOutlineRegular, InspectButton, TerminalBlock, TextShimmer,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import type { AgentDiff, AgentPlanEntry, AgentToolOutcome } from '../card.ts'
import { diffLabels, terminalLabels } from './labels.ts'
import { agentCardModel, displayPath, type AgentCardState } from './model.ts'
import css from './AgentToolCard.module.css'

type T = TranslateNS<'conversation'>

/** Lines of a diff shown before the middle collapses. */
const DIFF_MAX_LINES = 9

/** Memoized line totals per immutable recorded diff list so remounts skip Myers diffing. */
const diffTotalsCache = new WeakMap<readonly AgentDiff[], { readonly added: number; readonly removed: number }>()

function cachedDiffTotals(
  source: readonly AgentDiff[] | undefined,
  display: readonly AgentDiff[],
): { readonly added: number; readonly removed: number } | null {
  if (display.length === 0) return null
  if (source !== undefined) {
    const hit = diffTotalsCache.get(source)
    if (hit !== undefined) return hit
  }
  const computed = diffTotals(display)
  if (source !== undefined) diffTotalsCache.set(source, computed)
  return computed
}

/** Icon and title of each ACP tool kind; unknown kinds use the generic row. */
function heading(kind: string | undefined, t: T): { readonly icon: ReactNode; readonly title: string } {
  switch (kind) {
    case 'read': return { icon: <IconBrowseOutlineRegular size={14} />, title: t('tool.title.read') }
    case 'edit':
    case 'delete':
    case 'move': return { icon: <IconEditOutlineRegular size={14} />, title: t('tool.title.edit') }
    case 'search': return { icon: <IconSearchOutlineRegular size={14} />, title: t('tool.title.search') }
    case 'execute': return { icon: <IconApiOutlineRegular size={14} />, title: t('tool.title.bash') }
    case 'fetch': return { icon: <IconGlobeOutlineRegular size={14} />, title: t('tool.title.webFetch') }
    case 'think': return { icon: <IconThinkOutlineRegular size={14} />, title: t('tool.activity.agents') }
    case 'plan': return { icon: <IconChecklistOutlineRegular size={14} />, title: t('todo.rowTitle') }
    default: return { icon: <IconSparkleRegular size={14} />, title: t('tool.title.generic') }
  }
}

/** Accessible name of a state the row otherwise shows only by color or motion. */
function stateLabel(state: AgentCardState, t: T): string | null {
  switch (state) {
    case 'preparing': return t('row.preparing')
    case 'running': return t('row.running')
    case 'error': return t('row.failed')
    case 'stopped': return t('row.stopped')
    default: return null
  }
}

/** Collapsed text: files for a file edit, progress for a plan, the agent's title otherwise. */
function summaryOf(call: AgentToolOutcome | undefined, t: T, short: (path: string) => string): string {
  if (call === undefined) return ''
  if (call.entries !== undefined) {
    const done = call.entries.filter(entry => entry.status === 'completed').length
    const active = call.entries.find(entry => entry.status === 'in_progress')
    const progress = t('todo.completed', { done, total: call.entries.length })
    return active === undefined ? progress : `${progress} · ${active.content}`
  }
  if (call.kind === 'edit' && call.paths !== undefined) return call.paths.map(short).join(', ')
  return call.title
}

function PlanStep({ entry, t }: { entry: AgentPlanEntry; t: T }) {
  let icon = <span className={css.pending} />
  let label = t('todo.status.pending')
  if (entry.status === 'completed') {
    icon = <IconCheckOutlineRegular size={14} />
    label = t('todo.status.completed')
  } else if (entry.status === 'in_progress') {
    icon = <IconPlayOutlineRegular size={14} />
    label = t('todo.status.inProgress')
  }
  return (
    <li className={css.step} data-status={entry.status}>
      <span className={css.stepIcon} role="img" aria-label={label}>{icon}</span>
      <span>{entry.content}</span>
    </li>
  )
}

/**
 * Render one agent tool call.
 * @param props - recorded call, Session paths, navigation, and conversation labels.
 * @returns the disclosure row.
 */
export const AgentToolCard = memo(function AgentToolCard({
  phase, block, cwd, home, openFile, inspect, useDisclosure, t,
}: ToolCallViewProps & PropsLocale<'conversation'>) {
  const { expanded, toggle } = useDisclosure()
  // The block carries its own stage; `phase` only discriminates its type.
  const { state, call, output } = useMemo(() => agentCardModel({ phase, block }), [phase, block])
  const { icon, title } = useMemo(() => heading(call?.kind, t), [call?.kind, t])
  const diffs = useMemo(() => call?.diffs?.map(diff => ({ ...diff, path: displayPath(diff.path, cwd, home) })) ?? [], [call, cwd, home])
  const totals = useMemo(() => cachedDiffTotals(call?.diffs, diffs), [call?.diffs, diffs])
  const memoDiffLabels = useMemo(() => diffLabels(t), [t])
  const memoTerminalLabels = useMemo(() => terminalLabels(t), [t])
  const running = state === 'running' || state === 'preparing'
  const command = call?.kind === 'execute' ? call.command : undefined
  const expandable = command !== undefined || diffs.length > 0 || call?.entries !== undefined || output !== ''
  const open = expanded && expandable
  const failed = state === 'error' || (call?.exitCode ?? 0) !== 0

  const collapsed = useMemo(() => {
    const only = call?.paths?.length === 1 ? call.paths[0] : undefined
    const summary = state === 'error' && output !== '' ? output.replace(/\n[\s\S]*$/u, '') : summaryOf(call, t, path => displayPath(path, cwd, home))
    if (summary === '') return undefined
    const linked = only !== undefined && call?.kind !== 'execute' && state === 'ok'
    return (
      <>
        <span className={css.sep} data-shimmer-decoration aria-hidden />
        {linked
          ? (
            <button
              type="button"
              className={css.fileLink}
              onClick={(event: MouseEvent) => {
                event.stopPropagation()
                openFile(only)
              }}
              onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation() }}
            >
              <TextShimmer>{summary}</TextShimmer>
            </button>
          )
          : <span className={clsx(css.summary, state === 'error' && css.error, state === 'stopped' && css.stopped)}><TextShimmer>{summary}</TextShimmer></span>}
        {state === 'ok' && call?.exitCode !== undefined && call.exitCode !== 0
          && <span className={clsx(css.suffix, css.error)}>{t('terminal.exitCode', { code: call.exitCode })}</span>}
        {totals !== null && state === 'ok' && (
          <span className={clsx(css.suffix, css.totals)}>
            <span className={css.added}>{`+${totals.added}`}</span>{' '}<span className={css.removed}>{`-${totals.removed}`}</span>
          </span>
        )}
      </>
    )
  }, [call, cwd, home, openFile, output, state, t, totals])

  const body = (): ReactNode => {
    if (command !== undefined) {
      return (
        <TerminalBlock
          command={command}
          cwd={cwd}
          home={home}
          output={output}
          exitCode={call?.exitCode ?? (failed ? null : 0)}
          running={running}
          maxLines={Infinity}
          labels={memoTerminalLabels}
          className={css.terminal}
        />
      )
    }
    if (call?.entries !== undefined) {
      return <ul className={css.plan}>{call.entries.map((entry, index) => <PlanStep key={index} entry={entry} t={t} />)}</ul>
    }
    return (
      <>
        {diffs.length > 0 && <DiffBlock diffs={diffs} labels={memoDiffLabels} maxLines={DIFF_MAX_LINES} className={css.diff} />}
        {output !== '' && (diffs.length === 0 || failed) && (
          <div className={css.output} data-error={state === 'error' || undefined} role="region" aria-label={t('row.output')} tabIndex={0}>{output}</div>
        )}
      </>
    )
  }

  const label = stateLabel(state, t)
  return (
    <div className={css.card} data-inspect-scope data-state={state} data-agent-tool={call?.kind}>
      {label !== null && <span className={css.visuallyHidden}>{label}</span>}
      <DisclosureRow
        icon={icon}
        title={title}
        running={running}
        open={open}
        expandable={expandable}
        expandOnRowClick
        keepContentWhenOpen
        onToggle={toggle}
        collapsedContent={collapsed}
      >
        {open && (
          <div className={css.body}>
            {body()}
            {inspect !== undefined && <InspectButton label={t('row.inspect')} onClick={inspect} />}
          </div>
        )}
      </DisclosureRow>
    </div>
  )
})
