# Plan — ifc.nvim

## Phase 1 — Schema lookup (DONE)

- [x] Vendor released IFC4 schema (`IFC4_ADD2_TC1.exp`, 776 entities)
- [x] EXPRESS parser: strip ABSTRACT/SUPERTYPE clauses, exclude INVERSE attrs, skip WHERE/UNIQUE/DERIVE
- [x] Inheritance flattening (root-to-leaf, memoized, cycle guard)
- [x] Hover signatures with attribute names/types/optionality
- [x] Current-attribute bold in hover (cursor in arg list)
- [x] Reference annotation in args preview (`(#6: IFCAXIS2PLACEMENT3D)`)
- [x] Completion after `=` (776 entity names)
- [x] Diagnostics: arity, abstract, unknown, unresolved refs
- [x] Validate against real IFC4 file (133 entities, 0 mismatches)
- [x] VS Code extension (bundled server + schema, .vsix installed)

## Phase 2 — Verification & polish (NEXT)

- [ ] **VS Code instance-graph panel click-through** — full quit + reopen, run
      `IFC: Instance graph visualization`; expect `webview message: ready
      (script v5)` + the ascii tree lines in the IFC-LSP channel (0.4.0).
      If the webview still fails, pivot the visualization to the output
      channel (fallback already ships).
- [ ] Launch the extension in a real VS Code session; verify hover, diagnostics,
      completion, document symbols, definition, references end-to-end
- [ ] Verify the Neovim plugin in the user's real AstroNvim config
- [x] Fix the hover attribute-highlight for reference sites (show which attribute
      the referenced entity occupies)
- [x] Attribute highlight for reference lists `(#9, #10)` (same code path)
- [x] Check `vim.g.mapleader` handling in the user's config (AstroNvim sets " ") —
      ftplugin reads `vim.g.mapleader`; fallback fixed to the Neovim default `\`

## Phase 3 — Neovim extras

- [x] Tree-sitter grammar for Neovim — `tree-sitter/ifc/` (grammar.js, generated
      parser, `parser/ifc.dylib`, `queries/ifc/highlights.scm`), wired into
      `init.lua`; headless-verified. Remaining: capture review in a live session.
- [ ] Folding via the tree-sitter tree (entities/header) — once the grammar is
      reviewed
- [ ] `:IfcSymbols` command (document symbols) as an alternative to the keymap
- [ ] Code lens / references lens for `#n` references

## Phase 4 — VS Code packaging

- [ ] Publish to the VS Code Marketplace: publisher account, icon, README polish,
      license, `vsce publish`
- [ ] Add a CI workflow (build + test + package on push)
- [ ] Add extension settings (e.g. `ifc.schemaPath` to override the bundled schema)

## Phase 5 — Schema maintenance

- [ ] Bump schema version support (IFC2x3, IFC4x3) via `IFC_SCHEMA_PATH` env var
      (already supported) or a config setting
- [ ] Add a schema-version badge to the hover ("IFC4", from FILE_SCHEMA header)
- [ ] Track schema updates (IFC4.3 releases)

## Approaches considered and rejected

- **IFC4x3 dev schema** — mismatches real files; rejected in favor of released IFC4.
- **IFC.json** (11 MB, class descriptions) — lacks attribute lists; not vendored.
  Could be used later for descriptions in hover.
- **XSD** — same inheritance-chain work as EXPRESS, no advantage.
- **Full EXPRESS parser** (WHERE constraints, DERIVE, functions) — unnecessary;
  attribute extraction is 80% of the value at 10% of the cost.
- **Declarative `contributes.languageServer` in VS Code** — does not exist; the
  programmatic client is the only supported route.

## Success criteria for this phase

- Extension runs in VS Code with all features working
- Hover shows current attribute in bold + reference annotation
- Diagnostics flag arity mismatch on a bad file
- 42 tests pass, vsix rebuilt and reinstalled after each change

## Phase 2b — Dynamic schema linking (DONE)

- [x] Vendor IFC2X3_TC1.exp, IFC4x1.exp, IFC4x2.exp (all parse with the same parser)
- [x] Header extraction (`headerSchemaNames`)
- [x] Schema registry derived from `SCHEMA <NAME>;` declarations
- [x] Per-document schema resolution (cached)
- [x] Fallback to IFC4 + informational diagnostic for unknown schemas
- [x] `IFC_SCHEMA_PATH` override
- [x] Hover shows the schema version
- [x] Tests: header extraction, registry, case-insensitivity, fallback, per-document selection

## Phase 6 — Instance graph (DONE)

A `tree(1)`-style ASCII representation of the entity-instance relations around the
cursor, replacing the SVG-webview idea (works in TUIs as-is; no layout engine).

- [x] `lsp/src/graph.ts`: `scanRefsInArg` (string-aware), `buildEntityGraph`
      (BFS, incoming + args, depth/maxNodes caps), `renderAsciiTree` (box-drawing
      glyphs, per-node cap + elision, cycle `∿` marker, width clip that never
      cuts a `#nn` token). Two-hop expansion only for IfcRoot-rooted (named)
      entities; rooted instance Names shown in bold after `#n` (`**name**`,
      rendered bold by each client)
- [x] `ifc/entityGraph` custom request (position or explicit `ref` root; returns
      structured nodes + the rendered ASCII)
- [x] Hover: depth-1 ASCII graph block in both editors
- [x] Neovim: `lua/ifc/graph.lua` float, `:IfcGraph` + `<leader>ig` — `<CR>`
      jumps to the `#n`, `r` re-roots, `q` closes (no plugin deps)
- [x] VS Code: `IFC: Instance graph visualization` webview panel (`<pre>` monospace,
      live-updates on selection) — built, installed, extension activation and
      server spawn verified in a real session; panel click-through still pending
- [x] Tests: 7 unit/snapshot tests (graph) + 3 RPC tests; suite 21 → 42

Decisions: render server-side (identical bytes in every client, snapshot-testable);
edge labels carry the attribute of the referencing entity (why the link exists);
scale guards are per-node caps + depth, not unbounded traversal.
