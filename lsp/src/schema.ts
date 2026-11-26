/**
 * IFC4 EXPRESS schema parser.
 *
 * Parses the vendored IFC4_ADD2_TC1.exp file and builds an index of entities:
 *  - own attributes (name, type, optional) from the entity block
 *  - flattened attributes across the SUBTYPE OF inheritance chain
 *
 * INVERSE attributes are excluded: they are reverse-direction relationship
 * declarations and are not instantiated as positional arguments in STEP files.
 *
 * Only the attribute declarations are parsed; WHERE constraints, UNIQUE rules,
 * DERIVE clauses and abstract-supertype clauses are skipped.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface SchemaAttribute {
  name: string;
  /** Raw EXPRESS type string, e.g. "OPTIONAL IfcLabel", "SET [1:?] OF IfcRepresentationContext". */
  type: string;
  optional: boolean;
}

export interface SchemaEntity {
  /** PascalCase name from the schema, e.g. "IfcProject". */
  name: string;
  /** Direct parent entity, or null for roots (IfcRoot). */
  parent: string | null;
  /** Attributes declared directly on this entity. */
  ownAttributes: SchemaAttribute[];
  /** All forward attributes, root-to-leaf order. */
  attributes: SchemaAttribute[];
  /** True if the entity is marked ABSTRACT (cannot be instantiated). */
  abstract: boolean;
}

export class SchemaIndex {
  private entities = new Map<string, SchemaEntity>(); // key: uppercase name

  constructor(entities: SchemaEntity[]) {
    for (const e of entities) {
      this.entities.set(e.name.toUpperCase(), e);
    }
  }

  get(name: string): SchemaEntity | null {
    return this.entities.get(name.toUpperCase()) ?? null;
  }

  has(name: string): boolean {
    return this.entities.has(name.toUpperCase());
  }

  get size(): number {
    return this.entities.size;
  }

  /** All entity names (uppercase). */
  names(): string[] {
    return [...this.entities.keys()];
  }

  /** True if the entity descends from IfcRoot (carries a Name attribute). */
  rooted(name: string): boolean {
    const seen = new Set<string>();
    let cur = this.get(name);
    while (cur) {
      const key = cur.name.toUpperCase();
      if (key === 'IFCROOT') return true;
      if (seen.has(key)) break;
      seen.add(key);
      if (!cur.parent) break;
      cur = this.get(cur.parent);
    }
    return false;
  }
}

/** Strip the `ABSTRACT SUPERTYPE OF (ONEOF (A, B, C))` clause from an entity body. */
function stripAbstractClause(body: string): string {
  let out = body;
  for (;;) {
    const m = /\bABSTRACT\b/.exec(out);
    if (!m) return out;
    const paren = out.indexOf('(', m.index);
    if (paren === -1) return out.slice(0, m.index);
    let depth = 0;
    let i = paren;
    while (i < out.length) {
      if (out[i] === '(') depth++;
      else if (out[i] === ')') {
        depth--;
        if (depth === 0) break;
      }
      i++;
    }
    if (depth > 0) return out.slice(0, m.index); // unbalanced — bail out
    out = out.slice(0, m.index) + out.slice(i + 1);
  }
}

/** Strip a `KEYWORD ... ( ... )` clause (with nested parens) from the body. */
function stripClause(body: string, pattern: RegExp): string {
  for (;;) {
    const m = pattern.exec(body);
    if (!m) return body;
    const paren = body.indexOf('(', m.index);
    if (paren === -1) return body.slice(0, m.index);
    let depth = 0;
    let i = paren;
    while (i < body.length) {
      if (body[i] === '(') depth++;
      else if (body[i] === ')') {
        depth--;
        if (depth === 0) break;
      }
      i++;
    }
    if (depth > 0) return body.slice(0, m.index);
    body = body.slice(0, m.index) + body.slice(i + 1);
  }
}

function subtypeOf(body: string): string | null {
  const m = /\bSUBTYPE\s+OF\s*\(([^)]*)\)/.exec(body);
  if (!m) return null;
  const m2 = /^\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(m[1]);
  return m2 ? m2[1] : null;
}

function parseAttributes(section: string): SchemaAttribute[] {
  const attributes: SchemaAttribute[] = [];
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(section)) !== null) {
    const name = m[1];
    const type = m[2].trim();
    if (!type) continue;
    attributes.push({ name, type, optional: /^OPTIONAL\b/i.test(type) });
  }
  return attributes;
}

function ownAttributes(body: string): { forward: SchemaAttribute[]; inverse: SchemaAttribute[] } {
  // Remove ABSTRACT SUPERTYPE OF (...) clause
  let b = stripAbstractClause(body);
  // Remove SUPERTYPE OF (...) clause (supertype listing, no attributes)
  b = stripClause(b, /\bSUPERTYPE\s+OF\s*\(/i);
  // Remove SUBTYPE OF (...) clause
  b = b.replace(/\bSUBTYPE\s+OF\s*\([^)]*\)/g, '');
  // Split forward / inverse at the INVERSE keyword
  const parts = b.split(/\bINVERSE\b/i);
  const forward = parts[0] ?? '';
  const inverse = parts.slice(1).join(' ');
  // Drop WHERE / UNIQUE / DERIVE blocks (everything from the first keyword on)
  const forwardClean = forward.split(/\n\s*(?:WHERE|UNIQUE|DERIVE)\b/i)[0] ?? '';
  const inverseClean = inverse.split(/\n\s*(?:WHERE|UNIQUE|DERIVE)\b/i)[0] ?? '';
  return { forward: parseAttributes(forwardClean), inverse: parseAttributes(inverseClean) };
}

