/**
 * Composer model picker: agents on the left, the chosen agent's models in the
 * middle, and the reasoning efforts of the model in use on the right. The
 * search field keeps the keyboard while arrows move through the models.
 */
import {
  memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ChangeEvent, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode,
} from 'react'
import clsx from 'clsx'
import {
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconSearchOutlineRegular, IconWarningOutlineRegular,
  Input, MenuSurface, ShortcutKeys, StateDot, Switch, Tag, Toast,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { readEffort, ULTRACODE, ultracodeEffort } from '@deepseek-ai/dsh-llm-acp/ultracode'
import type { ModelDirectoryState, ModelSelectInjected } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the `useMobile` standard prop merge.
import type {} from '@deepseek-ai/dsh-client-ui-responsive/client'
import { agentLogo } from './agent-logos.tsx'
import type { Favorites } from './favorites.ts'
import type { NS } from './locales.ts'
import { agentLetters, createRowCatalog, effortMenu, modelKey, selectRows, type ModelRow } from './rows.ts'
import css from './ModelPicker.module.css'

/** Business access injected by the plugin. */
export interface ModelPickerInjected extends ModelSelectInjected {
  readonly favorites: Favorites
  /** Copy the shared model selector already owns. */
  readonly shared: TranslateNS<'model'>
}

/** Rail position: one agent, or the favorites. */
type Tab = { readonly agent: string } | 'favorites'

type Selection = NonNullable<ModelDirectoryState['current']>

/** Rows reachable by a number key. */
const NUMBERED_ROWS = 9

function isApple(): boolean {
  return /Mac|iPod|iPhone|iPad/u.test(navigator.platform)
}

/** Move focus among a column's buttons; the ends wrap. */
function moveWithin(column: Element, offset: number): void {
  const buttons = [...column.querySelectorAll('button')]
  const at = buttons.findIndex(button => button === document.activeElement)
  buttons[(at + offset + buttons.length) % buttons.length]?.focus()
}

function Star({ filled }: { readonly filled: boolean }): ReactNode {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 1.9l1.85 3.83 4.2.58-3.06 2.93.75 4.18L8 11.42l-3.74 2 .75-4.18L1.95 6.31l4.2-.58z" />
    </svg>
  )
}

/** The agent's logo, or two letters for an agent without one; the name itself is always given nearby. */
function AgentMark({ agent }: { readonly agent: ModelRow['agent'] }): ReactNode {
  const logo = agentLogo(agent.id)
  return <span className={clsx(css.mark, logo === undefined && css.letters)} aria-hidden="true">{logo ?? agentLetters(agent.name)}</span>
}

/** The Ultracode setting of the selected model. Changing it keeps the effort and leaves the picker open. */
function UltracodeSwitch({ selection, effort, checked, submit, description }: {
  readonly selection: Selection
  readonly effort: string | undefined
  readonly checked: boolean
  readonly submit: (selection: Selection, effort: string | undefined, ultracode: boolean, closes: boolean) => void
  readonly description: string
}) {
  const descriptionId = useId()
  const change = useCallback((next: boolean): void => { submit(selection, effort, next, false) }, [submit, selection, effort])
  return (
    <div className={css.ultracode}>
      <div className={css.ultracodeRow}>
        <span>{ULTRACODE}</span>
        <Switch checked={checked} label={ULTRACODE} describedBy={descriptionId} onChange={change} />
      </div>
      <p id={descriptionId} className={css.ultracodeHint}>{description}</p>
    </div>
  )
}

const EMPTY_ROWS: { readonly rows: readonly ModelRow[]; readonly shortened: boolean } = { rows: [], shortened: false }

/**
 * Render the trigger and, while open, the picker.
 * @param props - composer seat props, model selection access, and copy.
 * @returns the picker, or nothing when the Session cannot select a model.
 */
