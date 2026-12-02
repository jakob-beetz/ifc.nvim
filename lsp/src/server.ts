#!/usr/bin/env node
/**
 * IFC STEP Part 21 language server.
 *
 * Features:
 *  - textDocument/documentSymbol  (entity definitions)
 *  - textDocument/hover           (entity signature + arg preview)
 *  - textDocument/definition      (#n reference → entity definition)
 *  - textDocument/references      (#n reference → all occurrences)
 *  - textDocument/documentHighlight (#n → all occurrences)
 */
import {
  createConnection,
  ProposedFeatures,
  TextDocuments,
  TextDocumentSyncKind,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
  CompletionItem,
  CompletionItemKind,
  CompletionList,
  Diagnostic,
  DiagnosticSeverity,
  DocumentHighlight,
  DocumentHighlightKind,
  DocumentSymbol,
  Hover,
  Location,
  Position,
  Range,
  SymbolKind,
} from 'vscode-languageserver-types';
import { loadDefaultSchema, loadSchemaFor, SchemaIndex, SchemaAttribute } from './schema';
import { getDocs } from './docs';
import {
  parseDocument,
  headerSchemaNames,
  entitiesByRef,
  findReferenceOccurrences,
  positionToOffset,
  offsetToPosition,
} from './parser';
import { buildEntityGraph, renderAsciiTree } from './graph';
import type { EntityGraphParams, GraphNode } from './graph';
import type { IfcDocument, IfcEntity } from './types';

const connection = createConnection(ProposedFeatures.all, process.stdin, process.stdout);

const documents = new TextDocuments(TextDocument);

/**
 * Resolve the schema for a document, based on its FILE_SCHEMA header.
 * Falls back to the default (IFC4) when the header is missing or the schema
 * is not vendored. Returns the schema plus the resolved schema name.
 */
function resolveSchema(
  doc: ReturnType<typeof parseDocument>,
): { schema: SchemaIndex; name: string; fallback: boolean } {
  // Explicit override via environment variable always wins
  if (process.env.IFC_SCHEMA_PATH) {
    return { schema: loadDefaultSchema(), name: 'IFC_SCHEMA_PATH', fallback: false };
  }
  const names = headerSchemaNames(doc);
  for (const name of names) {
    try {
      return { schema: loadSchemaFor(name), name: name.toUpperCase(), fallback: false };
    } catch {
      // try next name
    }
  }
  // Fallback: default schema (IFC4)
  return { schema: loadDefaultSchema(), name: 'IFC4', fallback: names.length > 0 };
}

/** Per-document schema cache keyed by the resolved schema name. */
const docSchemaCache = new Map<string, { schema: SchemaIndex; name: string; fallback: boolean }>();

function getSchemaFor(uri: string, doc: ReturnType<typeof parseDocument>) {
  const resolved = resolveSchema(doc);
  docSchemaCache.set(uri, resolved);
  return resolved;
}

// ---------- helpers ----------

function findRefAt(text: string, pos: Position): number | null {
  const offset = positionToOffset(text, pos);
  const needle = /#(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = needle.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (offset >= start && offset < end) return parseInt(m[1], 10);
  }
  return null;
}

function findEntityAt(doc: IfcDocument, pos: Position): IfcEntity | null {
  // Positions compare lexicographically; no offset conversion needed, which
  // keeps this O(entities) instead of O(entities × document lines).
  for (const e of doc.entities) {
    const startsBefore =
      e.start.line < pos.line || (e.start.line === pos.line && e.start.character <= pos.character);
    const endsAfter =
      e.end.line > pos.line || (e.end.line === pos.line && e.end.character > pos.character);
    if (startsBefore && endsAfter) return e;
  }
  return null;
}

function entityRange(e: { start: Position; end: Position }): Range {
  return Range.create(e.start.line, e.start.character, e.end.line, e.end.character);
}

function markdownHover(value: string): Hover {
  return { contents: { kind: 'markdown', value } };
}

