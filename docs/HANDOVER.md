# Handover — ifc.nvim

## Project

Neovim plugin + editor-agnostic LSP server for IFC STEP Part 21 files (`.ifc`, ISO 10303-21).
Navigation (symbols, definition, references, highlight), syntax highlighting, and
schema-aware intelligence (hover signatures, completion, diagnostics) for the released IFC4 schema.

**Repo**: `/Users/jakob/src/ifc.nvim`
**Current state**: working, tested (51 tests), VS Code extension installed (v0.4.3, display name "IFC-LSP")

## Dynamic schema linking (DONE)

The server loads the schema matching the file's `FILE_SCHEMA` header:
- Registry derived from the `SCHEMA <NAME>;` declaration in each vendored `.exp` file.
- `lsp/schema/`: IFC2X3_TC1.exp (653), IFC4_ADD2_TC1.exp (776), IFC4x1.exp (801), IFC4x2.exp (816).
- Header extraction: `FILE_SCHEMA(('IFC4'))` → `['IFC4']` (first matching name wins).
- Unknown schema → IFC4 fallback + informational diagnostic.
- `IFC_SCHEMA_PATH` env var forces a specific schema.
- Hover shows the schema version ("IFC4") in the header line.
- Per-document schema resolution (cached per document per name).

## Architecture

```
├── lsp/                  # TypeScript LSP server (vscode-languageserver, node)
│   ├── schema/           # vendored IFC schemas (.exp) + attribution
│   ├── src/
│   │   ├── parser.ts     # Part 21 lexer/parser (header/data, strings, parens, comments, BOM)
│   │   ├── schema.ts     # EXPRESS parser → flattened attribute index; SchemaIndex.rooted()
│   │   ├── graph.ts      # instance graph: buildEntityGraph + renderAsciiTree (tree(1) style)
│   │   ├── server.ts     # LSP handlers incl. ifc/entityGraph + hover graph block
│   │   ├── docs.ts       # official docs fetch + HTML parse + disk cache (hover)
│   │   └── entityPaths.ts# generated entity -> docs package map per release
│   │   └── types.ts      # shared types
│   └── test/             # 51 tests: parser (8), schema (14), graph (8), server (14), docs (7)
├── lua/ifc/init.lua      # Neovim setup (vim.lsp.config + enable + tree-sitter wiring)
├── lua/ifc/graph.lua     # instance-graph floating window (Enter/r/q)
├── lua/ifc/doc.lua       # :IfcDoc persistent documentation pane (follows cursor)
├── ftdetect/ifc.vim      # .ifc filetype detection
├── ftplugin/ifc.lua      # keymaps (<leader>is/id/ir/ih/ig) + :IfcGraph + indentation
├── syntax/ifc.vim        # vim syntax highlighting
├── tree-sitter/ifc/      # grammar.js, generated parser, queries/ifc/highlights.scm
├── parser/ifc.dylib      # compiled tree-sitter parser (copied to root for init.lua)
├── vscode/               # VS Code extension ("IFC-LSP", versioned 0.x)
│   ├── src/extension.ts  # client: webview graph panel + IFC-LSP output channel
│   ├── server/server.js  # esbuild bundle of the LSP server
│   ├── server/schema/    # copy of the .exp schemas
│   ├── syntaxes/ifc.tmLanguage.json
│   ├── README.md         # extension README (packaged into the .vsix)
│   └── LICENSE           # MIT (Jakob Beetz, 2026)
└── examples/sample.ifc   # schema-correct example (11 entities, all arity-valid)
```

## Key decisions

- **Released IFC4 schema** (`IFC4_ADD2_TC1.exp`, 776 entities) — not the IFC4x3 development
  schema, which mismatches real files (e.g. `IFCWINDOWTYPE` arity differs). Validated
  against a real IFC4 example: 133 entities, 0 arity mismatches.
- **EXPRESS parsing**: targeted parser, not a full EXPRESS grammar. Strips
  `ABSTRACT SUPERTYPE OF`/`SUPERTYPE OF` clauses, excludes `INVERSE` attributes
  (not instantiated as positional args), skips `WHERE`/`UNIQUE`/`DERIVE` blocks.
  Inheritance flattened root-to-leaf with memoization + cycle guard.
- **Push-based diagnostics** (`textDocument/publishDiagnostics`) on didOpen/didChange.
- **Exact arity rule**: STEP entities must have the same number of arguments as the
  schema's forward attributes (`$` for missing). Verified against real files.
- **Bundled VS Code extension**: esbuild bundles the server + copies the schema
  into `vscode/server/` — the .vsix is self-contained; MIT LICENSE + README bundled.
