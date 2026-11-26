# Plan — Dynamic schema linking

## Goal

Load the appropriate `.exp` schema for each IFC file, based on the `FILE_SCHEMA`
header — so hover signatures, completion and diagnostics match the schema version
the file was written against (IFC2x3, IFC4, IFC4.1, IFC4.2, …).

## How it works

```
FILE_SCHEMA(('IFC4'));  →  parse header item  →  "IFC4"
                                                      ↓
                          lsp/schema/registry  →  IFC4_ADD2_TC1.exp (SCHEMA IFC4)
                                                      ↓
                                    hover / completion / diagnostics
```

1. **Header extraction** — the parser already parses the `FILE_SCHEMA` header item.
   Extract the schema name from its argument: `FILE_SCHEMA(('IFC4'))` → `['IFC4']`.
   Take the first name that matches a vendored schema; fall back to the first name.
2. **Schema registry** — each vendored `.exp` file declares its own name via a
   `SCHEMA <NAME>;` line. The registry is derived at startup by scanning `.exp`
   files in `lsp/schema/` — no separate name→file mapping to keep in sync.
3. **Dynamic loading** — on `didOpen`/`didChange`, compute the header schema name,
   resolve it to a `.exp` file, load it (cached per schema name), and use it for
   hover/completion/diagnostics.
4. **Fallback** — if the header is missing/empty or the schema is unknown, fall back
   to IFC4 and surface a diagnostic: "Schema 'IFC4X3' not vendored — using IFC4".
5. **Explicit override** — `IFC_SCHEMA_PATH` env var (and `ifc.schemaPath` config)
   forces a specific `.exp` file, bypassing the header lookup.

## Schema files to vendor

| Header value | File | Entities | Status |
| ------------ | ---- | -------- | ------ |
| IFC2X3 | `IFC2X3_TC1.exp` | 653 | ✅ parses |
| IFC4 | `IFC4_ADD2_TC1.exp` | 776 | ✅ vendored, validated |
| IFC4X1 | `IFC4x1.exp` | 801 | ✅ parses |
| IFC4X2 | `IFC4x2.exp` | 816 | ✅ parses |

Skipped: `IFC4x3_RC*.exp` (development versions, not released). IFC4x2 is included
because it's a released schema and real files may use it.

## Changes

- `lsp/src/parser.ts` — add `headerSchemaNames(doc): string[]` (extract schema names
  from the FILE_SCHEMA header item).
- `lsp/src/schema.ts` — add `readSchemaName(text): string | null` (parse the
  `SCHEMA <NAME>;` line), `loadSchemaFor(name, schemaDir)` (resolve + load + cache),
  and `loadSchemaRegistry(schemaDir)` (scan .exp files, build name→path map).
- `lsp/src/server.ts` — per-document schema cache keyed by header schema name;
  hover/completion/diagnostics use the resolved schema; hover shows the schema version
  ("Schema: IFC4"); unknown schema → diagnostic + IFC4 fallback.
- `lsp/schema/` — vendor IFC2X3_TC1.exp, IFC4x1.exp, IFC4x2.exp (attribution in LICENSE.md).
- Tests: header extraction, registry resolution, fallback, per-document schema selection.

## Edge cases

- FILE_SCHEMA with multiple names → take the first that matches a vendored schema.
- FILE_SCHEMA missing → fall back to IFC4 (current behavior).
- Header value unknown (e.g. 'IFC4X3') → diagnostic + IFC4 fallback.
- `IFC_SCHEMA_PATH` set → always used, header lookup skipped.
- Schema file missing from registry → diagnostic + IFC4 fallback.

## Risks

- Schema files are ~270–380 KB each — loading is cheap, cached per session.
- The `SCHEMA` declaration line is the only in-file metadata used — it's a fixed
  position (line 26 of the released files) and matches the header value format.
- Header extraction must handle `FILE_SCHEMA (('IFC4'))` (spaces) and
  `FILE_SCHEMA(('IFC4','IFC4X1'))` (multiple).
