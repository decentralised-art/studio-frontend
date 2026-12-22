# Social Explorer

The root route combines worlds and smart contracts. The graph remains at `/explore?view=graph`. A direct contract link accepts `chain`, `address` and `tab`. The optional `compose=1` opens a local composition brief for that address after its details load. It signs and sends nothing.

## Discovery

The feed interleaves three sources for two kinds of work. A PT publication adds a smart contract with a PT Studio action. The index and PT registry share a card only when the chain, deployment address and transaction match. The local demo uses two independent test chains with the same chain number and keeps them separate. The opening selection is editorial. It does not rank popularity or time. Search examines the loaded selection, including addresses, operation names, signatures, connector names and edge roles. A complete address offers a direct route to the inspector.

- The existing EVM catalogue and creation index supply up to eight contracts. The PT feed supplies up to eight recent distinct publications. The Services catalogue provides paginated worlds. The graph remains the route for deeper contract queries.
- The separate Sepolia instance follows Canon and its related contracts. It does not expose PT operations. The three bundled worlds use a local musical study on either instance.
- Account views distinguish the world publisher, the PT owner and the deploying address. A deployer can itself be a contract. The local EVM and PT fixtures have separate identity namespaces even when chain numbers coincide.
- Filter routes use `?kind=worlds`, `?kind=contract`, `?feed=following`, `?feed=saved`, `?feed=accounts` and `?by=…`. Old `?kind=pt` links open smart contracts. Legacy `/worlds` and `/gallery` preserve world and score parameters.

## Accounts

- `GET /services/users` returns IDs. The Explorer reads the first 32 and fetches public profiles in small batches. When the directory is paginated, work addresses and social connections get extra lookups within a fixed budget. The directory is a selection. The registered Services ID must match the address to enable following. A display name, profile alias or deployer role alone cannot establish authorship.
- Explorer and the wallet profile at `/u/[id]` use the Services session. The current user's private lists come from `GET /services/social/following` and `GET /services/social/followers`. Following and unfollowing use `POST /services/social/follow` and `POST /services/social/unfollow`, with a read to confirm the new relationship. Another person's private counts are hidden. The older JSON preference path remains for legacy non-wallet account IDs. Demo clicks from the earlier browser-only version do not automatically follow accounts.
- Saved works remain local to the browser. The inspector and feed share the EVM saved list per chain. A saved item appears only when it is present in the loaded selection. Disposable chains are reset on restart.
- For local profiles, build the sibling `services-backend` fork and follow its `scripts/explorer-services.md`. Start `scripts/explorer-demo.mjs` as usual. **Use demo profile** authenticates the local test reader using SIWE. SQLite and the disposable wallets in the companion's ignored `target/explorer/<port>` survive a restart and are erased by a Cargo clean. Keep that folder private. All visitors to the same local demo share one reader identity. Use test data only. The separate Sepolia instance has no login or social writes.

## Connecting IPFS worlds

The seam is `WorldCatalogueSource` in `src/lib/worlds/catalogue.ts`. Today the Services implementation supplies list and item lookups. Pass the next adapter to `WorldBrowser` through its `source` prop after the new API is available. The UI expects validated public descriptors with a stable world ID, owner, version, supported surfaces, accepted inputs, bundle and manifest hashes, entry and optional preview URNs. Keep an immutable content reference separate from the logical world ID so that follows and shares have explicit version semantics.

Resolve IPFS content through the validated asset service. An IPFS origin alone does not establish authorship. Keep remote bundles in the existing sandbox with the Services SDK. Reserve first-party runtime permissions for bundled code. Before enabling a new source, test invalid manifests, unavailable gateways, version changes, iframe isolation, direct links and the existing Studio launch flow. No live IPFS resolver is enabled by this change.

## Local checks

With the disposable PT and EVM services running on port 5197, use `node scripts/check-social.mjs` and `DCN_CHECK_PT=1 node scripts/check-explorer.mjs`. With the separate read-only instance on port 5198, use `DCN_UI_PORT=5198 node scripts/check-social.mjs` and `node scripts/check-sepolia.mjs`. These checks accept `DCN_CHROME_CHANNEL=chrome`. The browser checks restrict traffic to the selected local origin. The Sepolia server makes public testnet reads.

For a test that writes to the local reader's follow list, start a separate demo on port 5207 with PT and the Services companion. Run `DCN_CHECK_PROFILE=1 DCN_UI_PORT=5207 node scripts/check-social.mjs`. It checks sign-in, follow, persistence after clearing browser storage, the public profile, unfollow and logout. Other ports refuse this test mode.
