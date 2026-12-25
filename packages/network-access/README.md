---
description: "Open the Web UI to other devices over the local network or Tailscale, with switches in Settings."
kind: "package-reference"
---

# @deepseek-ai/dsh-network-access

## Summary

This package lets other devices open the Web UI while its server keeps listening on `127.0.0.1`. **Settings** > **Remote connection** gets one switch for the local network and one for Tailscale, which take effect without a restart. Signing in stays with [Remote connection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/remote-connection/README.md), whose QR code and login link follow the open address. The [ADE overlay](../../docs/guide.md#use-it-from-another-device) adds it.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Both switches are off by default. A change is saved in the DSH home (`storages/network_access.json`), so an address that is on opens again at the next start.

- **Local network** serves `http://<address>:<port>/` on one private IPv4 address of this computer. The connection is not encrypted.
- **Tailscale** serves `https://<computer>.<tailnet>.ts.net/` through [Tailscale Serve](https://tailscale.com/kb/1312/serve). While Tailscale waits for permission to use HTTPS, Settings shows its link.

Turning a switch off closes the address and the connections through it. When an address cannot be opened, or closes by itself, Settings shows the reason and **Try again**. Only a signed-in owner can see or change the switches.

The switches are locked when the server listens on another address, uses its own TLS certificate, or was started with `--public-url`. An address that a launcher opened, such as `npx seeker-ade --lan`, is shown as on and stays on for that run.

| Option | Default | Meaning |
|---|---|---|
| `publicUrl` | none | Root URL the Web server was started with |
| `launched` | `{}` | Root URLs by route, `lan` or `tailscale`, that a launcher opened for this run |
| `lanAddress` | the default route's address | Private IPv4 address of this computer to use |
| `tailscalePort` | `443` | HTTPS port on the tailnet name |

The plugin provides the `webApp` service that Remote connection reads, so both rows need the same isolation label:

```yaml
- insert:
    - id: network-access
      name: '@deepseek-ai/dsh-network-access'
      inject: [webStartup]
      isolate:
        webApp: network-access
      config:
        publicUrl: !!js ctx.webStartup.publicUrl
- id: remote-connection
  isolate:
    webApp: network-access
```

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[`src/addresses.ts`](src/addresses.ts) opens an address: a TCP forwarder to `127.0.0.1` at the same port, or `tailscale serve` in the foreground, which removes its own configuration when it ends. The Seeker ADE launchers use the same module. [`src/route.ts`](src/route.ts) runs one attempt at a time for each address, so an address is closed before it opens again. [`src/index.ts`](src/index.ts) is the `networkAccess` service: `watch` streams the state, and `set` saves and applies a change.

Connection accepts only the hosts it was configured with at startup, and reloading it would interrupt running Sessions. The service therefore listens to `webserver/authorize` before Connection. For a request whose `Host` is an address it opened, it refuses a foreign `Origin`, asks Connection to check the source as if the request had used the loopback address, and verifies the credentials against the original request, because login cookies belong to their host. Every other request goes to Connection unchanged.

When both addresses are open, the local network one is advertised: an HTTPS address makes Remote connection mark its cookies `Secure`, and browsers drop those on the HTTP address.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Remote connection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/remote-connection/README.md) — signing in, QR codes, pairing, and signed-in devices.
- [Connection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/README.md) — the source check and credential verification.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package opens network addresses and shows their state in Settings.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The folder dialog can open on the host computer** — the Web server chooses its folder picker at startup. When it chose the operating system's dialog, adding a Workspace from another device opens that dialog on the host computer. Starting with a launcher option such as `--lan` selects the in-page picker.
- **A new local address needs the switch** — after this computer joins another network, turn **Local network** off and on to use the new address.
- **One address for each local network** — with several private addresses and no default route among them, set `lanAddress` or start with `--lan=<address>`.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

`src/addresses.ts` is also copied into the `seeker-ade` npm package by `scripts/pack.ts`, which only strips types. Keep it free of package imports and of TypeScript syntax that emits code, such as parameter properties.

</details>