export const ModelPicker = memo(function ModelPicker({
  locked, available, directory, favorites, load, select, resolveText, shared, t, useMobile, useDocumentPortal,
}: ModelPickerInjected & Pick<PropsRuntime<'conversation.input.model'>, 'locked' | 'useMobile' | 'useDocumentPortal'> & PropsLocale<typeof NS>): ReactNode {
  const subscribeDirectory = useCallback((fn: () => void) => directory.subscribe(fn), [directory])
  const getDirectorySnapshot = useCallback(() => directory.getSnapshot(), [directory])
  const subscribeFavorites = useCallback((fn: () => void) => favorites.subscribe(fn), [favorites])
  const getFavoritesSnapshot = useCallback(() => favorites.getSnapshot(), [favorites])
  const state = useSyncExternalStore(subscribeDirectory, getDirectorySnapshot)
  const starred = useSyncExternalStore(subscribeFavorites, getFavoritesSnapshot)
  const starredSet = useMemo(() => new Set(starred), [starred])
  const mobile = useMobile()
  const Portal = useDocumentPortal()
  const [open, setOpen] = useState(false)
  const [chosenTab, setChosenTab] = useState<Tab | undefined>()
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [highlighted, setHighlighted] = useState<string | undefined>()
  const [loadedLast, setLoadedLast] = useState(true)
  const [toast, setToast] = useState<{ readonly seq: number; readonly text: string } | undefined>()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  /** Whether the highlighted row must be scrolled into view; a row under the pointer must not move. */
  const follow = useRef(true)
  const id = useId()
  const anchorStyle: CSSProperties & Record<'--seeker-model-anchor', string> = {
    '--seeker-model-anchor': `--seeker-model-${id.replace(/[^\w-]/gu, '')}`,
  }

  const { current, groups, pending } = state
  const currentKey = current === null ? undefined : modelKey(current.provider, current.model)
  const currentAgent = groups.find(group => group.id === current?.provider)
  const currentModel = currentAgent?.models.find(model => model.id === current?.model)
  const reasoning = currentModel?.reasoning
  const saved = readEffort(current?.reasoningEffort)
  const effort = saved.effort ?? reasoning?.defaultEffort
  const menu = reasoning === undefined || currentAgent === undefined ? undefined : effortMenu(currentAgent.id, reasoning)
  // A saved choice outlives the offer when the agent reports that the model has no Ultracode.
  const ultracode = saved.ultracode && menu?.ultracode === true
  // An agent that names no default effort gets an entry that keeps its own.
  const ownEffort = shared('effort.providerDefault')
  const efforts: { readonly id: string | undefined; readonly name: string }[] = []
  if (menu !== undefined) {
    if (reasoning?.defaultEffort === undefined) efforts.push({ id: undefined, name: ownEffort })
    efforts.push(...menu.efforts)
  }
  let effortName = reasoning === undefined
    ? readEffort(state.retainedEffort).effort
    : [...efforts, ...reasoning.efforts].find(item => item.id === effort)?.name ?? effort
  if (ultracode) effortName = effort === undefined ? ULTRACODE : `${effortName} · ${ULTRACODE}`

  const tab: Tab = chosenTab ?? { agent: currentAgent?.id ?? groups[0]?.id ?? '' }
  const tabAgent = tab === 'favorites' ? undefined : tab.agent
  const searching = query.trim() !== ''
  const rowCatalog = useMemo(() => createRowCatalog(groups), [groups])
  const { rows, shortened } = useMemo(
    () => open
      ? selectRows(rowCatalog, { agent: tabAgent, query, favorites: starred, current: currentKey, expanded }, starredSet)
      : EMPTY_ROWS,
    [open, rowCatalog, tabAgent, query, starred, starredSet, currentKey, expanded],
  )
  const wanted = highlighted ?? (searching ? undefined : currentKey)
  const active = Math.max(0, rows.findIndex(row => row.key === wanted))
  const busy = pending !== null

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: Event): void => {
      const target = event.target as Node
      if (rootRef.current?.contains(target) !== true && menuRef.current?.contains(target) !== true) setOpen(false)
    }
    // WebKit touch taps on non-clickable areas dispatch pointerdown without mousedown.
    document.addEventListener('pointerdown', closeOutside)
    return () => { document.removeEventListener('pointerdown', closeOutside) }
  }, [open])

  const changeQuery = useCallback((event: ChangeEvent<HTMLInputElement>): void => {
    follow.current = true
    setQuery(event.target.value)
    setHighlighted(undefined)
  }, [])
  const dismissToast = useCallback((): void => { setToast(undefined) }, [])

  /** Give the picker the keyboard. A touch keyboard would cover the list, so mobile search waits for a tap. */
  const focusPicker = useCallback((): void => { (mobile ? menuRef : searchRef).current?.focus() }, [mobile])

  useEffect(() => {
    if (open) focusPicker()
  }, [open, focusPicker])

  const activeKey = rows[active]?.key
  useLayoutEffect(() => {
    if (open && follow.current) menuRef.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' })
  }, [open, activeKey])

  const close = useCallback((): void => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])

  const submit = useCallback(async (selection: Selection, closes: boolean): Promise<void> => {
    if (busy) return
    setLoadedLast(false)
    const result = await select(selection)
    if (result === undefined) return
    if (result.ok) {
      if (closes && rootRef.current !== null) close()
      return
    }
    const { code, message } = result.error
    const text = code === 'session/writer-held' ? shared('error.sessionInUse') : shared('error.action', { message: `${code}: ${message}` })
    setToast(previous => ({ seq: (previous?.seq ?? 0) + 1, text }))
  }, [busy, select, shared, close])

  /** Select an effort together with the Ultracode setting. */
  const submitEffort = useCallback((
    { provider, model }: Selection, next: string | undefined, withUltracode: boolean, closes: boolean,
  ): void => {
    const chosen = withUltracode ? ultracodeEffort(next) : next
    void submit({ provider, model, ...chosen === undefined ? {} : { reasoningEffort: chosen } }, closes)
  }, [submit])

  if (!available) return null

  const openTab = (next: Tab | undefined): void => {
    follow.current = true
    setChosenTab(next)
    setQuery('')
    setExpanded(false)
    setHighlighted(undefined)
  }

  const reload = (): void => {
    setLoadedLast(true)
    load()
  }

  const show = (): void => {
    openTab(undefined)
    setOpen(true)
    reload()
  }

  /** Select a model. The picker stays open for its efforts unless `closes` is set or it has none. */
  const choose = (row: ModelRow, closes = false): void => {
    setHighlighted(row.key)
    if (row.key === currentKey) close()
    else {
      const defaultEffort = row.model.reasoning?.defaultEffort
      const selection = {
        provider: row.agent.id, model: row.model.id, ...defaultEffort === undefined ? {} : { reasoningEffort: defaultEffort },
      }
      void submit(selection, closes || row.model.reasoning === undefined)
    }
  }

  const chooseEffort = (selection: Selection, next: string | undefined): void => {
    if (next === effort) close()
    else submitEffort(selection, next, ultracode, true)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!open || event.nativeEvent.isComposing) return
    const modified = (isApple() ? event.metaKey : event.ctrlKey) && !event.shiftKey && !event.altKey
    const numbered = modified && /^[1-9]$/u.test(event.key) ? rows[Number(event.key) - 1] : undefined
    const target = event.target as Element
    if (event.key === 'Escape') {
      event.stopPropagation()
      close()
    } else if (numbered !== undefined) {
      event.stopPropagation()
      choose(numbered, true)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const offset = event.key === 'ArrowDown' ? 1 : -1
      const column = target.closest('[data-picker-column]')
      if (column !== null) moveWithin(column, offset)
      else {
        follow.current = true
        setHighlighted(rows[(active + offset + rows.length) % rows.length]?.key)
        searchRef.current?.focus()
      }
    } else if (event.key === 'Enter' && target === searchRef.current) {
      const row = rows[active]
      if (row !== undefined) choose(row)
    } else return
    event.preventDefault()
  }

  const onBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget
    if (next === null || rootRef.current?.contains(next) === true || menuRef.current?.contains(next) === true) return
    setOpen(false)
  }

  /** Keep the keyboard where it is when a row, tab, or blank part of the picker is pressed. */
  const keepFocus = (event: MouseEvent<HTMLDivElement>): void => {
    if (menuRef.current?.contains(event.target as Node) === true && (event.target as Element).closest('input') === null) event.preventDefault()
  }

  const waiting = currentModel === undefined && state.status === 'loading'
  const fallback = shared(waiting ? 'trigger.loading' : 'trigger.fallback')
  const modelName = currentModel?.name ?? fallback
  const effortAria = effortName === undefined
    ? shared('trigger.aria', { model: modelName })
    : shared('trigger.ariaEffort', { model: modelName, effort: effortName })
  const listTitle = tab === 'favorites' ? t('favorites') : groups.find(group => group.id === tab.agent)?.name
  let empty = shared('empty.models')
  if (searching) empty = shared('search.empty')
  else if (tab === 'favorites') empty = t('favorites.empty')
  else if (waiting) empty = fallback
  const modifierKey = isApple() ? '⌘' : 'Ctrl'

  const renderRow = (row: ModelRow, index: number): ReactNode => {
    const { model, agent, key } = row
    const checked = key === currentKey
    const favorite = starredSet.has(key)
    const submitting = pending?.provider === agent.id && pending.model === model.id && !checked
    return (
      <div key={key} className={css.row} data-active={index === active ? '' : undefined} onMouseMove={() => {
        follow.current = false
        setHighlighted(key)
      }}>
        <button
          type="button" role="radio" aria-checked={checked} id={`${id}-row-${index}`} tabIndex={-1} className={css.model}
          title={model.name} onClick={() => { choose(row) }}
        >
          <AgentMark agent={agent} />
          {searching || tab === 'favorites' ? <span className={css.hidden}>{agent.name}</span> : null}
          <span className={css.name}>{model.name}</span>
          {model.badge === undefined ? null : <Tag className={css.fixed} tone={model.badge.tone}>{resolveText(model.badge.text)}</Tag>}
          {checked ? <IconCheckOutlineRegular className={css.fixed} size={14} /> : null}
          {submitting ? <StateDot state="ongoing" /> : null}
        </button>
        <button
          type="button" className={css.star} aria-pressed={favorite} tabIndex={index === active ? 0 : -1}
          aria-label={t(favorite ? 'favorite.remove' : 'favorite.add', { model: model.name })}
          onClick={() => { favorites.toggle(key) }}
        >
          <Star filled={favorite} />
        </button>
        {!mobile && index < NUMBERED_ROWS
          ? <span aria-hidden="true"><ShortcutKeys className={css.keys} keys={[modifierKey, String(index + 1)]} /></span>
          : null}
      </div>
    )
  }

  return (
    <div ref={rootRef} className={css.root} onKeyDown={onKeyDown} onBlur={onBlur} onMouseDown={keepFocus}>
      <button
        ref={triggerRef} type="button" className={css.trigger} style={anchorStyle} disabled={locked}
        aria-label={currentModel === undefined ? fallback : effortAria} aria-haspopup="dialog" aria-expanded={open}
        aria-controls={open ? `${id}-picker` : undefined} aria-busy={busy}
        title={currentAgent === undefined ? undefined : [currentAgent.name, modelName, effortName].filter(part => part !== undefined).join(' · ')}
        onClick={open ? close : show}
      >
        {currentAgent === undefined ? null : <AgentMark agent={currentAgent} />}
        <span className={css.triggerName}>{modelName}</span>
        {effortName === undefined ? null : <span className={css.triggerEffort}>{effortName}</span>}
        {busy ? <StateDot state="ongoing" /> : <IconChevronDownOutlineRegular className={clsx(css.chevron, open && css.chevronOpen)} />}
      </button>
      {open && <Portal>
        <MenuSurface
          ref={menuRef} id={`${id}-picker`} className={css.picker} style={anchorStyle} tabIndex={-1}
          role="dialog" aria-label={shared('menu.aria')} aria-busy={busy || state.status === 'loading'}
        >
          <div className={clsx(css.rail, 'scrollable')} role="tablist" aria-label={t('agents')} data-picker-column="">
            <button
              type="button" role="tab" className={css.tab} aria-selected={!searching && tab === 'favorites'} aria-label={t('favorites')} title={t('favorites')}
              onClick={() => { openTab('favorites') }}
            >
              <Star filled />
            </button>
            {groups.map(group => (
              <button
                key={group.id} type="button" role="tab" className={css.tab} aria-selected={!searching && group.id === tabAgent} aria-label={group.name}
                title={group.name} onClick={() => { openTab({ agent: group.id }) }}
              >
                <AgentMark agent={group} />
              </button>
            ))}
          </div>
          <div className={css.models}>
            <Input
              ref={searchRef} icon={<IconSearchOutlineRegular size={14} />} className={clsx(css.search)} type="text" role="searchbox"
              aria-label={shared('search.placeholder')} placeholder={shared('search.placeholder')} value={query}
              aria-controls={`${id}-models`} aria-activedescendant={rows.length === 0 ? undefined : `${id}-row-${active}`}
              onChange={changeQuery}
            />
            <div className={clsx(css.list, 'scrollable')}>
              {state.error === null || !loadedLast ? null : <div className={css.notice} role="alert">
                <span>{shared('error.action', { message: state.error })}</span>
                <button type="button" onClick={reload}>{shared('action.reload')}</button>
              </div>}
              {state.failures.map(failure => (
                <div key={failure.id} className={css.notice}>{shared('warning.groupLoad', { name: failure.name, message: failure.message })}</div>
              ))}
              {searching ? null : <div className={css.title}>{listTitle}</div>}
              <div id={`${id}-models`} role="radiogroup" aria-label={shared('menu.model')}>{rows.map(renderRow)}</div>
              {rows.length === 0 ? <div className={css.empty} role="status">{empty}</div> : null}
              {shortened ? <button type="button" className={css.more} onClick={() => {
                setExpanded(true)
                focusPicker()
              }}>{t('models.more')}</button> : null}
            </div>
          </div>
          <div className={css.reasoning} data-picker-column="">
            <div className={css.heading}>
              <span className={css.fixed}>{t('reasoning')}</span>
              {currentModel === undefined ? null : <span className={css.headingModel}>{currentModel.name}</span>}
            </div>
            {efforts.length === 0 ? <div className={css.empty}>{shared('empty.efforts')}</div> : null}
            {current === null || efforts.length === 0
              ? null
              : (
                <div className={clsx(css.efforts, 'scrollable')} role="radiogroup" aria-label={t('reasoning')}>
                  {efforts.map(item => (
                    <button
                      key={item.id ?? ''} type="button" role="radio" aria-checked={item.id === effort} className={css.effort}
                      onClick={() => { chooseEffort(current, item.id) }}
                    >
                      <span className={css.name}>{item.name}</span>
                      {item.id !== undefined && item.id === reasoning?.defaultEffort ? <span className={css.hint}>{ownEffort}</span> : null}
                      {item.id === effort ? <IconCheckOutlineRegular className={css.fixed} size={14} /> : null}
                    </button>
                  ))}
                </div>
              )}
            {current === null || menu?.ultracode !== true ? null : (
              <UltracodeSwitch selection={current} effort={effort} checked={ultracode} submit={submitEffort} description={t('ultracode.description')} />
            )}
          </div>
        </MenuSurface>
      </Portal>}
      {toast === undefined ? null : (
        <Toast
          key={toast.seq} text={toast.text} icon={<IconWarningOutlineRegular />}
          anchor={rootRef.current?.closest<HTMLElement>('[data-composer-card]') ?? null} onDone={dismissToast}
        />
      )}
    </div>
  )
})