function rangeForRef(text: string, pos: Position, ref: number): Range {
  const offset = positionToOffset(text, pos);
  const end = offset + `#${ref}`.length;
  return Range.create(
    offsetToPosition(text, offset),
    offsetToPosition(text, end),
  );
}

// ---------- handlers ----------

connection.onInitialize(() => {
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Full,
      documentSymbolProvider: true,
      definitionProvider: true,
      referencesProvider: true,
      hoverProvider: true,
      documentHighlightProvider: true,
      completionProvider: { triggerCharacters: ['=', '(', '#'] },
    },
  };
});

connection.onInitialized(() => {});

connection.onDocumentSymbol((params) => {
  const text = documents.get(params.textDocument.uri)?.getText() ?? '';
  const doc = parseDocument(text);
  const result: DocumentSymbol[] = [];
  for (const e of doc.entities) {
    const range = entityRange(e);
    const symbol = DocumentSymbol.create(
      e.ref !== null ? `#${e.ref}` : e.name,
      e.name,
      SymbolKind.Class,
      range,
      range,
    );
    symbol.detail = e.name;
    result.push(symbol);
  }
  return result;
});

/** Find which top-level argument contains the cursor position (-1 if none). */
function findArgIndex(
  entity: { args: string[]; argStarts: Position[]; end: Position },
  pos: Position,
): number {
  for (let i = 0; i < entity.args.length; i++) {
    const start = entity.argStarts[i];
    const end = i + 1 < entity.args.length ? entity.argStarts[i + 1] : entity.end;
    const startsBefore =
      start.line < pos.line || (start.line === pos.line && start.character <= pos.character);
    const endsAfter = end.line > pos.line || (end.line === pos.line && end.character > pos.character);
    if (startsBefore && endsAfter) return i;
  }
  return -1;
}

/** Annotate references in an argument with the referenced entity's name. */
function annotateRefs(arg: string, byRef: Map<number, IfcEntity>): string {
  return arg.replace(/#(\d+)/g, (match, digits) => {
    const ref = parseInt(digits, 10);
    const target = byRef.get(ref);
    return target ? `#${ref}: ${target.name}` : match;
  });
}

/**
 * Format the entity signature for the hover. When highlightIndex >= 0, the
 * highlighted attribute is wrapped in **...** outside the code span so the
 * markdown renders it bold (bold markers inside a code span would show literally).
 * Returns markdown.
 */
function formatSignature(schema: SchemaIndex, entityName: string, highlightIndex = -1): string | null {
  const entity = schema.get(entityName);
  if (!entity) return null;
  const attrText = (a: SchemaAttribute): string => {
    const optional = a.optional ? '?' : '';
    const raw = a.type.replace(/^OPTIONAL\s+/i, '');
    return `${a.name}${optional}: ${raw}`;
  };
  const parts = entity.attributes.map(attrText);
  if (highlightIndex < 0 || highlightIndex >= parts.length) {
    return `\`${entity.name}(${parts.join(', ')})\``;
  }
  // Split the code span around the highlighted attribute.
  const before = parts.slice(0, highlightIndex).join(', ');
  const after = parts.slice(highlightIndex + 1).join(', ');
  const a = entity.attributes[highlightIndex];
  const optional = a.optional ? '?' : '';
  const raw = a.type.replace(/^OPTIONAL\s+/i, '');
  let out = before ? `\`${entity.name}(${before}, \`` : `\`${entity.name}(\``;
  out += `**${a.name}**${optional}: \`${raw}\``;
  if (after) out += `\`, ${after})\``;
  else out += `\`)\``;
  return out;
}

/**
 * Markdown block with a depth-2 ASCII instance-graph diagram around `ref`.
 * Empty string when the entity has no reference number (header items).
 */
