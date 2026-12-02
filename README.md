# ifc.nvim


NeoVim and VS Code addon to navigate and author Industry Foundation Classes (IFC) instance files in the STEP Physical File Format (specific)


https://github.com/user-attachments/assets/fb28fc8b-2511-4580-b217-a41ac1df617c


Navigation, syntax highlighting and IntelliSense for **IFC STEP Part 21** files
(`.ifc`, ISO 10303-21) — plus an editor-agnostic language server.



### What you get in VS Code

| Capability | Surface | How to use it |
| ---------- | ------- | ------------- |
| Filetype + syntax highlighting | editor | Automatic for `*.ifc` |
| Hover signature (flattened attributes, focused argument) | editor hover | Hover an entity name or a `#n` reference |
| Official buildingSMART definition on hover | editor hover | Same hover; first fetch may take a moment, then cached |
| Entity-name completion | editor | Type after `=` |
| Go to definition (`#n` → entity) | editor | `F12` / `Cmd`-click on a reference |
| Find references, document highlight | editor | `Shift+F12`; occurrences highlight on cursor move |
| Diagnostics (arity, abstract, unknown entity, unresolved `#n`) | Problems panel + squiggles | Automatic on open/edit |
| Document outline | Explorer → Outline | One entry per `#n=ENTITY(...)` |
| Instance graph panel (`IFC: Instance graph visualization`) | Panel beside editor | Command Palette (`Cmd+Shift+P`) → `IFC: Instance graph visualization`; live ASCII `#n` relation tree around the cursor entity |
| Documentation panel (`IFC: Documentation`) | Panel beside editor | Command Palette → `IFC: Documentation`; hover content — signature, attribute count, instance graph — follows the cursor |

The extension is a self-contained .vsix (server bundled with esbuild, schema
included) — it installs and runs without the repository.



## Features

- **Syntax highlighting** for `.ifc` files (header keywords, entity names, references,
  strings, numbers, enums, missing values, comments).
- **Language server** (`lsp/`) with schema-aware intelligence:
  - Document symbols (one symbol per `#n=ENTITY(...)`)
  - Hover with the full attribute signature (`IfcWallStandardCase(GlobalId: IfcGloballyUniqueId, …)`)
  - Reference-site hover: which attribute of the containing entity a `#n` reference occupies (incl. reference lists like `(#9, #10)`)
  - Go to definition (`#n` reference → entity definition)
  - References and document highlight
  - Entity-name completion after `=`
  - Diagnostics: arity mismatch, abstract-entity instantiation, unknown entities,
    unresolved `#n` references
- **Dynamic schema lookup**: the schema matching the file's `FILE_SCHEMA` header is
  loaded automatically — IFC2X3, IFC4, IFC4X1, IFC4X2 (776–816 entities each,
  attributes flattened across the inheritance chain). Unknown schemas fall back to
  IFC4 with a diagnostic.
- **Instance graph** (`ifc/entityGraph`): incoming/outgoing `#n` relations around the
  entity under the cursor, drawn as a `tree(1)`-style ASCII diagram — in the hover,
  in a Neovim floating window (`:IfcGraph` / `<leader>ig`), and in the VS Code
  `IFC: Instance graph visualization` panel. Each edge is labeled with the attribute of the
  referencing entity that holds the ref.
- **Documentation pane**: the hover content kept in a side window while it follows
  the cursor — `:IfcDoc` in Neovim, `IFC: Documentation` in VS Code. Markdown and
  code-fence markers are stripped; bold entity names are rendered bold.
- **Official documentation on hover**: the buildingSMART entity definition and the
  description of the attribute under the cursor are fetched from the official
  release pages (IFC2X3, IFC4, IFC4X1, IFC4X2), shown verbatim with attribution,
  and cached locally. Set `IFC_DOCS=0` to disable.
- **Neovim shortcuts** and a **VS Code extension** (see below).

## Requirements

- Node.js 18+ (to run the LSP server)
- Neovim 0.11+ (for the Neovim plugin; uses `vim.lsp.config`/`vim.lsp.enable`)
- VS Code 1.85+ (for the VS Code extension)

## Install — Neovim

### 1. Build the language server

```sh
git clone https://github.com/jakob-beetz/ifc.nvim.git ifc.nvim
cd ifc.nvim/lsp
npm install
npm run build
```

### 2. Install the plugin