- **Instance graph rendered server-side**: one ASCII string per graph; each client
  renders it (markdown bold in hover, extmark-bold float in Neovim, DOM-node
  `<strong>` in the VS Code webview). Snapshot-testable; identical bytes everywhere.

## What works

- Parser: real IFC4/IFC2X3 files (BOM, `/* */` comments, `#1 =` with spaces,
  multi-line entities incl. **multi-line STEP strings**, `''` string escapes,
  nested parens, lists). Real 130-entity file parses cleanly with 0 errors.
- Schema lookup: 4 schemas, flattened attributes, optional flag, abstract flag,
  `rooted()` (IfcRoot-descendant check used by the graph).
- LSP: documentSymbol, hover (schema signature + current-attribute bold + reference
  annotation `(#6: IFCAXIS2PLACEMENT3D)` + depth-2 instance-graph block), definition,
  references, documentHighlight, completion after `=`, diagnostics (arity, abstract,
  unknown, unresolved refs).
- Neovim: filetype detection, LSP attach, keymaps, syntax highlighting, tree-sitter
  parser. `setup()` also starts tree-sitter highlighting (FileType autocmd plus an
  immediate start for already-loaded ifc buffers, since lazy `ft` loads setup after
  the triggering FileType event).
- Instance graph (`ifc/entityGraph` custom request): incoming (who references me)
  and outgoing (my arguments) `#n` relations around a root entity, each edge
  labeled with the attribute of the referencing entity. **Two-hop expansion only
  for named (IfcRoot-descended) entities**; geometry leaf types shown once.
  Rooted-entity instance Names render in **bold after the `#n`** (server emits
  `**name**`; each client renders it bold). Surfaces:
  - hover: depth-2 ASCII block (both editors);
  - Neovim: `:IfcGraph` / `<leader>ig` float — `<CR>` jumps to the `#n`, `r`
    re-roots, `q` closes (no plugin deps); bold via highlight group;
  - VS Code: `IFC: Instance graph visualization` webview panel + the graph is
    also printed to the IFC-LSP output channel as a fallback surface.
- Documentation pane (hover content, following the cursor):
  - Neovim: `:IfcDoc` (global command, toggle) opens a 62-column right split that
    updates on CursorMoved/BufEnter (120 ms debounce). Renders plain text: code
    fences dropped, backticks/`**` stripped, bold via extmarks (`IfcDocBold`).
    Verified headless: 18 lines for `#1`, follows `#9`, toggles off, placeholder
    on header lines.
  - VS Code: `IFC: Documentation` webview panel beside the editor, refreshed on
    selection/active-editor/document changes (120 ms debounce). Own webview
    renderer (DOM nodes, no innerHTML): bold, inline code, fenced code blocks with
    bold names. Renderer unit-tested against a real hover payload.
- Official documentation in hover (`lsp/src/docs.ts`): entity definition plus the
  description of the attribute under the cursor, fetched from the buildingSMART
  release pages via the `Standards-builds` raw mirror and cached under
  `~/.cache/ifc-lsp/docs/<SCHEMA>/<ENTITY>.json` (per-release packages mapped in
  the generated `entityPaths.ts`). Text verbatim, CC BY-ND 4.0, shown with a
  source link; never redistributed. `IFC_DOCS=0` disables, `IFC_DOCS_CACHE` and
  `IFC_DOCS_TIMEOUT` tune it. Hover waits 900 ms for a cold fetch; the fetch
  continues in the background and lands in the cache.
  - verified live: IFC4 definition + inherited `PredefinedType` description;
    IFC2X3 definition; IFC4X1/IFC4X2 pages parse with 33 attribute descriptions.
- VS Code: extension activates cleanly (`onLanguage:ifc`, onCommand), spawns the
  bundled server, exposes an IFC-LSP output channel that logs every graph and
  docs request (skip reasons, request/response, webview errors).

## Known failures / limitations

- **VS Code instance-graph panel: final verification pending (see Todos)** — the
  panel has gone through four debug releases (0.2.1 → 0.4.0); the pipeline is
  proven end-to-end in logs but the rendered webview still needs one confirmed
  click-through after a full quit + reopen. If it fails, the graph is already
  readable in the IFC-LSP output channel (0.4.0 fallback).
- **VS Code documentation panel: UI click-through pending (same reason)** —
  v0.4.2 is packaged and installed; the TypeScript client, webview renderer and
  manifest are verified without a UI, but the harness has no macOS Accessibility
  permission, so the panel was not opened in a live window. Reload the window and
  run `IFC: Documentation` once; the IFC-LSP output channel logs
  `docs panel created`, `docs <- N chars at L:C`.