function graphBlock(schema: SchemaIndex, doc: IfcDocument, ref: number | null): string {
  if (ref === null) return '';
  const graph = buildEntityGraph(doc, schema, ref, { depth: 2, maxNodes: 200 });
  if (!graph.nodes.has(ref)) return '';
  const ascii = renderAsciiTree(graph, { depth: 2, perNodeCap: 8, maxWidth: 60 });
  if (!ascii) return '';
  return `**Instance graph**\n\n\`\`\`text\n${ascii}\n\`\`\``;
}

/**
 * Official-documentation sections for a hover: the attribute description (when
 * the cursor is on an argument or reference) plus the source line, and the
 * entity definition, which callers append last ("bottom of the popover").
 * Empty when no documentation is cached or reachable yet.
 */
async function docsSections(
  schemaName: string,
  entityName: string,
  attribute: string | null,
): Promise<{ lines: string[]; definition: string[] }> {
  const docs = await getDocs(schemaName, entityName);
  if (!docs) return { lines: [], definition: [] };
  const lines: string[] = [];
  const attributeText = attribute ? docs.attributes[attribute] : undefined;
  if (attributeText) lines.push('', `**\`${attribute}\`**`, '', attributeText);
  if (attributeText || docs.definition) {
    lines.push('', `**Source:** buildingSMART ${schemaName} documentation (CC BY-ND 4.0) — ${docs.url}`);
  }
  const definition = docs.definition ? ['', '**Definition**', '', docs.definition] : [];
  return { lines, definition };
}

connection.onHover(async (params) => {
  const text = documents.get(params.textDocument.uri)?.getText() ?? '';
  const doc = parseDocument(text);
  const { schema, name: schemaName } = getSchemaFor(params.textDocument.uri, doc);
  const ref = findRefAt(text, params.position);
  if (ref !== null) {
    const target = entitiesByRef(doc).get(ref);
    if (target) {
      let referencedAttribute: string | null = null;
      const schemaEntity = schema.get(target.name);
      const lines = [`**\`#${ref}\`** — \`${target.name}\` (${schemaName})`];
      if (schemaEntity) {
        lines.push('', formatSignature(schema, target.name) ?? `${target.name}`);
        lines.push('', `${schemaEntity.attributes.length} attribute${schemaEntity.attributes.length === 1 ? '' : 's'} (${schemaEntity.attributes.filter((a) => a.optional).length} optional)`);
      } else {
        lines.push('', `\`${target.name}(${target.args.length} arg${target.args.length === 1 ? '' : 's'})\``);
      }
      const byRef = entitiesByRef(doc);
      const shown = target.args.slice(0, 6);
      const argsPreview = shown.map((a) => annotateRefs(a, byRef)).join(', ');
      if (argsPreview) lines.push('', `\`${argsPreview}\`${target.args.length > 6 ? ' …' : ''}`);
      // Which attribute of the containing entity does this reference occupy?
      const containing = findEntityAt(doc, params.position);
      if (containing) {
        const argIndex = findArgIndex(containing, params.position);
        if (argIndex >= 0) {
          const containingSchema = schema.get(containing.name);
          const attr = containingSchema?.attributes[argIndex];
          if (attr) {
            referencedAttribute = attr.name;
            lines.push('', `\`#${ref}\` fills **\`${attr.name}\`** (attribute ${argIndex + 1}) of \`${containing.name}\``);
          }
        }
      }
      const docSections = await docsSections(schemaName, target.name, referencedAttribute);
      lines.push(...docSections.lines);
      const gb = graphBlock(schema, doc, target.ref);
      if (gb) lines.push('', gb);
      lines.push(...docSections.definition);
      return markdownHover(lines.join('\n'));
    }
    return markdownHover(`**\`#${ref}\`** — unresolved reference`);
  }
  const entity = findEntityAt(doc, params.position);
  if (entity) {
    const schemaEntity = schema.get(entity.name);
    const name = entity.ref !== null ? `#${entity.ref}: ${entity.name}` : entity.name;
    const lines = [`**\`${name}\`** (${schemaName})`];
    const argIndex = findArgIndex(entity, params.position);
    let focusAttribute: string | null = null;
    if (schemaEntity) {
      lines.push('', formatSignature(schema, entity.name, argIndex) ?? `${entity.name}`);
      lines.push('', `${schemaEntity.attributes.length} attribute${schemaEntity.attributes.length === 1 ? '' : 's'} (${schemaEntity.attributes.filter((a) => a.optional).length} optional)`);
      if (argIndex >= 0 && schemaEntity.attributes[argIndex]) {
        const attr = schemaEntity.attributes[argIndex];
        focusAttribute = attr.name;
        lines.push('', `**${attr.name}** — ${attr.type.replace(/^OPTIONAL\s+/i, '')}${attr.optional ? ' (optional)' : ''}`);
      }
    } else {
      lines.push('', `\`${entity.name}(${entity.args.length} arg${entity.args.length === 1 ? '' : 's'})\``);
    }
    const docSections = await docsSections(schemaName, entity.name, focusAttribute);
    lines.push(...docSections.lines);
    const gb = graphBlock(schema, doc, entity.ref);
    if (gb) lines.push('', gb);
    lines.push(...docSections.definition);
    return markdownHover(lines.join('\n'));
  }
  return null;
});

