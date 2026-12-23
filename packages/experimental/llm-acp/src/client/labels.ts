/** Conversation labels for the primitives an agent tool card draws. */
import type { DiffBlockLabels, TerminalBlockLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'

type T = TranslateNS<'conversation'>

/* jscpd:ignore-start -- dsh-client-ui-tool builds the same labels but does not
 * export them, and the npm package runs on its released build. */

/**
 * Localize the diff card.
 * @param t - conversation translator.
 * @returns toolbar and expansion labels.
 */
export function diffLabels(t: T): DiffBlockLabels {
  return {
    codeLabel: t('codeBlock.title'),
    wrapLabel: t('codeBlock.wrap'),
    unwrapLabel: t('codeBlock.unwrap'),
    copy: t('copy'),
    copied: t('copied'),
    collapseAria: t('diff.collapseAria'),
    expandAria: count => t('diff.expandAria', { count }),
    collapse: t('collapse'),
    expand: count => t('diff.expandRest', { count }),
  }
}

/**
 * Localize the terminal card.
 * @param t - conversation translator.
 * @returns status, copy, and expansion labels.
 */
export function terminalLabels(t: T): TerminalBlockLabels {
  return {
    commandLine: n => t('terminal.commandLine', { n }),
    signal: signal => t('terminal.signal', { signal }),
    exitCode: code => t('terminal.exitCode', { code }),
    noExitCode: t('terminal.noExitCode'),
    running: t('terminal.running'),
    failed: t('terminal.failed'),
    done: t('terminal.done'),
    copy: t('copy'),
    copied: t('copied'),
    noOutput: t('terminal.noOutput'),
    collapseAria: t('terminal.collapseAria'),
    collapse: t('collapse'),
    expandAria: n => t('terminal.expandAria', { n }),
    expand: n => t('terminal.expandRest', { n }),
  }
}
/* jscpd:ignore-end */
