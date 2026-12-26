/** One draft covers the roster, its default, and the native Harness switch. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Candidate, Choices, Provider, ProviderView } from '../types.ts'
import css from './Providers.module.css'

type Failure = 'busy' | 'invalid' | 'stale' | 'failed'
export interface Injected {
  discover: () => Promise<Candidate[] | undefined>
  read: () => Promise<ProviderView | undefined>
  save: (draft: Choices, revision: string) => Promise<ProviderView | Failure>
}

const native = 'deepseek-official'
const empty = (): Provider => ({ provider: '', name: '', command: '', args: [], enabled: true })

/** Render the owner settings page. */
export function Providers({ read, discover, save, t }: PropsLocale<'adeProviders'> & Injected): ReactNode {
  const [view, setView] = useState<ProviderView>()
  const [draft, setDraft] = useState<Choices>()
  const [results, setResults] = useState<Candidate[]>()
  const [scanning, setScanning] = useState(false)
  const [scanFailed, setScanFailed] = useState(false)
  const scan = async (): Promise<void> => {
    setScanning(true)
    setScanFailed(false)
    setSaved(false)
    const found = await discover().catch(() => undefined)
    setResults(found)
    setScanFailed(!found)
    setScanning(false)
  }
  const [editing, setEditing] = useState<number>()
  const nameField = useRef<HTMLInputElement>(null)
  useEffect(() => { nameField.current?.focus() }, [editing])
  const [item, setItem] = useState(empty)
  const [failure, setFailure] = useState<Failure>()
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let live = true
    void read().catch(() => undefined).then((data) => {
      if (!live) return
      if (!data) setFailure('failed')
      setView(data)
      setDraft(data)
    })
    return () => { live = false }
  }, [read, reload])
  if (!view || !draft) return <p role="status">{t(failure ?? 'load')}</p>
  const { agents, primary, deepseek } = draft
  const missing = view.builtins.filter(row => !agents.some(agent => agent.provider === row.provider))
  const dirty = agents !== view.agents || deepseek !== view.deepseek || primary !== view.primary
  const editingRow = editing !== undefined
  const change = (next: Choices): void => {
    const enabled = next.agents.filter(agent => agent.enabled)
    const valid = next.primary === native ? next.deepseek : enabled.some(agent => agent.provider === next.primary)
    setDraft({ ...next, primary: valid ? next.primary : enabled[0]?.provider ?? (next.deepseek ? native : '') })
    setSaved(false)
    setFailure(undefined)
  }
  const start = (index: number, initial = empty()): void => {
    setItem(agents[index] ?? initial)
    setEditing(index)
    setFailure(undefined)
    setSaved(false)
  }
  const submit = async (): Promise<void> => {
    let rows = agents
    if (editing !== undefined) {
      const id = item.provider.trim()
      if (!item.command.trim() || !item.name.trim() || !/^[a-z][a-z0-9_-]{0,63}$/u.test(id)
        || view.builtins.some(agent => agent.provider === id) || agents.some((agent, i) => i !== editing && agent.provider === id)) {
        setFailure('invalid')
        return
      }
      rows = [...agents]
      rows[editing] = { ...item, provider: id }
    }
    const chosen = primary || rows.find(row => row.enabled)?.provider
    if (!chosen) { setFailure('invalid'); return }
    setSaving(true)
    setFailure(undefined)
    try {
      const result = await save({ agents: rows, deepseek, primary: chosen }, view.revision)
      if (typeof result === 'string') { setFailure(result); return }
      setView(result)
      setDraft(result)
      setEditing(undefined)
      setSaved(true)
    } catch { setFailure('failed') } finally { setSaving(false) }
  }
  return (
    <section className={css.page} aria-label={t('title')}>
      <h2>{t('title')}</h2>
      <fieldset disabled={saving || editingRow}>
        <label className={css.default}>{t('default')}
          <select value={primary} onChange={(event) => { change({ ...draft, primary: event.target.value }) }}>
            {agents.filter(agent => agent.enabled).map(agent => <option key={agent.provider} value={agent.provider}>{agent.name}</option>)}
            {deepseek && <option value={native}>DeepSeek Harness</option>}
          </select>
        </label>
      </fieldset>
      <div className={css.card}>
        <div className={css.row}>
          <div className={css.identity}><strong>DeepSeek Harness</strong><small>{t(view.forced ? 'forced' : 'direct')}</small></div>
          <Switch label="DeepSeek Harness" checked={deepseek} disabled={view.forced || saving || editingRow} onChange={() => { change({ ...draft, deepseek: !deepseek }) }} />
        </div>
      </div>
      <fieldset disabled={saving || editingRow}>
        <div className={css.heading}>
          <h3>{t('agents')}</h3>
          <button className={css.link} disabled={scanning} onClick={() => { void scan() }}>
            {t(scanning ? 'scanning' : 'discover')}
          </button>
        </div>
        {scanFailed && <p role="alert">{t('scanFailed')}</p>}
        {results && <div className={css.card}>
          <p className={css.hint} role="status">{t(results.length ? 'review' : 'noResults')}</p>
          {results.map(({ agent, path }) => {
            const builtin = view.builtins.some(row => row.provider === agent.provider)
            const existing = agents.find(row => (builtin && row.provider === agent.provider)
              || row.command === path || row.command === agent.provider)
            const action = t(existing ? 'enable' : builtin ? 'restore' : 'add')
            const add = (): void => {
              if (existing) {
                change({ ...draft, agents: agents.map(row => row === existing ? { ...row, enabled: true } : row) })
              } else if (builtin) {
                change({ ...draft, agents: [...agents, agent] })
              } else {
                const taken = agents.some(row => row.provider === agent.provider)
                start(agents.length, taken ? { ...agent, provider: '' } : agent)
              }
            }
            return <div className={css.row} key={path}>
              <div className={css.identity}><strong>{existing?.name ?? agent.name}</strong><small>{path}</small></div>
              {existing?.enabled ? <small>{t('added')}</small>
                : <button className={css.link} aria-label={action + ' ' + (existing?.name ?? agent.name)} onClick={add}>{action}</button>}
            </div>
          })}
        </div>}
        <div className={css.card}>
          {agents.map((agent, index) => (
            <div key={agent.provider} className={css.row}>
              <div className={css.identity}><strong>{agent.name}</strong><small>{view.builtins.some(row => row.provider === agent.provider) ? [agent.command, ...agent.args].join(' ') : agent.provider}</small></div>
              {!view.builtins.some(row => row.provider === agent.provider) &&
                <button onClick={() => { start(index) }} aria-label={t('edit') + ' ' + agent.name}>{t('edit')}</button>}
              <button aria-label={t('remove') + ' ' + agent.name} onClick={() => { change({ ...draft, agents: agents.filter(row => row !== agent) }) }}>{t('remove')}</button>
              <Switch label={agent.name} checked={agent.enabled} disabled={saving || editingRow} onChange={() => {
                change({ ...draft, agents: agents.map(row => row === agent ? { ...row, enabled: !row.enabled } : row) })
              }} />
            </div>
          ))}
          <div className={css.actions}>
            <button className={css.link} onClick={() => { start(agents.length) }}>＋ {t('add')}</button>
            {missing.map(row => <button key={row.provider} onClick={() => { change({ ...draft, agents: [...agents, row] }) }}>{t('restore')} {row.name}</button>)}
          </div>
        </div>
      </fieldset>
      {editingRow && <fieldset disabled={saving} className={css.editor}>
        <h3>{editing === agents.length ? t('add') : t('edit')}</h3>
        <p>{t('trust')}</p>
        <div className={css.fields}>
          <label>{t('name')}<input ref={nameField} value={item.name} onChange={(event) => { setItem({ ...item, name: event.target.value }) }} /></label>
          <label>{t('id')}<input value={item.provider} disabled={editing !== agents.length} onChange={(event) => { setItem({ ...item, provider: event.target.value }) }} /></label>
        </div>
        <label>{t('command')}<input value={item.command} placeholder="npx" onChange={(event) => { setItem({ ...item, command: event.target.value }) }} /></label>
        <label>{t('args')}<textarea rows={2} value={item.args.join('\n')} onChange={(event) => { setItem({ ...item, args: event.target.value ? event.target.value.split('\n') : [] }) }} /></label>
      </fieldset>}
      {failure && <p role="alert">{t(failure)}</p>}
      {!primary && !editingRow && !failure && <p role="alert">{t('invalid')}</p>}
      {saved && <p role="status">{t('saved')}</p>}
      {(dirty || editingRow) && <div className={css.footer}>
        <button disabled={saving} onClick={() => {
          setEditing(undefined)
          if (!editingRow) setDraft(view)
          if (failure === 'stale') setReload(reload + 1)
          setFailure(undefined)
        }}>{t('cancel')}</button>
        <button className={css.save} disabled={saving || (!primary && !editingRow)} onClick={() => { void submit() }}>{t('save')}</button>
      </div>}
    </section>
  )
}
