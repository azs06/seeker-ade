/** A blank Session follows the chosen provider until Harness locks its preset on the first turn. */
import { useEffect, useState, type ReactNode } from 'react'
import type { PropsLocale, InjectFace } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ModelDirectoryState } from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import css from './Providers.module.css'

export interface ModeAccess {
  hooks: { route: ObservableSnapshot<ModelDirectoryState | null> }
  sync: (preset: string) => Promise<boolean>
}

/** Show a read-only indication of the tools that the new Session will use. */
export function Mode({ useRoute, sync, t }: PropsLocale<'adeProviders'> & InjectFace<ModeAccess>): ReactNode {
  const provider = useRoute(state => state?.current?.provider)
  const [failed, setFailed] = useState(false)
  const native = provider === 'deepseek-official'
  useEffect(() => {
    if (!provider) return
    let active = true
    void sync(native ? 'standard' : 'ade').catch(() => false).then((ok) => { if (active) setFailed(!ok) })
    return () => { active = false }
  }, [native, provider, sync])
  return <span className={css.mode}>{failed ? t('failed') : native ? 'DeepSeek Harness' : 'ADE'}</span>
}
