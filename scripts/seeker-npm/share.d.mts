import type { networkInterfaces } from 'node:os'

export class ShareError extends Error {}

export function resolveShare(args: readonly string[], sources?: {
  interfaces?: ReturnType<typeof networkInterfaces>
  readStatus?: () => string
}): { args: string[]; tailscalePort?: number }

export function serveOnTailnet(port: number): Promise<() => void>
