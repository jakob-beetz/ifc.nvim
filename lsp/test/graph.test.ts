import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '../src/parser';
import { loadDefaultSchema } from '../src/schema';
import { buildEntityGraph, renderAsciiTree, scanRefsInArg } from '../src/graph';

const here = dirname(fileURLToPath(require('node:url').pathToFileURL(__filename).href));
const sample = readFileSync(join(here, '..', '..', '..', 'examples', 'sample.ifc'), 'utf8');
const schema = loadDefaultSchema();

test('scanRefsInArg skips string literals', () => {
  assert.deepEqual(scanRefsInArg('(#1, #2)'), [1, 2]);
  assert.deepEqual(scanRefsInArg("('a#1b', #2)"), [2]);
  assert.deepEqual(scanRefsInArg("'#3'"), []);
  assert.deepEqual(scanRefsInArg("'it''s #4' #5"), [5]);
  assert.deepEqual(scanRefsInArg('$'), []);
});

test('buildEntityGraph labels incoming and args sites', () => {
  const g = buildEntityGraph(parseDocument(sample), schema, 6, { depth: 2 });
  const n6 = g.nodes.get(6);
  assert.ok(n6, 'root node should exist');
  assert.equal(n6.args.length, 3);
  assert.equal(n6.args[0].attr, 'Location');
  assert.equal(n6.args[0].value, '#7 IFCCARTESIANPOINT');
  assert.equal(n6.args[1].value, '$');
  assert.equal(n6.incoming.length, 1);
  assert.equal(n6.incoming[0].ref, 5);
  assert.equal(n6.incoming[0].attr, 'Items');
  const n5 = g.nodes.get(5);
  assert.ok(n5, 'incoming node should exist');
  assert.equal(n5.incoming[0].ref, 4);
  assert.equal(n5.incoming[0].attr, 'Representations');
});

test('renderAsciiTree depth 1 around #6', () => {
  const g = buildEntityGraph(parseDocument(sample), schema, 6, { depth: 1 });
  const out = renderAsciiTree(g, { depth: 1, perNodeCap: 12, maxWidth: 64 });
  assert.equal(out, [
    '#6 IFCAXIS2PLACEMENT3D   ◀ current',
    '├─ ◀ Items → #5 IFCSHAPEREPRESENTATION',
    '├─ ▶ Location → #7 IFCCARTESIANPOINT',
    '├─ ▶ Axis → $',
    '└─ ▶ RefDirection → $',
  ].join('\n'));
});

test('renderAsciiTree does not recurse into non-rooted entities', () => {
  const g = buildEntityGraph(parseDocument(sample), schema, 6, { depth: 2 });
  const out = renderAsciiTree(g, { depth: 2, perNodeCap: 12, maxWidth: 64 });
  // #4/#5 are geometry leaf types (not IfcRoot descendants) — shown once,
  // never descended into even at depth 2.
  assert.equal(out, [
    '#6 IFCAXIS2PLACEMENT3D   ◀ current',
    '├─ ◀ Items → #5 IFCSHAPEREPRESENTATION',
    '├─ ▶ Location → #7 IFCCARTESIANPOINT',
    '├─ ▶ Axis → $',
    '└─ ▶ RefDirection → $',
  ].join('\n'));
});

