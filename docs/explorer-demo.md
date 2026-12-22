# Studio Explorer on a disposable EVM network

Run these commands from the local Studio fork with Node.js 22.13 or later. The local frontend, SDK and contracts backend dependencies must already be installed. The runner uses `../chain-backend/contracts` by default. Set `DCN_BACKEND_DIR` to an absolute path to the same directory if the repositories are in different folders.

To exercise just the network, index, sources and simulation, run the probe. It closes both HTTP listeners and exits when the checks pass.

```sh
node scripts/explorer-demo.mjs --probe
```

For a local development session, run the following command and open [Explorer](http://127.0.0.1:5197/explore) once Vite is ready.

```sh
npm run explorer:dev
```

If you already have a matching local Studio build, `npm run explorer:demo` serves that build. Set `DCN_UI_PORT` to change the browser port. Stop the runner with Ctrl+C. A restart creates new accounts, addresses and transaction hashes, so links to old addresses will no longer resolve.

## Try the score

The example contracts are original short musical studies for this demonstration. Their output is numerical. The name Afterimage identifies the sample in this temporary network.

1. Open Afterimage. Its source file imports three interfaces from `Voices.sol`.
2. Inspect the graph at blocks 7 and 8. The melody switches from Lattice to Meridian. The clock stays on Pulse and the timbre stays on Prism. With two levels visible, Meridian draws on Lattice and Prism draws on Halo.
3. Inspect the incoming links. EchoRoom and Nightfall both use Afterimage. Their contracts were deployed by a second local account.
4. Look at block 14. A single guest performance calls Halo directly without emitting a Solidity event or changing the melody. Its internal call appears in the execution trace.
5. Call `preview(uint256)` at step 2. At the final block you should get pitch 75, offset 5 and accent 47. Simulate `perform(uint256)` with the same argument. The trace shows storage writes. Calling `performances()` afterwards still returns 4.
6. Compare seven catalogue entries with eight indexed creations. Halo was deployed directly to Hardhat, outside the DCN publication flow.

## Scope of the demo

The runner uses an in-memory Hardhat EVM with chain ID 31337, a real local DCN API server, and an in-memory SQLite index covering 15 transactions. Two temporary wallets have test balances only. The frontend server gets a separate key limited to reads and simulations. The seed credentials stay in the launcher. No wallet configuration, live RPC, PT service or external registry is required.

The source server is a **local simulation of the Sourcify v2 response format**. The launcher compiles the embedded examples with Solidity 0.8.29 and compares both deployment input and on-chain runtime bytes before serving a source. The local match provides no evidence of a submission to a public registry. Public URLs, credentials and registry settings are excluded from the child process environment. The demo binds its HTTP listeners to 127.0.0.1.

The demo returns empty lists for the Services user and Worlds directories. It does not run a Services account server. Login, social features and publishing to a hosted account are unavailable.

## Optional PT Studio companion

The macOS test environment also includes the previous loopback-only C++ fixture. To exercise the original editor against it, point `DCN_DEMO_PT_ROOT` at that local test directory before starting Studio.

```sh
export DCN_DEMO_PT_ROOT="$HOME/Documents/Codex/2026-12-19/do-t/work/evm-round3"
node scripts/explorer-demo.mjs --probe
npm run explorer:dev
```

Open [PT Studio](http://127.0.0.1:5197/studio). The companion seeds an example connector named `local_line` and a transformation named `local_add`. For four steps the connector yields `[0, 3, 6, 9]`. The launcher verifies the initial event-stream frame, login, simulation, publication and execution before starting Studio. The browser does not receive the temporary publishing account. The optional profile supplies the Chain API only. No Services account, social backend or browser wallet is provisioned.

PT uses its own ephemeral Hardhat and a temporary directory. Both local networks report chain ID 31337 and have independent histories. The Explorer remains at 15 transactions. The launcher checks the local PT listener source and the pinned C++ server, library and Solidity compiler before use. The original source tree and stored PT data are left alone. A missing or mismatched fixture stops this optional mode. Run `unset DCN_DEMO_PT_ROOT` to return to the standalone EVM demo.
