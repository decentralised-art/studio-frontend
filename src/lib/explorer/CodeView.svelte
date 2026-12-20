<script lang="ts">
  import { untrack } from "svelte";
  import { saveText, type Source } from "./model";
  import Icon from "./Icon.svelte";
  let { source, demo, copy }: { source?: Source; demo: boolean; copy: (s: string) => void } =
    $props();
  const first = untrack(
    () =>
      source?.files.find((f) => f.path.endsWith(source?.contractName + ".sol"))?.path ||
      source?.files[0]?.path ||
      "",
  );
  let path = $state(first),
    search = $state(""),
    start = $state(0);
  const text = $derived(source?.files.find((f) => f.path === path)?.content || "");
  const lines = $derived(text.split("\n"));
  const filtered = $derived.by(() => {
    const result: { line: string; i: number }[] = [];
    const q = search.toLowerCase();
    lines.forEach((line, i) => {
      if (!q || line.toLowerCase().includes(q)) result.push({ line, i });
    });
    return result;
  });
  function tokens(line: string) {
    if (line.length > 4096) return [{ text: line, kind: "" }];
    const parts = line.split(
      /(\/\/.*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:pragma|memory|storage|returns|contract|view|pure|external|public|private|internal|function|payable|event|emit|require|mapping|address|uint\d*|int\d*|bytes\d*|bool|struct|string|import|interface|immutable|constructor|return|error|modifier|if|else|override|constant|for|while|revert)\b|\b\d+\b)/g,
    );
    return parts.map((text, i) => ({
      text,
      kind:
        !text || !(i % 2)
          ? ""
          : text.startsWith("//")
            ? "comment"
            : /^\d/.test(text)
              ? "value"
              : /^['"]/.test(text)
                ? "str"
                : "kw",
    }));
  }
</script>

<div class="panel">
  <div class="xrow pad wrap">
    <h2>Source code</h2>
    <div class="xrow wrap">
      <span class="pill" class:warn={source?.status !== "verified"}
        >{source?.status === "verified" && demo
          ? "Local sample"
          : source?.status || "Unavailable"}</span
      ><span class="sub">{source?.provider || ""} {source?.compiler || ""}</span>
    </div>
  </div>
  <div class="pad borderTop sub">
    {demo
      ? "This private network serves an example registry response from a local mirror. No public verification was requested."
      : source?.message || "Source could not be resolved."}
    {#if source?.url}<button class="textAction" onclick={() => copy(source!.url)}
        >Copy registry link</button
      >{/if}
  </div>
  {#if source?.files.length}
    <div class="xrow pad borderTop wrap">
      <select
        aria-label="Source file"
        bind:value={path}
        onchange={() => {
          start = 0;
          search = "";
        }}
      >
        {#each source.files as file (file.path)}<option value={file.path}>{file.path}</option
          >{/each}
      </select>
      <input
        type="search"
        aria-label="Filter source lines"
        placeholder="Find in this file"
        bind:value={search}
        oninput={() => (start = 0)}
      />
      <button class="tool" onclick={() => copy(text)}
        ><Icon name="copy" size={14} />Copy file</button
      >
      <button
        class="xicon"
        aria-label="Download source"
        onclick={() =>
          saveText((path.split("/").pop() || "Source.sol").replace(/[^\w.-]/g, "_") + ".txt", text)}
        ><Icon name="download" /></button
      >
    </div>
    <div class="listing">
      {#each filtered.slice(start, start + 450) as { line, i } (i)}<div>
          <span class="ln">{i + 1}</span>{#each tokens(line) as t, rowIndex (rowIndex)}<span
              class={t.kind}>{t.text}</span
            >{/each}
        </div>{:else}<span>No matching lines.</span>{/each}
    </div>
    <div class="xrow pad sub wrap">
      <span
        >{source.files.length} files · {lines.length} lines · {search
          ? filtered.length + " matches"
          : source.match}</span
      >
      {#if start > 0}<button class="tool" onclick={() => (start -= 450)}>Previous lines</button
        >{/if}
      {#if filtered.length > start + 450}<button class="tool" onclick={() => (start += 450)}
          >Next lines</button
        >{/if}
    </div>
  {:else}<p class="pad">
      Use the Interface tab to inspect any catalogue ABI or supply your own. The explorer never
      infers source code from bytecode.
    </p>{/if}
</div>

<style>
  .listing {
    background: #0b0f14;
    overflow: auto;
    max-height: 62vh;
    border-block: 1px solid var(--rule);
    padding: 17px 0;
    font: 13px/1.82 var(--mono);
    white-space: pre;
    tab-size: 4;
    color: #d4deea;
  }
  .listing > div {
    min-width: max-content;
    padding-right: 24px;
  }
  .listing > div:hover {
    background: #ffffff06;
  }
  .ln {
    display: inline-block;
    width: 58px;
    text-align: right;
    color: #78859a;
    padding-right: 18px;
    margin-right: 18px;
    user-select: none;
    border-right: 1px solid var(--rule);
  }
  .kw {
    color: #c6a9ff;
  }
  .comment {
    color: #8fabb0;
  }
  .value {
    color: #ffb57e;
  }
  .str {
    color: #7ee5ba;
  }
  input {
    flex: 1;
    min-width: 120px;
  }
  select {
    max-width: min(100%, 360px);
  }
</style>