test('renderAsciiTree recurses two levels and bolds rooted-entity names', () => {
  const text = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    '#1 = IFCPROJECT(#2,$,\'Project One\',$,$,$,$,$,$);',
    '#2 = IFCPROJECT($,$,\'Project Two\',$,$,$,$,$,$);',
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n');
  const g = buildEntityGraph(parseDocument(text), schema, 2, { depth: 2 });
  const out = renderAsciiTree(g, { depth: 2, perNodeCap: 12, maxWidth: 64 });
  assert.equal(out, [
    '#2 **Project Two** IFCPROJECT   ◀ current',
    '├─ ◀ GlobalId → #1 **Project One** IFCPROJECT',
    '│  ├─ ▶ GlobalId → #2 IFCPROJECT',
    '│  ├─ ▶ OwnerHistory → $',
    '│  ├─ ▶ Name → \'Project One\'',
    '│  ├─ ▶ Description → $',
    '│  ├─ ▶ ObjectType → $',
    '│  ├─ ▶ LongName → $',
    '│  ├─ ▶ Phase → $',
    '│  ├─ ▶ RepresentationContexts → $',
    '│  └─ ▶ UnitsInContext → $',
    '├─ ▶ GlobalId → $',
    '├─ ▶ OwnerHistory → $',
    '├─ ▶ Name → \'Project Two\'',
    '├─ ▶ Description → $',
    '├─ ▶ ObjectType → $',
    '├─ ▶ LongName → $',
    '├─ ▶ Phase → $',
    '├─ ▶ RepresentationContexts → $',
    '└─ ▶ UnitsInContext → $',
  ].join('\n'));
});

test('renderAsciiTree caps children per node', () => {
  const text = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    '#1 = IFCPROJECT($,$,$,$,$,$,$,$,$);',
    '#2 = IFCCARTESIANPOINT((0., 0., 0.));',
    "#3 = IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#2));",
    "#4 = IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#2));",
    "#5 = IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#2));",
    "#6 = IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#2));",
    "#7 = IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#2));",
    "#8 = IFCSHAPEREPRESENTATION($,'Body','SweptSolid',(#2));",
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n');
  const g = buildEntityGraph(parseDocument(text), schema, 2, { depth: 1 });
  const out = renderAsciiTree(g, { depth: 1, perNodeCap: 4, maxWidth: 64 });
  assert.ok(out.includes('◀ Items → #3 IFCSHAPEREPRESENTATION'), out);
  // 6 incoming sites + 1 arg child, capped at 4 → 3 elided
  assert.ok(out.includes('└─ … 3 more'), `expected elision line: ${out}`);
  assert.ok(!out.includes('#7 IFCSHAPEREPRESENTATION'), 'capped children must not render');
});

test('renderAsciiTree marks cycles on rooted entities', () => {
  const text = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
    '#1 = IFCPROJECT(#2,$,\'P1\',$,$,$,$,$,$);',
    '#2 = IFCPROJECT(#1,$,\'P2\',$,$,$,$,$,$);',
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n');
  const g = buildEntityGraph(parseDocument(text), schema, 1, { depth: 3 });
  const out = renderAsciiTree(g, { depth: 3, perNodeCap: 12, maxWidth: 64 });
  assert.ok(out.includes('∿'), `expected a cycle marker: ${out}`);
  assert.ok(out.includes('◀ GlobalId → #1 **P1** IFCPROJECT  ∿'), out);
});

test('renderAsciiTree clips lines without cutting a ref token', () => {
  // Incoming chain #1 → #2 → … → #7 rooted at the deep end, so the deepest
  // node's trailing `#123456789` arg lands at the clip boundary (maxWidth
  // clamps to >= 40).
  const lines = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;',
  ];
  // Rooted chain #1 → #2 → … → #7 rooted at the deep end, so the deepest
  // node's trailing `#123456789` arg lands at the clip boundary.
  lines.push('#1 = IFCPROJECT(#123456789,#2,\'E1\',$,$,$,$,$,$);');
  for (let k = 2; k <= 6; k++) {
    lines.push(`#${k} = IFCPROJECT($,#${k + 1},'E${k}',$,$,$,$,$,$);`);
  }
  lines.push("#7 = IFCPROJECT($,$,'E7',$,$,$,$,$,$);");
  lines.push('ENDSEC;', 'END-ISO-10303-21;');
  const g = buildEntityGraph(parseDocument(lines.join('\n')), schema, 7, { depth: 8 });
  const out = renderAsciiTree(g, { depth: 8, perNodeCap: 12, maxWidth: 40 });
  assert.ok(out.includes('…'), `expected clipping: ${out}`);
  assert.ok(
    out.includes('#123456789'),
    `ref token must survive clipping: ${out}`,
  );
});
