# Inspect Ethereum connections locally

Start a local DCN chain server with on-demand reads, free-tier RPC limits and the `scope=demand` graph endpoints. Keep the launcher's temporary `client.json` outside the working tree, owned by your account and readable only by you. It contains the local port, project and token. Studio reads it on the server for each request.

The Studio fork uses the local SDK commit `ed854af`. With the SDK built and dependencies installed, run the following commands from the Studio directory.

```sh
npm run build
DCN_LOCAL_DEMAND_CLIENT=/absolute/path/to/client.json \
  HOST=127.0.0.1 PORT=5198 ORIGIN=http://127.0.0.1:5198 node build/index.js
```

Open [Explorer](http://127.0.0.1:5198/) to see the example range. With the local client configured, the **Explorer** link opens the trace search. **PT Studio** still opens the visual editor. Published PT data requires a separate local `DCN_LOCAL_PT_URL` ending in `/chain`. Leave `DCN_LOCAL_DEMAND_CLIENT` unset for the usual Explorer workflow.

## Inspect a trace

1. Paste an Ethereum address, select **Incoming** or **Outgoing**, and enter a block number. An optional end block selects an inclusive range of up to 64 blocks.
2. **Check cache** reads the exact report and a one-hop graph of overlapping reports. Other addresses’ traces can reveal a connection even when the exact query is absent.
3. **Fetch missing traces** appears for a missing or partially covered range. It requests a single asynchronous address filter for the selected range and direction. This may spend RPC units. The server enforces its budget. The browser polls for completion, then rereads the local graph. **Resume polling** checks the same job without resubmitting it.
4. Select a frame to inspect the transaction hash, trace path, evidence ID, block hash and provider method. Open a peer to follow the same evidence in the opposite direction. Page controls read up to 50 frames at a time. **Copy link** shares the address, direction and block range.

A covered range means the local index retains reports for those blocks. The data can be incomplete or out of date. A failed operation, a successful operation rolled back by an ancestor and a frame with missing ancestors have distinct labels. An empty result only means the provider reported no matching frames for this query.

## Offline verification

```sh
npm run check
npm run build
DCN_CHROME_CHANNEL=chrome npm run explorer:check-demand
```

The browser check starts disposable loopback servers with fabricated traces. It blocks external requests and needs no credentials or provider account. With a Playwright Chromium installation, omit `DCN_CHROME_CHANNEL`.
