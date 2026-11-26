import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildDocUrl,
  officialDocUrl,
  getDocs,
  htmlToText,
  parseIfc2x3Html,
  parseReleaseHtml,
  __resetForTests,
  __setFetchForTests,
} from '../src/docs';

const IFC4_PAGE = `
<details open="open"><summary>Entity definition</summary>
<p>The wall represents a vertical construction that bounds or subdivides spaces. Wall are usually vertical.</p>
<p>NOTE A wall may have openings.</p>
</details>
<details open="open"><summary>Attribute definitions</summary>
<table class="attributes">
<tr><th>#</th><th>Attribute</th><th>Type</th><th>Cardinality</th><th>Description</th><th>G</th></tr>
<tr><td>9</td><td>PredefinedType</td><td><a href="../../x/lexical/ifcwalltypeenum.htm">IfcWallTypeEnum</a></td><td>? </td>
<td> Predefined generic type for a wall that is specified in an enumeration.</td><td></td></tr>
</table>
</details>
<details open="open"><summary>Attribute inheritance</summary>
<table class="attributes">
<tr><th>#</th><th>Attribute</th><th>Type</th><th>Cardinality</th><th>Description</th><th>G</th></tr>
<tr><td colspan="6"><i>IfcRoot</i></td></tr>
<tr><td>1</td><td>GlobalId</td><td>IfcGloballyUniqueId</td><td></td>
<td> Assignment of a globally unique identifier. </td><td>X</td></tr>
<tr><td>9</td><td>PredefinedType</td><td>IfcWallTypeEnum</td><td>?</td>
<td>Should not override the own-attribute description.</td><td></td></tr>
</table>
</details>`;

const IFC2X3_PAGE = `
<p><u>Definition from buildingSMART</u>: The wall represents a vertical construction that bounds or subdivides spaces.</p>
<p>Second paragraph of IFC2X3 prose.</p>
<a name="constraint_description"></a>
<p>Formal proposition text that must not leak into the definition.</p>`;

let cacheDir: string;
let fetchCount = 0;
let html = IFC4_PAGE;

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'ifc-docs-test-'));
  process.env.IFC_DOCS_CACHE = cacheDir;
  process.env.IFC_DOCS_TIMEOUT = '0';
  delete process.env.IFC_DOCS;
  fetchCount = 0;
  html = IFC4_PAGE;
  __resetForTests();
  __setFetchForTests((async () => {
    fetchCount += 1;
    return new Response(html, { status: 200 });
  }) as unknown as typeof fetch);
});

afterEach(async () => {
  __setFetchForTests(null);
  __resetForTests();
  delete process.env.IFC_DOCS_CACHE;
  delete process.env.IFC_DOCS_TIMEOUT;
  await rm(cacheDir, { recursive: true, force: true });
});

test('entity documentation URLs follow each release layout', () => {
  assert.match(
    buildDocUrl('IFC4', 'IfcWall') ?? '',
    /IFC4\/ADD2_TC1\/HTML\/schema\/ifcsharedbldgelements\/lexical\/ifcwall\.htm$/,
  );
  assert.match(
    buildDocUrl('IFC2X3', 'IfcWall') ?? '',
    /IFC2x3\/TC1\/HTML\/ifcsharedbldgelements\/lexical\/ifcwall\.htm$/,
  );
  assert.match(buildDocUrl('IFC4X1', 'IfcProject') ?? '', /ifckernel\/lexical\/ifcproject\.htm$/);
  assert.match(buildDocUrl('IFC4X2', 'IfcBuilding') ?? '', /ifcproductextension\/lexical\/ifcbuilding\.htm$/);
  assert.equal(buildDocUrl('IFC4X3', 'IfcWall'), null);
  assert.equal(buildDocUrl('IFC4', 'NotAnEntity'), null);
  assert.equal(
    officialDocUrl('IFC4', 'IfcWall'),
    'https://standards.buildingsmart.org/IFC/RELEASE/IFC4/ADD2_TC1/HTML/schema/ifcsharedbldgelements/lexical/ifcwall.htm',
  );
});

test('htmlToText decodes entities and strips markup', () => {
  assert.equal(htmlToText('<p>a&nbsp;b &amp; <i>c</i></p>'), 'a b & c');
  assert.equal(htmlToText('&#35;1 &#x2F; <b>x</b>'), '#1 / x');
});

test('release pages yield the definition and attribute descriptions', () => {
  const parsed = parseReleaseHtml(IFC4_PAGE);
  assert.match(parsed.definition, /^The wall represents a vertical construction/);
  assert.match(parsed.definition, /NOTE A wall may have openings\./);
  assert.equal(parsed.attributes.PredefinedType, 'Predefined generic type for a wall that is specified in an enumeration.');
  assert.equal(parsed.attributes.GlobalId, 'Assignment of a globally unique identifier.');
  assert.equal(Object.keys(parsed.attributes).length, 2);
});

test('IFC2X3 pages yield the buildingSMART definition only', () => {
  const parsed = parseIfc2x3Html(IFC2X3_PAGE);
  assert.match(parsed.definition, /^The wall represents a vertical construction/);
  assert.match(parsed.definition, /Second paragraph of IFC2X3 prose\./);
  assert.doesNotMatch(parsed.definition, /Formal proposition/);
  assert.deepEqual(parsed.attributes, {});
});

test('getDocs fetches once, then serves memory and disk caches', async () => {
  const first = await getDocs('IFC4', 'IfcWall');
  assert.ok(first);
  assert.match(first.definition, /^The wall represents/);
  assert.equal(fetchCount, 1);

  await getDocs('IFC4', 'IfcWall');
  assert.equal(fetchCount, 1, 'in-memory cache should answer the second hover');

  __resetForTests(); // drop memory, keep the cache directory
  const third = await getDocs('IFC4', 'IfcWall');
  assert.ok(third);
  assert.equal(fetchCount, 1, 'disk cache should survive a restart');
});

test('unknown pages are cached as not-found and IFC_DOCS=0 disables fetching', async () => {
  __setFetchForTests((async () => {
    fetchCount += 1;
    return new Response('missing', { status: 404 });
  }) as unknown as typeof fetch);

  assert.equal(await getDocs('IFC4', 'IfcWall'), null);
  assert.equal(await getDocs('IFC4', 'IfcWall'), null);
  assert.equal(fetchCount, 1, 'not-found should be cached');

  process.env.IFC_DOCS = '0';
  assert.equal(await getDocs('IFC4', 'IfcDoor'), null);
  assert.equal(fetchCount, 1, 'disabled docs must not fetch');
});

test('IFC2X3 entity pages go through the legacy parser', async () => {
  html = IFC2X3_PAGE;
  const docs = await getDocs('IFC2X3', 'IfcWall');
  assert.ok(docs);
  assert.match(docs.definition, /^The wall represents/);
  assert.match(docs.url, /IFC2x3\/TC1\/HTML\/ifcsharedbldgelements\/lexical\/ifcwall\.htm$/);
});
