// Official IFC documentation, fetched on demand and cached locally.
//
// Source: buildingSMART IFC documentation (CC BY-ND 4.0), mirrored from the
// official release builds at github.com/buildingSMART/Standards-builds.
// Only the entity definition and attribute descriptions are extracted; the
// text is shown verbatim and never redistributed with this project.
//
// Enabled by default; set IFC_DOCS=0 to disable. IFC_DOCS_CACHE overrides the
// cache directory, IFC_DOCS_TIMEOUT the hover wait in milliseconds.

import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ENTITY_PACKAGES } from './entityPaths';

export interface DocsEntry {
  /** Canonical HTML page for the entity. */
  url: string;
  /** Short entity definition, plain text. */
  definition: string;
  /** Attribute name -> description (empty when the release has none). */
  attributes: Record<string, string>;
}

interface Release {
  root: string;
  /** Whether entity pages live under an extra `schema/` segment. */
  schemaDir: boolean;
}

const RAW_BASE = 'https://raw.githubusercontent.com/buildingSMART/Standards-builds/main/';
const OFFICIAL_BASE = 'https://standards.buildingsmart.org/';

const RELEASES: Record<string, Release> = {
  IFC2X3: { root: 'IFC/RELEASE/IFC2x3/TC1/HTML/', schemaDir: false },
  IFC4: { root: 'IFC/RELEASE/IFC4/ADD2_TC1/HTML/', schemaDir: true },
  IFC4X1: { root: 'IFC/RELEASE/IFC4_1/FINAL/HTML/', schemaDir: true },
  IFC4X2: { root: 'IFC/RELEASE/IFC4_2/FINAL/HTML/', schemaDir: true },
};

const DEFINITION_LIMIT = 1400;
const ATTRIBUTE_LIMIT = 400;
const NOT_FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const NETWORK_TIMEOUT_MS = 15_000;

const packages = new Map<string, Map<string, string>>();
for (const schema of Object.keys(ENTITY_PACKAGES)) {
  const byEntity = new Map<string, string>();
  for (const pkg of Object.keys(ENTITY_PACKAGES[schema])) {
    for (const entity of ENTITY_PACKAGES[schema][pkg]) byEntity.set(entity, pkg);
  }
  packages.set(schema, byEntity);
}

const memory = new Map<string, DocsEntry | null>();
const pending = new Map<string, Promise<DocsEntry | null>>();

let fetchImpl: typeof fetch = (...args) => fetch(...args);

/** Test hook: replace fetch (pass null to restore the global one). */
export function __setFetchForTests(fn: typeof fetch | null): void {
  fetchImpl = fn ?? ((...args) => fetch(...args));
}

/** Test hook: forget all in-memory cache entries. */
export function __resetForTests(): void {
  memory.clear();
  pending.clear();
}

function hoverTimeoutMs(): number {
  const raw = Number(process.env.IFC_DOCS_TIMEOUT);
  if (Number.isFinite(raw) && raw >= 0) return raw;
  return 900;
}

function docPaths(schema: string, entity: string): { fetchUrl: string; pageUrl: string } | null {
  const release = RELEASES[schema];
  const pkg = packages.get(schema)?.get(entity.toUpperCase());
  if (!release || !pkg) return null;
  const segment = release.schemaDir ? 'schema/' : '';
  const rel = `${release.root}${segment}${pkg}/lexical/${entity.toLowerCase()}.htm`;
  return { fetchUrl: `${RAW_BASE}${rel}`, pageUrl: `${OFFICIAL_BASE}${rel}` };
}

/** Raw-mirror URL used to fetch the page. */
export function buildDocUrl(schema: string, entity: string): string | null {
  return docPaths(schema, entity)?.fetchUrl ?? null;
}

/** Human-facing URL on the official buildingSMART standards server. */
export function officialDocUrl(schema: string, entity: string): string | null {
  return docPaths(schema, entity)?.pageUrl ?? null;
}

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  shy: '',
};

/** Decode HTML entities and drop tags, collapsing whitespace. */
export function htmlToText(html: string): string {
  let text = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|table|section|details)>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
      if (name[0] === '#') {
        const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
      }
      const decoded = ENTITIES[name.toLowerCase()];
      return decoded === undefined ? whole : decoded;
    });
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.lastIndexOf(' ', limit);
  return `${text.slice(0, cut > limit / 2 ? cut : limit).trimEnd()}…`;
}

/** Text between `<summary>title</summary>` and the next summary/details close. */
function summarySection(html: string, title: string): string {
  const marker = `<summary>${title}</summary>`;
  const start = html.indexOf(marker);
  if (start < 0) return '';
  const rest = html.slice(start + marker.length);
  const end = rest.search(/<\/details>|<summary>/i);
  return end < 0 ? rest : rest.slice(0, end);
}

/**
 * Parse an IFC4/IFC4X1/IFC4X2 entity page (IfcDoc "semantic definitions"
 * layout): entity definition prose plus the attribute-definitions table.
 */
