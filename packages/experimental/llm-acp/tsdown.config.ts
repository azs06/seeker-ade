/** Build the Host adapter, the browser card, and the effort id format the model picker shares. */
import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js', 'lib/types/ultracode.js'], { hostPhase: true })
