/** Replaceable machine access of the service. */
import { forward, thisHost, type NetworkHost } from './addresses.ts'

/** This machine and its forwarder, replaceable in tests. */
export const internals: { host: NetworkHost; forward: typeof forward } = { host: thisHost, forward }