connection.onDefinition((params) => {
  const text = documents.get(params.textDocument.uri)?.getText() ?? '';
  const doc = parseDocument(text);
  const ref = findRefAt(text, params.position);
  if (ref === null) return null;
  const target = entitiesByRef(doc).get(ref);
  if (!target) return null;
  return Location.create(params.textDocument.uri, entityRange(target));
});

connection.onReferences((params) => {
  const text = documents.get(params.textDocument.uri)?.getText() ?? '';
  const ref = findRefAt(text, params.position);
  if (ref === null) return [];
  const occurrences = findReferenceOccurrences(text, ref);
  const includeDeclaration = params.context?.includeDeclaration ?? true;
  let result = occurrences.map((pos) =>
    Location.create(params.textDocument.uri, rangeForRef(text, pos, ref)),
  );
  if (!includeDeclaration) {
    const doc = parseDocument(text);
    const decl = entitiesByRef(doc).get(ref);
    if (decl) {
      const declOffset = positionToOffset(text, decl.start);
      result = result.filter((loc) => positionToOffset(text, loc.range.start) !== declOffset);
    }
  }
  return result;
});

connection.onDocumentHighlight((params) => {
  const text = documents.get(params.textDocument.uri)?.getText() ?? '';
  const ref = findRefAt(text, params.position);
  if (ref === null) return [];
  const occurrences = findReferenceOccurrences(text, ref);
  return occurrences.map((pos) => ({
    kind: DocumentHighlightKind.Text,
    range: rangeForRef(text, pos, ref),
  }));
});