- **Grammar not tokenized in VS Code** — validated via `parseRawGrammar` only.
- **No formatting, rename, or code lens** — by design, out of scope.
- **Schema not updated** — pinned to the released schemas vendored in `lsp/schema/`
  (IFC2X3_TC1, IFC4_ADD2_TC1, IFC4x1, IFC4x2). IFC4x3 is not supported, so the
  IFC4X3 Markdown documentation source is not used.
- **Docs need network on first hover** — the per-entity page is fetched once and
  cached; `IFC2X3` has entity definitions only (its pages carry no per-attribute
  prose).
- **Extension icon missing** — Marketplace publishing needs an icon (see Todos).

## Known bugs fixed during this work

- `argStarts` pointed at untrimmed arg start — fixed; hover attribute highlight correct.
- `UNIQUE` split in schema parser cut mid-attribute-type — fixed (line-start anchor).
- `SUBTYPE OF` regex matched `SUPERTYPE OF` — fixed (`\b` boundary).
- `.vscodeignore` excluded `out/` (the compiled extension) — fixed.
- Instance graph: recursed nodes dropped their edge label — now carries the site text.
- Lua float: stale-local (`request_graph` forward declaration) — fixed.
- `vim.list_slice` with negative index returns `{}` (nvim quirk) — removed.
- `annotateRefs` double-annotated bare-ref args — skips refs followed by space/colon.
- **Multi-line STEP strings** broke tree lines (bold `**` pair split across lines and
  `g is not defined` in the webview) — `clip()` collapses `\r\n\t` runs to a space;
  a tree line is always one physical line.
- VS Code webview: lost first payload (ready race) — webview posts `ready`; extension
  posts the graph only after. Function-replacer renderer threw in the webview
  sandbox — now DOM-node rendering (textContent/`<strong>`), no `innerHTML`.
- VS Code restores stale webview panels with old scripts — the command now disposes
  and recreates the panel; webview self-identifies (`ready (script v5)`).
- Twice: backticks inside a template literal in `extension.ts` broke `tsc` — never
  put `` ` `` in the webview HTML template comments.

## How to resume

```sh
cd lsp && npm install && npm run build && npm test   # 51 tests
cd ../vscode && npm install && npm run compile && npm run package   # rebuild vsix
"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" --install-extension ifc-lsp-0.4.3.vsix
```

Neovim: `require("ifc").setup()` (lazy.nvim: `ft = "ifc"`).

## Todos

- [ ] **VS Code graph panel: one confirmed click-through.** Full quit VS Code
      (Cmd+Q), reopen, open an `.ifc` file, cursor on an entity, run
      `IFC: Instance graph visualization`. Expect in **Output → IFC-LSP**:
      version line, `panel created`, `webview message: ready (script v5)`,
      `entityGraph <- N chars, M lines` **and the ascii tree lines**. If the
      panel still fails, pivot: drop the webview, keep the output-channel
      fallback (already shipping in 0.4.0). See `vscode/src/extension.ts`.
- [x] Dynamic schema linking based on FILE_SCHEMA header
- [x] Instance graph: server + hover + Neovim float + VS Code panel pipeline
- [x] Hover attribute-highlight for reference sites (incl. reference lists)
- [x] Rooted two-hop expansion + bold instance Names (`**name**`)
- [x] `vim.g.mapleader` fallback in ftplugin (was `" "`, now the Neovim default `\\`)

## Todos (original list)

See `docs/PLAN.md` for the full plan. Top items:
1. ~~Launch the extension in VS Code and verify hover/diagnostics/completion~~ —
   activation, server spawn and graph requests verified in a real session; the
   graph-panel click-through remains (see Todos above).
2. ~~Verify the Neovim plugin in the user's real AstroNvim config.~~ — done via
   `~/.config/nvim/lua/plugins/ifc.lua` (`dir = "~/src/ifc.nvim"`, `ft = "ifc"`):
   LSP attaches on first open, hover/definition work, `:IfcGraph` float renders,
   tree-sitter highlighting active (`vim.treesitter.highlighter.active`).
3. ~~Add a tree-sitter grammar for Neovim~~ — done: `tree-sitter/ifc/` (grammar.js,
   generated parser, compiled `parser/ifc.dylib`, `queries/ifc/highlights.scm`),
   wired into `init.lua`; headless-verified that the parser registers and parses.
   Still pending: query/capture review in a live session.
4. Publish the extension (Marketplace) — needs a publisher, icon, README polish.
5. Update sample.ifc + tests when the schema is bumped.
