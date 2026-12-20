# Social Explorer

The root route combines worlds, performative transactions (PTs) and EVM contracts. The graph remains at `/explore?view=graph`. A direct contract link accepts `chain`, `address` and `tab`. The optional `compose=1` opens a local composition brief for that address after its details load. It signs and sends nothing.

## Discovery

The page mixes media. It opens with a world, the contract with the most outgoing links in this selection and a PT, then repeats the three sources. This order makes no claim about popularity or chronology. Search examines the loaded selection, including addresses, operation names, signatures, connector names and edge roles. A complete address offers a direct route to the inspector.

- The existing EVM catalogue and creation index supply up to eight contracts. The PT feed supplies up to eight recent distinct publications. The Services catalogue provides paginated worlds. The graph remains the route for deeper contract queries.
- The separate Sepolia instance follows Canon and its related contracts. It does not expose PT operations. The three bundled worlds use a local musical study on either instance.
- Account views distinguish the world publisher, the PT owner and the deploying address. A deployer can itself be a contract. The local EVM and PT fixtures have separate identity namespaces even when chain numbers coincide.
- Saves and follows are browser preferences, scoped to the current origin. The inspector and feed share the EVM saved list per chain. A saved item appears only when it is present in the loaded selection. Disposable chains issue new addresses on restart.
- Filter routes use `?kind=worlds`, `?kind=pt`, `?kind=contract`, `?feed=following`, `?feed=saved`, `?feed=accounts` and `?by=…`. Legacy `/worlds` and `/gallery` preserve world and score parameters.

## Connecting IPFS worlds

The seam is `WorldCatalogueSource` in `src/lib/worlds/catalogue.ts`. Today the Services implementation supplies list and item lookups. Pass the next adapter to `WorldBrowser` through its `source` prop after the new API is available. The UI expects validated public descriptors with a stable world ID, owner, version, supported surfaces, accepted inputs, bundle and manifest hashes, entry and optional preview URNs. Keep an immutable content reference separate from the logical world ID so that follows and shares have explicit version semantics.

Resolve IPFS content through the validated asset service. An IPFS origin alone does not establish authorship. Keep remote bundles in the existing sandbox with the Services SDK. Reserve first-party runtime permissions for bundled code. Before enabling a new source, test invalid manifests, unavailable gateways, version changes, iframe isolation, direct links and the existing Studio launch flow. No live IPFS resolver is enabled by this change.

## Local checks

With the disposable PT and EVM services running on port 5197, use `node scripts/check-social.mjs` and `DCN_CHECK_PT=1 node scripts/check-explorer.mjs`. With the separate read-only instance on port 5198, use `DCN_UI_PORT=5198 node scripts/check-social.mjs` and `node scripts/check-sepolia.mjs`. These checks accept `DCN_CHROME_CHANNEL=chrome`. The browser checks restrict traffic to the selected local origin. The Sepolia server makes public testnet reads.