With [lazy.nvim](https://github.com/folke/lazy.nvim):

```lua
{
  "jakob-beetz/ifc.nvim",
  ft = "ifc",
  config = function() require("ifc").setup() end,
}
```

The plugin auto-detects the server at `<plugin>/lsp/dist/src/server.js`.

Without lazy.nvim, add the repo to your runtimepath and call setup:

```lua
require("ifc").setup()
```

### Shortcuts (buffer-local, `ifc` files only)

| Key          | Action                                  |
| ------------ | --------------------------------------- |
| `<leader>is` | Document symbols (Telescope if present) |
| `<leader>id` | Go to definition (reference → entity)   |
| `<leader>ir` | References at cursor                    |
| `<leader>ih` | Hover at cursor                         |
| `<leader>ig` | Instance graph (floating window)        |

`:IfcDoc` toggles a documentation pane beside the editor: it shows the hover
content (signature, attribute count, instance graph) for the entity under the
cursor and updates as the cursor moves; invoke it again to close.

The LSP provides diagnostics (arity mismatch, abstract entities, unknown entities,
unresolved references) automatically.

## Install — VS Code

The VS Code extension lives in `vscode/`. It spawns the same language server the
Neovim plugin uses.

### 1. Download the prebuilt extension (recommended)

Grab the packaged `.vsix` from [Releases](https://github.com/jakob-beetz/ifc.nvim/releases/latest) — no repository checkout or build required:

```sh
gh release download --repo jakob-beetz/ifc.nvim --pattern '*.vsix'
code --install-extension ifc-lsp-0.4.5.vsix
```

Or download [`ifc-lsp-0.4.5.vsix`](https://github.com/jakob-beetz/ifc.nvim/releases/download/v0.4.5/ifc-lsp-0.4.5.vsix)
and use **Extensions: Install from VSIX…** in VS Code.

### 2. Build from source

#### 2.1 Build the language server

```sh
cd ifc.nvim/lsp
npm install
npm run build
```

#### 2.2 Build and package the extension

```sh
cd ../vscode
npm install
npm run package   # compiles the client, bundles the server, copies the schema, packages the vsix
```

#### 2.3 Install the .vsix

```sh
cd vscode
npm run package        # bundles the server, copies the schema, packages the vsix
code --install-extension ifc-lsp-0.4.5.vsix
```

or, without the CLI, open VS Code and use **Extensions: Install from VSIX…**
(Command Palette, `Cmd+Shift+P`) and select `vscode/ifc-lsp-0.4.5.vsix`.

> **Note:** `code` is not on PATH by default. Either enable it via
> **Cmd+Shift+P → Shell Command: Install 'code' command in PATH**, or use the
> full path, e.g. on macOS:
> `"/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code" --install-extension ifc-lsp-0.4.5.vsix`
>
> The extension is bundled (server + schema + client) into a single .vsix, so it
> installs standalone — no repository checkout needed after install.

## Language server

The server speaks standard LSP over stdio. It is editor-agnostic — any LSP-capable
editor can use it by pointing at:

```
node <plugin>/lsp/dist/src/server.js
```

with filetype `ifc`.

### Features

| Feature | Request |
| ------- | ------- |
| Document symbols | `textDocument/documentSymbol` |
| Hover (schema signature) | `textDocument/hover` |
| Definition (`#n` → entity) | `textDocument/definition` |
| References | `textDocument/references` |
| Document highlight | `textDocument/documentHighlight` |
| Entity-name completion | `textDocument/completion` |
| Diagnostics (arity, abstract, unknown, unresolved refs) | pushed via `textDocument/publishDiagnostics` |
| Instance graph (`#n` relations, ASCII tree) | `ifc/entityGraph` (custom request) |

### Official documentation

Hover appends the buildingSMART definition of the entity and, when the cursor is
on an argument or a `#n` reference, the description of the attribute it occupies.
The text is fetched on demand from the official release builds (mirrored in
`buildingSMART/Standards-builds`), shown verbatim, and cached under
`~/.cache/ifc-lsp/docs/<SCHEMA>/<ENTITY>.json`.

| Variable | Effect |
| --- | --- |
| `IFC_DOCS=0` | disable documentation fetching (default: enabled) |
| `IFC_DOCS_CACHE` | cache directory override |
| `IFC_DOCS_TIMEOUT` | hover wait in ms before returning without docs (default 900; the fetch keeps running and fills the cache) |

IFC2X3 pages provide the entity definition only; IFC4/IFC4X1/IFC4X2 additionally
provide attribute descriptions. Documentation text is © buildingSMART
International Limited, CC BY-ND 4.0; it is displayed, never redistributed.

### Schema lookup

The server loads the schema matching the file's `FILE_SCHEMA` header automatically.
Vendored schemas in `lsp/schema/`:

| Header value | File | Entities |
| ------------ | ---- | -------- |
| `IFC2X3` | `IFC2X3_TC1.exp` | 653 |
| `IFC4` | `IFC4_ADD2_TC1.exp` | 776 |
| `IFC4X1` | `IFC4x1.exp` | 801 |
| `IFC4X2` | `IFC4x2.exp` | 816 |

The registry is derived at startup by reading the `SCHEMA <NAME>;` declaration in
each `.exp` file — no name→file mapping to keep in sync.

The schema is used for:

- **Hover signatures** — full attribute list with types (flattened across the
  inheritance chain, e.g. `IfcWallStandardCase(GlobalId, OwnerHistory?, Name?, …)`)
- **Arity diagnostics** — `expects N arguments (M optional) but has K`
- **Entity-name completion** — all entities in the active schema

The schema file is vendored as-is (CC BY-ND 4.0, attribution required — see
`lsp/schema/LICENSE.md`). Do not edit them.

**Override**: set `IFC_SCHEMA_PATH=/path/to/schema.exp` to force a specific schema
(bypasses the header lookup).

**Unknown schema**: if the header names a schema that is not vendored (e.g. `IFC4X3`),
the server falls back to IFC4 and reports a diagnostic.

### Development

```sh
cd lsp
npm install
npm run build   # compile TypeScript to dist/
npm test        # parser, schema, graph, server and docs tests (51 tests)
```

## Repository layout

```
├── lsp/                 # language server (TypeScript)
│   ├── schema/          # vendored IFC schemas (.exp) + attribution
│   ├── src/             # parser, schema parser, graph, server
│   └── test/            # parser, schema, graph and server tests
├── lua/ifc/             # Neovim plugin setup + instance-graph float
├── ftdetect/ifc.vim     # .ifc filetype detection
├── ftplugin/ifc.lua     # keymaps + indentation
├── syntax/ifc.vim       # vim syntax highlighting
├── vscode/              # VS Code extension
│   ├── src/extension.ts # client (spawns the server)
│   └── syntaxes/        # TextMate grammar
└── examples/sample.ifc  # schema-correct example file
```

## Support

Please support [Dion](https://github.com/Moult) and [aothms](https://github.com/aothms), to continue their earth-shattering work.

- [IfcOpenShell](https://github.com/IfcOpenShell/IfcOpenShell)
- [BonsaiBIM](https://github.com/Bonsai-Blender/BonsaiBIM)

## License

MIT. The vendored IFC schema is CC BY-ND 4.0 (buildingSMART International Limited) —
see `lsp/schema/LICENSE.md`.

Meant for education as an [OER](https://en.wikipedia.org/wiki/Open_educational_resources)
![OER Logo](img/OER_Banner_CC0.png)

## Inspiration and similar works

Special shoutout to **[Alan Rynne](https://github.com/AlanRynne)** for his IFC syntax
highlighting and developer tooling. His **IFC Syntax** extension has long been the
go-to way to make `.ifc` files readable in VS Code, and his early IFC language-server
work was an inspiration for this project.

| Project | Editor / form | Notes |
| --- | --- | --- |
| [IFC Syntax](https://marketplace.visualstudio.com/items?itemName=alanrynne.ifc-syntax) ([source](https://github.com/AlanRynne/ifc-developer-tools/tree/main/packages/ifc-syntax-vscode)) | VS Code | Alan Rynne's IFC syntax highlighting, folding and developer tooling |
| [ifc-syntax-server](https://github.com/AlanRynne/ifc-developer-tools/tree/main/packages/ifc-syntax-server) | LSP | Alan Rynne's early IFC language server |
| [IFC-Language-Server](https://github.com/NepomukWolf/IFC-Language-Server) | LSP | Schema-aware diagnostics, navigation, hover and completion |
| [tree-sitter-ifc](https://github.com/NepomukWolf/tree-sitter-ifc) | tree-sitter | Grammar for IFC STEP parsing and highlighting |
| [IFC-Syntax-Definition](https://github.com/iwacky/IFC-Syntax-Definition) | Sublime Text | Syntax definition for IFC files |
| [ifc-vim](https://github.com/Strike-F8/ifc-vim) / [vim-ifc](https://github.com/petrisch/vim-ifc) | Vim / Neovim | Vim syntax plugins for IFC |
| [atom-ifc](https://github.com/mitevpi/atom-ifc) | Atom | Syntax highlighting for IFC |
| [Notepad-plus-plus_Syntax](https://github.com/Teun1/Notepad-plus-plus_Syntax) | Notepad++ | IFC (plus Revit journal/notes) UDL definitions |
| [pygments-step](https://github.com/AECVerge/pygments-step) | Pygments | Lexers for EXPRESS and STEP Part 21 |
| [STEPcode](https://github.com/stepcode/stepcode) | Library/toolkit | Reference ISO 10303 implementation, EXPRESS → C++/Python |
