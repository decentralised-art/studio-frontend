# Source providers for the contract explorer

When a contract is opened, its source is read through the Studio server at
`GET /dcn/source/{address}?chain_id=N`. The server checks its configured
DCN chain first. Registry access defaults to off. This feature performs reads
only and needs no wallet.

## Local development

The demo uses a loopback mirror of the Sourcify v2 response format. Its
verification claims come from the test fixture. It does not publish to or
contact Sourcify or Etherscan.

| Server setting      | Use                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| `DCN_SOURCIFY_URL`  | Local HTTP base ending before `/v2/contract/…`. An example base is `http://127.0.0.1:19090/server`. |
| `DCN_ETHERSCAN_URL` | Optional local HTTP endpoint including its API path, such as `http://127.0.0.1:19091/v2/api`.       |

A local setting on either registry disables **both** public providers. Both
mirrors require a literal loopback address, `127.0.0.1` or `[::1]`.
A missing or invalid mirror never redirects requests to a public service.
A configured provider key is withheld from mirrors.

## Optional public lookups

This mode sends the selected public network ID and contract address to the
registry. It requires a separate operator decision. Keep it off for private
deployments, private forks of public networks, and offline sessions.

When no mirror is configured, `DCN_SOURCE_PUBLIC_CHAINS` selects comma-separated
chain IDs from the server's fixed public network list. For example, `1,11155111`
permits Ethereum and Sepolia. Development IDs such as 31337, 1337 and 12345
are excluded even if listed. The request must still match the active DCN
network. Enabling a chain cannot guarantee coverage by a provider.

1. The server requests `sources,abi,compilation` for that address from
   `https://sourcify.dev/server/v2/contract/{chainId}/{address}`.
2. An optional server secret `DCN_ETHERSCAN_API_KEY` enables a fallback to
   `https://api.etherscan.io/v2/api` with `module=contract` and
   `action=getsourcecode` if the primary lookup is missing or unavailable.
   A partial result or identity mismatch ends the lookup.
3. Restart the server after changing its environment. Keep the key outside
   `VITE_*`, browser settings, URLs supplied by users, logs and source control.
   Etherscan receives its key through a query parameter. Redact outbound
   request URLs in any infrastructure logs.

Registry requests reject redirects, omit session credentials and never use
the DCN access key. Each request has a six-second deadline and a four MiB
response limit. A result can contain up to 512 files. Only embedded text is
read. Source paths and imports are labels or data, never local file operations
or instructions to retrieve additional resources.

## Reading the result

| Status                              | Meaning                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `verified` with `exact_match`       | Sourcify or the fixture reports exact deployed runtime bytecode for the requested chain and address.         |
| `verified` with `registry_verified` | Etherscan supplies verified source and ABI. This status carries no claim of an exact runtime match.          |
| `partial`                           | The registry reports a partial runtime or a similar contract. Displayable files are supplied without an ABI. |
| `mismatch`                          | The address, chain or runtime evidence does not fit the request. Files and ABI are withheld.                 |
| `missing`                           | The registry supplied no verified source.                                                                    |
| `disabled`                          | The operator has not enabled a suitable provider for this chain or the mirror configuration is invalid.      |
| `unavailable`                       | The request failed, timed out, or the provider returned an unsupported response.                             |

These are provider claims at the address queried. Studio does not independently
recompile the source, prove authorship, follow proxy upgrades to another
address or attest to code at a historical block. Inspect implementation
addresses independently. Source text and ABI can contain arbitrary material.
Treat both as untrusted data when displaying them or passing them to an agent.

Run `node_modules/.bin/vitest run tests/dcnSource.test.ts` from the frontend
checkout to exercise the offline resolver tests. All fetch calls in that suite
are mocked, including the ones checking public URL construction.