function isAbstract(body: string): boolean {
  return /\bABSTRACT\b/.test(body);
}

/**
 * Parse an EXPRESS schema file and return a flattened index.
 * Inheritance is resolved recursively with memoization.
 */
export function parseSchema(text: string): SchemaIndex {
  const entities: SchemaEntity[] = [];
  const byName = new Map<string, SchemaEntity>();

  // Pass 1: collect own attributes and parent
  const entityRegex = /ENTITY\s+([A-Za-z_][A-Za-z0-9_]*)([\s\S]*?)END_ENTITY\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = entityRegex.exec(text)) !== null) {
    const name = m[1];
    const body = m[2];
    const { forward } = ownAttributes(body);
    const entity: SchemaEntity = {
      name,
      parent: subtypeOf(body),
      ownAttributes: forward,
      attributes: [],
      abstract: isAbstract(body),
    };
    entities.push(entity);
    byName.set(name, entity);
  }

  // Pass 2: flatten inheritance (root-to-leaf), memoized
  const memo = new Map<string, SchemaAttribute[]>();
  const flatten = (name: string, seen: Set<string>): SchemaAttribute[] => {
    const key = name.toUpperCase();
    if (memo.has(key)) return memo.get(key)!;
    if (seen.has(key)) return []; // cycle guard
    seen.add(key);
    const entity = byName.get(name);
    if (!entity) return [];
    let inherited: SchemaAttribute[] = [];
    if (entity.parent && byName.has(entity.parent)) {
      inherited = flatten(entity.parent, new Set(seen));
    }
    const flat = [...inherited, ...entity.ownAttributes];
    memo.set(key, flat);
    return flat;
  };

  for (const entity of entities) {
    entity.attributes = flatten(entity.name, new Set());
  }

  return new SchemaIndex(entities);
}

/** Extract the schema name from the `SCHEMA <NAME>;` declaration in a .exp file. */
export function readSchemaName(text: string): string | null {
  const m = /^\s*SCHEMA\s+([A-Za-z0-9_]+)\s*;/m.exec(text);
  return m ? m[1] : null;
}

/** Find the schema directory (bundled or development layout). */
export function findSchemaDir(): string | null {
  const candidates = [
    join(__dirname, 'schema'),
    join(__dirname, '..', '..', 'schema'),
  ];
  for (const dir of candidates) {
    try {
      const entries = readdirSync(dir);
      if (entries.some((f) => f.endsWith('.exp'))) return dir;
    } catch {
      // try next
    }
  }
  return null;
}

export interface SchemaRegistryEntry {
  /** Schema name from the SCHEMA declaration, e.g. "IFC4". */
  name: string;
  /** Path to the .exp file. */
  path: string;
}

/**
 * Scan the schema directory and build a name → path map.
 * Names come from the SCHEMA declaration in each .exp file.
 */
export function loadSchemaRegistry(schemaDir?: string): Map<string, SchemaRegistryEntry> {
  const dir = schemaDir ?? findSchemaDir();
  const registry = new Map<string, SchemaRegistryEntry>();
  if (!dir) return registry;
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.exp')) continue;
    const path = join(dir, file);
    try {
      const text = readFileSync(path, 'utf8');
      const name = readSchemaName(text);
      if (name) registry.set(name.toUpperCase(), { name, path });
    } catch {
      // skip unreadable schema files
    }
  }
  return registry;
}

const schemaCache = new Map<string, SchemaIndex>();

/**
 * Load the schema for a given name (case-insensitive).
 * Cached per name. Throws if the schema is not in the registry.
 */
export function loadSchemaFor(name: string, schemaDir?: string): SchemaIndex {
  const key = name.toUpperCase();
  if (schemaCache.has(key)) return schemaCache.get(key)!;
  const registry = loadSchemaRegistry(schemaDir);
  const entry = registry.get(key);
  if (!entry) {
    throw new Error(`Schema '${name}' is not available. Available: ${[...registry.keys()].join(', ')}`);
  }
  const text = readFileSync(entry.path, 'utf8');
  const index = parseSchema(text);
  schemaCache.set(key, index);
  return index;
}

/**
 * Load the vendored schema from disk (default: IFC4).
 *
 * Resolution order:
 *  1. IFC_SCHEMA_PATH environment variable (explicit override)
 *  2. <dir>/schema/IFC4_ADD2_TC1.exp   — bundled layout (VS Code extension)
 *  3. <dir>/../../schema/IFC4_ADD2_TC1.exp — development layout (lsp/dist/src/)
 */
export function loadDefaultSchema(): SchemaIndex {
  if (process.env.IFC_SCHEMA_PATH) {
    const text = readFileSync(process.env.IFC_SCHEMA_PATH, 'utf8');
    return parseSchema(text);
  }
  return loadSchemaFor('IFC4');
}
