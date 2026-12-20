# Read a Sepolia contract

This is an opt-in, read-only browser session on 127.0.0.1. The standard demo on port 5197 remains private. The Sepolia session uses a separate build, an in-memory DCN server, PublicNode for Sepolia reads, dRPC as a secondary history reader and the Sourcify v2 API. Addresses, contract queries and call arguments leave the machine in this mode. Use only public data.

From the Studio fork with Node 22.13 and the local DCN API fork installed alongside it, run

```sh
npm run build:sepolia
npm run explorer:sepolia
```

Open [Afterimage II on Sepolia](http://127.0.0.1:5198/explore?chain=11155111&address=0xf9Ab4cA399A1e904Ed18bb4E4005dc92021C9eB6&tab=overview) or paste another deployed contract address into the directory. Ctrl+C stops the process. Use `DCN_BACKEND_DIR` to select the local contracts directory and `DCN_UI_PORT` to change the browser port. No account or signing key is needed. The RPC transport permits only named read methods, and the local API key is ephemeral and read-only.

## What the graph means

The server checks chain ID and genesis. It asks the Studio resolver for source, ABI, runtime and deployment metadata by address. Only an exact runtime match whose bytes agree with the finalized RPC state is used for automatic ABI discovery. Runtime agreement does not independently certify authorship or rebuild the compiler output.

- **Candidates** runs the existing DCN discovery module directly against that block. It inspects bytecode, standard proxy slots and eligible ABI getters. The first eight related addresses are checked for code. Addresses with no code are excluded from the contract graph and listed separately in Connections.
- **Calls** uses `trace_transaction` for the deployment transaction supplied by Sourcify. It checks the receipt, transaction position, block hash, creation target and call tree. A successful root deployment and complete successful trace are required. Nested creations such as Melody are supported. This is a sample from one provider, with no global index or replay guarantee. Factory calls, historical upgrades and later uses may be missing. Selectors are labelled from matching current ABIs when available.
- **Call** uses the DCN `/call` endpoint. The call result is discarded by the node. **Compose with this** exports evidence and an optional source snapshot for an agent. The browser never broadcasts or signs.

The normal API requires a validated execution profile for `/discover`, `/simulate` and execution history. The public endpoint did not expose the two required debug methods in this experiment. Those routes retain the original requirements. The separate Studio route `GET /dcn/sepolia/{address}?chain_id=11155111` assembles an inspection using the same read-only scanner and supplemental deployment evidence. It leaves registered roles and the execution index untouched. Run `node scripts/explorer-sepolia.mjs --baseline` separately to see the standard API behavior without this route.

To test a running session in Chrome, use `DCN_CHROME_CHANNEL=chrome node scripts/check-sepolia.mjs`. Set `DCN_SHOTS` to save a JSON record and browser screenshots. The test begins with Canon's address only. The default test requires a live deployment trace. Public nodes may prune access to historical receipts or traces even while current getters remain available.

## History availability and trust

The primary remains PublicNode for finalized state, source matching, getter reads, `eth_call` and canonical block checks. When deployment history is unavailable, the server can read the entire receipt and trace from [dRPC](https://sepolia.drpc.org). The backup receives only chain identification, public block heights and the public transaction hash. It cannot run contract calls or submit transactions. Use `npm run explorer:sepolia -- --publicnode-only` to skip this secondary reader.

The reader checks the chain ID and genesis at dRPC before requesting the receipt. It compares available receipt identities, checks transaction position, validates the deployment and call tree, reads the block twice on the selected provider and cross-checks the secondary block and transaction with PublicNode. The provider appears in the graph and export. A conflict or invalid response stops verification. A successful cross-check proves agreement on block membership, not independent replay of each call frame. A full PublicNode outage can still prevent an inspection.

On the normal Sepolia session the Explorer bridge permits configuration, source reads, inspection and read-only calls. API requests are restricted to the local origin. Browser response policies apply to Explorer documents and the bridge. The inspection handler admits three simultaneous requests and six initial tokens, replenishing one token every 2.5 seconds per process. Other API operations have separate limits. Keep these local servers on loopback. Origin checks do not authenticate local processes.

## Inspect an archived deployment

Run `npm run explorer:sepolia -- --archive` to allow a previously recorded trace if no enabled reader can supply the history and the primary can still confirm block membership. The supplied local launcher uses this option. Source, runtime bytecode, discovery, related code checks and function calls still use the network.

The optional [archive](../scripts/sepolia-archive.json) holds only the normalized call frames and identifying data from the earlier successful inspection of Afterimage at finalized height 12378732. The original deployment was at height 12368761. The reader matches chain, target, runtime hash and deployment metadata, then checks the canonical block hash and transaction position again. Conflicting evidence fails closed. This local file is a trusted recording. It cannot establish the correctness of individual frames on its own. The UI and export identify archived calls. The browser test accepts the recording only with `DCN_CHECK_ARCHIVE=1`.

On **Calls**, click `phrase(uint8)` to read the corresponding line in Canon. Use **Candidates** to inspect the current `source()` result separately. To compare voices, select the play button beside `score(uint8)`, enter 62 and choose **Call only**, then **Decimal bytes**.