connection.onCompletion((params) => {
  const text = documents.get(params.textDocument.uri)?.getText() ?? '';
  const doc = parseDocument(text);
  const { schema } = getSchemaFor(params.textDocument.uri, doc);
  const offset = positionToOffset(text, params.position);
  // Is the cursor after `#n=` or `=`? — i.e. inside the entity-name position?
  const before = text.slice(0, offset);
  const afterEquals = /(?:#[0-9]+\s*)?=\s*[A-Za-z_]*$/.exec(before);
  if (afterEquals) {
    const typed = afterEquals[0].replace(/^(?:#[0-9]+\s*)?=\s*/, '');
    const items: CompletionItem[] = [];
    for (const name of schema.names()) {
      if (typed && !name.startsWith(typed.toUpperCase())) continue;
      items.push({
        label: name,
        kind: CompletionItemKind.Class,
        detail: 'IFC entity',
        insertText: name,
      });
    }
    return CompletionList.create(items, false);
  }
  return CompletionList.create([], false);
});

function computeDiagnostics(text: string, uri: string): Diagnostic[] {
  const doc = parseDocument(text);
  const { schema, name: schemaName, fallback } = getSchemaFor(uri, doc);
  const diagnostics: Diagnostic[] = [];
  if (fallback) {
    const headerNames = headerSchemaNames(doc);
    const message = headerNames.length > 0
      ? `Schema '${headerNames[0]}' is not vendored — using IFC4 for schema-aware features`
      : 'No FILE_SCHEMA header found — using IFC4 for schema-aware features';
    diagnostics.push({
      range: Range.create(0, 0, 0, 0),
      severity: DiagnosticSeverity.Information,
      source: 'ifc-lsp',
      message,
    });
  }
  for (const entity of doc.entities) {
    const schemaEntity = schema.get(entity.name);
    const range = entityRange(entity);
    if (!schemaEntity) {
      diagnostics.push({
        range,
        severity: DiagnosticSeverity.Warning,
        source: 'ifc-lsp',
        message: `Unknown entity "${entity.name}" — not in the ${schemaName} schema`,
      });
      continue;
    }
    if (schemaEntity.abstract) {
      diagnostics.push({
        range,
        severity: DiagnosticSeverity.Warning,
        source: 'ifc-lsp',
        message: `"${entity.name}" is abstract and cannot be instantiated`,
      });
      continue;
    }
    if (entity.args.length !== schemaEntity.attributes.length) {
      diagnostics.push({
        range,
        severity: DiagnosticSeverity.Warning,
        source: 'ifc-lsp',
        message: `"${entity.name}" expects ${schemaEntity.attributes.length} argument${schemaEntity.attributes.length === 1 ? '' : 's'} (${schemaEntity.attributes.filter((a) => a.optional).length} optional) but has ${entity.args.length}`,
      });
    }
  }
  // Unresolved references
  const byRef = entitiesByRef(doc);
  for (const entity of doc.entities) {
    for (let i = 0; i < entity.args.length; i++) {
      const arg = entity.args[i];
      const refMatch = /#([0-9]+)/.exec(arg);
      if (refMatch) {
        const ref = parseInt(refMatch[1], 10);
        if (!byRef.has(ref)) {
          const argOffset = positionToOffset(text, entity.argStarts[i]);
          diagnostics.push({
            range: Range.create(offsetToPosition(text, argOffset), offsetToPosition(text, argOffset + arg.length)),
            severity: DiagnosticSeverity.Warning,
            source: 'ifc-lsp',
            message: `Reference #${ref} is not defined in this document`,
          });
        }
      }
    }
  }
  return diagnostics;
}

function sendDiagnostics(uri: string): void {
  const text = documents.get(uri)?.getText() ?? '';
  connection.sendDiagnostics({ uri, diagnostics: computeDiagnostics(text, uri) });
}

/** Structured instance graph around a root entity, plus the ASCII diagram. */
connection.onRequest('ifc/entityGraph', (params: EntityGraphParams) => {
  const text = documents.get(params.textDocument.uri)?.getText() ?? '';
  const doc = parseDocument(text);
  const { schema } = getSchemaFor(params.textDocument.uri, doc);
  let rootRef: number | null = params.ref ?? null;
  if (rootRef === null && params.position) {
    const at = findEntityAt(doc, params.position);
    rootRef = at ? at.ref : null;
  }
  if (rootRef === null) return null;
  const depth = params.depth ?? 2;
  const graph = buildEntityGraph(doc, schema, rootRef, {
    depth,
    maxNodes: params.maxNodes ?? 300,
  });
  const ascii = renderAsciiTree(graph, {
    depth,
    perNodeCap: params.perNodeCap ?? 12,
    maxWidth: params.maxWidth ?? 64,
  });
  const nodes: Record<number, GraphNode> = {};
  for (const [ref, n] of graph.nodes) nodes[ref] = n;
  return { root: graph.root, nodes, truncated: graph.truncated, ascii };
});

// ---------- wire up ----------

documents.onDidOpen((change) => sendDiagnostics(change.document.uri));
documents.onDidChangeContent((change) => sendDiagnostics(change.document.uri));
documents.listen(connection);
connection.listen();
