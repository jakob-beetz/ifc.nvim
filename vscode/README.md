# IFC-LSP

Syntax highlighting, navigation and schema-aware IntelliSense for **IFC STEP
Part 21** files (`.ifc`, ISO 10303-21), via the bundled `ifc-lsp` server.

Built from the [ifc.nvim](https://github.com/jakob-beetz/ifc.nvim) repository.

## Features

**Language server**
- Hover — full entity signature (flattened across inheritance) with the
  attribute under the cursor highlighted; schema version (`IFC4`, …) shown
- Go to definition (`#n` → entity definition)
- References + document highlight for every `#n`
- Document symbols (outline) — one per `#n = ENTITY(...)`
- Entity-name completion after `=`
- Diagnostics — arity mismatch, abstract-entity instantiation, unknown
  entities, unresolved `#n` references
- Dynamic schema lookup from the file's `FILE_SCHEMA` header
  (IFC2X3, IFC4, IFC4X1, IFC4X2; unknown → IFC4 fallback + warning)

**Instance graph** — `IFC: Instance graph visualization`
- ASCII `tree(1)`-style diagram of the `#n` relations around the entity under
  the cursor: incoming references (`◀`, who references me) and outgoing
  arguments (`▶`), each edge labelled with the holding attribute
- Two-hop expansion only for named (IfcRoot-descended) entities; rooted
  instance Names shown in bold
- Live-updates as the cursor moves or the file is edited

**Documentation panel** — `IFC: Documentation`
- Keeps the hover content (signature, attribute count, instance graph) in a panel
  beside the editor
- Follows the cursor in the active `.ifc` editor, and refreshes on edits
- Includes the official buildingSMART entity definition and attribute description
  (fetched once per entity, cached locally; disable with `IFC_DOCS=0`)
- Markdown markers and code fences are rendered (bold names, code blocks) rather
  than shown raw

## Usage

Position the cursor on an entity or `#n`, then run the command palette and
`IFC: Instance graph visualization` or `IFC: Documentation`. Hover, definition,
references, symbols and diagnostics all work automatically once a `.ifc` file is
open.

## Options

The extension has no settings of its own. The server honours:

| Setting | Effect |
| --- | --- |
| `IFC_SCHEMA_PATH` (env) | Force a specific `.exp` schema, bypassing the `FILE_SCHEMA` header lookup |

## Install

Download the packaged extension from
[Releases](https://github.com/jakob-beetz/ifc.nvim/releases/latest):

```sh
gh release download --repo jakob-beetz/ifc.nvim --pattern '*.vsix'
code --install-extension ifc-lsp-0.4.5.vsix
```

Or download
[`ifc-lsp-0.4.5.vsix`](https://github.com/jakob-beetz/ifc.nvim/releases/download/v0.4.5/ifc-lsp-0.4.5.vsix)
and use **Extensions: Install from VSIX…** in VS Code.

## Build from source

```sh
cd ../lsp && npm install && npm run build     # build the server
cd ../vscode && npm install && npm run compile && npm run package
code --install-extension ifc-lsp-0.4.5.vsix
```

The `.vsix` is self-contained (server + schema bundled) — no repository
checkout needed after install.

## License

MIT. Vendored IFC schemas: CC BY-ND 4.0 (buildingSMART International Limited).