export function parseReleaseHtml(html: string): { definition: string; attributes: Record<string, string> } {
  const definition = truncate(htmlToText(summarySection(html, 'Entity definition')), DEFINITION_LIMIT);
  const attributes: Record<string, string> = {};
  // Own attributes live under "Attribute definitions"; inherited ones under
  // "Attribute inheritance". Both tables share the same columns, and the
  // description of an inherited attribute is only in the latter.
  for (const title of ['Attribute definitions', 'Attribute inheritance']) {
    const section = summarySection(html, title);
    const table = /<table[^>]*class="attributes"[^>]*>([\s\S]*?)<\/table>/i.exec(section);
    if (!table) continue;
    for (const row of table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => htmlToText(m[1]));
      if (cells.length < 5) continue;
      const name = cells[1];
      const description = cells[4];
      if (name && description && attributes[name] === undefined) {
        attributes[name] = truncate(description, ATTRIBUTE_LIMIT);
      }
    }
  }
  return { definition, attributes };
}

/**
 * Parse an IFC2X3 entity page. These predate the semantic-definitions layout:
 * the entity prose follows the "Definition from buildingSMART" marker and the
 * attribute tables carry no descriptions.
 */
export function parseIfc2x3Html(html: string): { definition: string; attributes: Record<string, string> } {
  const start = html.search(/Definition from buildingSMART<\/u>:/i);
  let body = '';
  if (start >= 0) {
    const rest = html.slice(start);
    const end = rest.search(/<a name="(?:constraint_description|inheritance)"/i);
    body = end < 0 ? rest : rest.slice(0, end);
    body = body.replace(/^Definition from buildingSMART<\/u>:/i, '');
  } else {
    const iso = /Definition from ISO[^<]*<\/u>:\s*([\s\S]*?)<\/p>/i.exec(html);
    if (iso) body = iso[1];
  }
  return { definition: truncate(htmlToText(body), DEFINITION_LIMIT), attributes: {} };
}

function cacheFile(schema: string, entity: string): string {
  const root = process.env.IFC_DOCS_CACHE || path.join(os.homedir(), '.cache', 'ifc-lsp', 'docs');
  return path.join(root, schema, `${entity.toUpperCase()}.json`);
}

interface CachedDoc {
  v: 1;
  url: string;
  fetchedAt: number;
  notFound?: boolean;
  definition?: string;
  attributes?: Record<string, string>;
}

async function readCache(schema: string, entity: string): Promise<DocsEntry | null | undefined> {
  try {
    const raw = await fs.readFile(cacheFile(schema, entity), 'utf8');
    const cached = JSON.parse(raw) as CachedDoc;
    if (cached.v !== 1) return undefined;
    if (cached.notFound) {
      return Date.now() - cached.fetchedAt > NOT_FOUND_TTL_MS ? undefined : null;
    }
    return { url: cached.url, definition: cached.definition ?? '', attributes: cached.attributes ?? {} };
  } catch {
    return undefined;
  }
}

async function writeCache(schema: string, entity: string, doc: DocsEntry | null, url: string): Promise<void> {
  const file = cacheFile(schema, entity);
  const payload: CachedDoc = doc
    ? { v: 1, url, fetchedAt: Date.now(), definition: doc.definition, attributes: doc.attributes }
    : { v: 1, url, fetchedAt: Date.now(), notFound: true };
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(payload));
  } catch {
    // A read-only cache directory must not break hover.
  }
}

async function fetchHtml(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { 'user-agent': 'ifc-lsp (documentation cache)' },
    });
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function load(schema: string, entity: string): Promise<DocsEntry | null> {
  const cached = await readCache(schema, entity);
  if (cached !== undefined) return cached;

  const paths = docPaths(schema, entity);
  if (!paths) return null;
  const url = paths.pageUrl;

  const html = await fetchHtml(paths.fetchUrl);
  if (html === null) {
    await writeCache(schema, entity, null, url);
    return null;
  }
  const { definition, attributes } =
    schema === 'IFC2X3' ? parseIfc2x3Html(html) : parseReleaseHtml(html);
  if (!definition && Object.keys(attributes).length === 0) {
    await writeCache(schema, entity, null, url);
    return { url, definition: '', attributes: {} };
  }
  const entry: DocsEntry = { url, definition, attributes };
  await writeCache(schema, entity, entry, url);
  return entry;
}

/**
 * Documentation for an entity, or null when unavailable (offline, unknown
 * entity, disabled, or the first fetch has not finished within the hover
 * budget). A timed-out fetch keeps running and populates the cache.
 */
export async function getDocs(schema: string, entity: string): Promise<DocsEntry | null> {
  if (/^(0|off|false|no)$/i.test(process.env.IFC_DOCS ?? '') || !RELEASES[schema]) return null;
  const key = `${schema}:${entity.toUpperCase()}`;
  if (memory.has(key)) return memory.get(key) ?? null;

  let work = pending.get(key);
  if (!work) {
    work = load(schema, entity)
      .catch(() => null)
      .then((entry) => {
        memory.set(key, entry);
        return entry;
      })
      .finally(() => pending.delete(key));
    pending.set(key, work);
  }

  const timeout = hoverTimeoutMs();
  if (timeout <= 0) return work;
  // Promise.withResolvers() is ES2024; the server still targets Node 18.
  return new Promise<DocsEntry | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), timeout);
    timer.unref?.();
    void work.then((entry) => {
      clearTimeout(timer);
      resolve(entry);
    });
  });
}
