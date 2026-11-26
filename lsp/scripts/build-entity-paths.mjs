// Regenerate src/entityPaths.ts from the official buildingSMART release builds.
//
//   node scripts/build-entity-paths.mjs
//
// The map is entity -> docs package per release. IFC4/IFC4X1/IFC4X2 publish a
// doc_index.htm with every entity link; IFC2X3 has per-package index pages.
// Network required; the output is a deterministic, checked-in source file.

import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAW = 'https://raw.githubusercontent.com/buildingSMART/Standards-builds/main/';
const GITHUB_API = 'https://api.github.com/repos/buildingSMART/Standards-builds/contents/';
const LINK = /href="(?:([^"]*)\/)?lexical\/([^"/]+)\.htm"/gi;

const INDEXED_RELEASES = {
  IFC4: 'IFC/RELEASE/IFC4/ADD2_TC1/HTML/',
  IFC4X1: 'IFC/RELEASE/IFC4_1/FINAL/HTML/',
  IFC4X2: 'IFC/RELEASE/IFC4_2/FINAL/HTML/',
};
const IFC2X3_ROOT = 'IFC/RELEASE/IFC2x3/TC1/HTML/';

async function get(url) {
  const response = await fetch(url, { headers: { 'user-agent': 'ifc-lsp entity map' } });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.text();
}

function links(page, fallbackPackage) {
  const found = new Map();
  for (const [, prefix, file] of page.matchAll(LINK)) {
    const pkg = prefix ? prefix.split('/').pop().toLowerCase() : fallbackPackage;
    found.set(file.toUpperCase(), pkg);
  }
  return found;
}

const grouped = {};

for (const [schema, base] of Object.entries(INDEXED_RELEASES)) {
  const map = links(await get(`${RAW}${base}doc_index.htm`), '');
  grouped[schema] = map;
  console.log(`${schema}: ${map.size} entries`);
}

const listing = JSON.parse(await get(`${GITHUB_API}${IFC2X3_ROOT}`));
const packages = listing
  .filter((entry) => entry.type === 'dir' && !['change', 'img', 'psd'].includes(entry.name))
  .map((entry) => entry.name);

const legacy = new Map();
for (const pkg of packages) {
  const page = await get(`${RAW}${IFC2X3_ROOT}${pkg}/${pkg}.htm`);
  for (const [entity, target] of links(page, pkg)) {
    if (!legacy.has(entity)) legacy.set(entity, target);
  }
}
grouped.IFC2X3 = legacy;
console.log(`IFC2X3: ${legacy.size} entries`);

const lines = [
  '// Generated file: entity -> documentation package per IFC release.',
  '// Source: buildingSMART/Standards-builds doc_index.htm / package index pages.',
  '// Regenerate with `node scripts/build-entity-paths.mjs` (network required).',
  '',
  'export const ENTITY_PACKAGES: Record<string, Record<string, string[]>> = {',
];

for (const schema of ['IFC2X3', 'IFC4', 'IFC4X1', 'IFC4X2']) {
  const byPackage = new Map();
  for (const [entity, pkg] of grouped[schema]) {
    const list = byPackage.get(pkg) ?? [];
    list.push(entity);
    byPackage.set(pkg, list);
  }
  lines.push(`  ${schema}: {`);
  for (const pkg of [...byPackage.keys()].sort()) {
    const entities = byPackage.get(pkg).sort().map((entity) => `'${entity}'`).join(', ');
    lines.push(`    ${pkg}: [${entities}],`);
  }
  lines.push('  },');
}
lines.push('};', '');

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '..', 'src', 'entityPaths.ts');
await writeFile(target, lines.join('\n'));
console.log(`wrote ${target}`);
