import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseDocument,
  entitiesByRef,
  findReferenceOccurrences,
  positionToOffset,
  offsetToPosition,
} from '../src/parser';

const here = dirname(fileURLToPath(require('node:url').pathToFileURL(__filename).href));
const sample = readFileSync(join(here, '..', '..', '..', 'examples', 'sample.ifc'), 'utf8');

test('parses all entities with correct refs and names', () => {
  const doc = parseDocument(sample);
  assert.equal(doc.errors.length, 0);
  assert.equal(doc.entities.length, 11);
  assert.equal(doc.entities[0].ref, 1);
  assert.equal(doc.entities[0].name, 'IFCPROJECT');
  assert.equal(doc.entities[0].args.length, 9);
});

test('parses header statements', () => {
  const doc = parseDocument(sample);
  assert.equal(doc.header.length, 3);
  assert.equal(doc.header[0].name, 'FILE_DESCRIPTION');
  assert.equal(doc.header[1].name, 'FILE_NAME');
  assert.equal(doc.header[2].name, 'FILE_SCHEMA');
});

test('entity start/end positions are consistent with raw', () => {
  const doc = parseDocument(sample);
  for (const e of doc.entities) {
    const start = positionToOffset(sample, e.start);
    const end = positionToOffset(sample, e.end);
    const raw = sample.slice(start, end);
    assert.ok(raw.includes(e.name), `raw for #${e.ref} should include the name`);
    assert.ok(raw.trimEnd().endsWith(';'), `raw for #${e.ref} should end with ;`);
  }
});

test('findReferenceOccurrences finds all occurrences, not inside other refs', () => {
  const text = '#1=IFCPROJECT($,$,$,$,$,$,$,(#2));\n#2=IFCBUILDING($,$,$,$,$,$,$,(#1),$);\n';
  const occurrences = findReferenceOccurrences(text, 1);
  assert.equal(occurrences.length, 2);
  const occurrences2 = findReferenceOccurrences(text, 2);
  assert.equal(occurrences2.length, 2);
});

test('reference lookup by ref', () => {
  const doc = parseDocument(sample);
  const byRef = entitiesByRef(doc);
  assert.equal(byRef.size, 11);
  assert.equal(byRef.get(3)?.name, 'IFCWALLSTANDARDCASE');
  assert.equal(byRef.get(8)?.name, 'IFCDIRECTION');
});

test('multi-line entity with string escapes parses correctly', () => {
  const text = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPROJECT('It''s a test',\n$,$,\n$,\n$,$,$,(#2));
#2=IFCSIUNIT(*,.MILLI.,.METRE.,$,$);
ENDSEC;
END-ISO-10303-21;
`;
  const doc = parseDocument(text);
  assert.equal(doc.errors.length, 0);
  assert.equal(doc.entities.length, 2);
  assert.equal(doc.entities[0].args.length, 8);
  assert.ok(doc.entities[0].args[0].includes("It''s a test"));
});

test('offsetToPosition / positionToOffset round-trip', () => {
  const text = 'line one\nline two\nline three\n';
  for (let offset = 0; offset <= text.length; offset++) {
    const pos = offsetToPosition(text, offset);
    assert.equal(positionToOffset(text, pos), offset);
  }
});

test('unbalanced parens produce an error but do not crash', () => {
  const text = `ISO-10303-21;
HEADER;
ENDSEC;
DATA;
#1=IFCPROJECT('unbalanced',$,$
#2=IFCSIUNIT(*,*,.METRE.,$,$);
ENDSEC;
END-ISO-10303-21;
`;
  const doc = parseDocument(text);
  assert.ok(doc.errors.length >= 1);
});
