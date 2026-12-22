# studio-frontend

This local fork adds [Explorer](http://127.0.0.1:5197/explore) and keeps the original visual editor as [PT Studio](http://127.0.0.1:5197/studio). The frontend talks to a local DCN contracts server through a limited read and simulation bridge.

## Private developer panel

Open `/developers` from the account menu. Sign in with an existing Services wallet on a local test instance. The owner can create projects, assign viewer or editor roles, set shared account and project limits, inspect recent activity and choose a simulated plan. Editors can manage their own keys. All members can review monthly usage, tariff breakdowns and CSV reports. Costs are illustrative. No payments are initiated.

Copy each secret once into your agent's secret store. The agent sends the project ID as `X-DCN-Project` and the secret as `X-DCN-Contracts-Key`. Rotation invalidates the previous secret immediately. Revoking a key, removing a member or demoting an editor can stop existing clients. The panel uses a separate Services session, never a project key, to manage access.

Use the default same-origin `/services` base. For local Studio, point `DCN_LOCAL_SERVICES_URL` to the loopback Services instance ending in `/services` and enable the team database there. For the private gateway, export a clean default build to a new directory and run the offline browser check.

```sh
npm run build
node scripts/export-developers.mjs .svelte-kit/private-panel
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome node scripts/check-developers.mjs .svelte-kit/private-panel
```

Serve `developers.html` at `/developers` and `_app/` at `/_app/` with standard JS and CSS content types, `X-Frame-Options: DENY` and `Cache-Control: no-store`. Keep the inline CSP hashes intact. On the same origin route `/services/auth/siwe/challenge`, `/services/auth/siwe/verify`, `/services/auth/me`, `/services/auth/logout` and `/services/developer/*` to Services. Configure this exact origin for SIWE. The standalone shell hides unrelated navigation. The browser check intercepts all requests and uses fabricated wallet signatures, accounts and usage.

## Try Explorer

For Ethereum mainnet evidence on the local C++ server, see [Search cached traces and inspect connections](docs/demand-explorer.md). This mode is enabled only with a private local client file.

For a real public testnet contract, see [read-only Sepolia mode](docs/sepolia.md). The private demo below uses separate data and a separate build.

Run `npm run explorer:demo` after building, or `npm run explorer:dev` for development. Follow the [demo and optional PT instructions](docs/explorer-demo.md) for the disposable network, example contracts and the two separate local EVM histories. Use `npm run explorer:check` in another terminal for the browser checks. Set `DCN_CHROME_CHANNEL=chrome` for installed Chrome and `DCN_CHECK_PT=1` when running the PT companion.

Open a contract by address or find it in the index. Compare declared roles, observed calls and candidates, then select an interface method and simulate it. **Compose with this** packages the brief, address, chain, interface, relationships, example calls and available evidence for an agent. Source text is optional. Review the context and copy the prompt or save Markdown or JSON. No wallet, agent call, publication or signature is triggered by exporting a context.

### Working in the Explorer

Press `/` to focus the contract directory. Drag the panel edges to resize them or hide either side. The browser remembers panel widths, visibility and the source preview. On narrow screens the two panel buttons open drawers. Escape closes a drawer or an expanded graph.

On **Overview**, select a contract to follow it. Click a method under a connected node to locate its use in the source preview. The lookup searches text in the main source file. Treat it as a reading aid, especially for overloads, inheritance or generated code. **Source** opens the full file. Use Cmd/Ctrl+F to filter lines, Enter and Shift+Enter to move between matches and Escape to clear the filter. The play button beside a function opens its argument form without executing it.

## Developing

Use Node `22.13.0` as pinned in `.nvmrc`:

```sh
nvm use
```

If your shell does not auto-load `nvm`, use the installed local runtime explicitly:

```sh
PATH="$HOME/.nvm/versions/node/v22.13.0/bin:$PATH" npm run check
```

Once dependencies are installed with `npm install`, start a development server:

```sh
npm run dev

# or start the server and open the app in a new browser tab
npm run dev -- --open
```

Run linter

```sh
npm run lint
```

Run the standard local verification set:

```sh
npm run check
npm run lint
npm test
npm run build
```

## Building

To create a production version of your app:

```sh
npm run build
```

## Use an existing local DCN server

Start the adapter with the following variables set **on the server**. Use the actual local port and active network. Supply `DCN_CONTRACTS_API_KEY` through the local process environment, with read and simulation permissions. Never put it in a frontend variable.

```sh
export DCN_CONTRACTS_URL=http://127.0.0.1:8787/contracts
export DCN_EVM_CHAIN_ID=31337
export DCN_EVM_PROJECT=local
HOST=127.0.0.1 PORT=5197 node build/index.js
```

The `/dcn` bridge also accepts a local base ending in `/chain/contracts`. For optional PT or account features use `DCN_LOCAL_PT_URL=http://127.0.0.1:PORT/chain` and `DCN_LOCAL_SERVICES_URL=http://127.0.0.1:PORT/services` with their respective ports. There are no hosted fallbacks in the local gateway. Original upstream deployment instructions elsewhere in this repository do not describe the fork.

See [source providers](docs/source-providers.md) for automatic Sourcify lookups, optional Etherscan fallback, local mirrors and confidence labels. Public lookups are disabled by default. A provider response describes the address at lookup time. Historical graph positions do not certify historical source code.

## Current chain lifecycle

The local SDK is pinned to `00146f2` (API specification `fda255d`). Studio has two entity libraries:

- **Network** lists published Sepolia connectors, transformations and conditions, discovered through chain events or verified nonzero chain addresses.
- **Local** lists the signed-in wallet's entities created on the simulation server, including creations made through the API outside this browser. Account discovery is filtered by both owner and the unpublished address `0x0`. Local entries are not added to public Toolbox profiles. Browser graphs and publication records are scoped by API URL and wallet.

**Create locally** creates an immutable entity on the server without a blockchain transaction. Transformation and condition editors use this action too. **Simulate** runs a created Local connector with its Local and Network dependencies on the server without gas. Published dependencies require their verified artifacts to be available on that server.

**Publish to the Network** separately publishes the owner's local dependencies before their parent, using wallet-approved transactions and Sepolia ETH for gas. **Execute on the Network** reads a published connector at a pinned block using `eth_call`; it does not send a paid wallet transaction. Its output retains `{block_number, block_hash, runner, registry, particles}`. Simulation returns particles without chain provenance.

Pending receipts and interrupted sends survive reloads in localStorage, scoped by API URL and wallet. Confirmed publications show their transaction hash, explorer link and contract address in Studio. The recovery field accepts a transaction hash from wallet activity. Web Locks serialize publication for the same API and owner. A mined receipt can precede safe-block execution and indexing: retry execution or confirmation without sending another publication. Publishing requires HTTPS or localhost and a browser supporting Web Locks.

Created definitions remain immutable. Runtime argument metadata uses `args_count`; public GET responses do not return editable Solidity source. Local visibility is scoped in Studio; the current server's GET endpoints remain public, so this is not a server-side confidentiality boundary.

Uploaded Worlds use the current SDK directly: `sdk.execute` returns `{block_number, block_hash, runner, registry, particles}`, and Worlds read `result.particles` for the output streams. `sdk.simulate` returns local output streams and remains a separate operation using the SDK's `decentralised.art.execute` permission. The services backend and frontend use the same pinned SDK.

Verification is offline by default. The optional live smoke test requires an explicitly supplied token and published connector fixtures; unit tests mock the server and wallet and send no transactions.

If bundled Playwright Chromium/ffmpeg are not installed, use existing Chrome without video recording:

```sh
PLAYWRIGHT_CHROMIUM_CHANNEL=chrome PLAYWRIGHT_VIDEO=off npm run test:e2e -- e2e/studio-local-network.spec.ts --workers=1
```

These selected browser tests intercept services/chain traffic and inject a mock wallet; they create no live entities or transactions.

Regenerate the API reference from the pinned SDK specification with `npm run docs:generate:chain`. Chain sign-in requests an EIP-4361 message for the browser origin, signs it exactly, and submits `{address, nonce, signature}`.
