import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadDefaultSchema, parseSchema } from '../src/schema';

test('schema loads with expected entities', () => {
  const schema = loadDefaultSchema();
  assert.ok(schema.size > 700, `expected > 700 entities, got ${schema.size}`);
  assert.ok(schema.has('IFCPROJECT'));
  assert.ok(schema.has('IFCWALLSTANDARDCASE'));
});

test('flattened attributes match the released IFC4 schema', () => {
  const schema = loadDefaultSchema();
  const project = schema.get('IFCPROJECT');
  assert.ok(project);
  assert.equal(project.attributes.length, 9);
  assert.equal(project.attributes[0].name, 'GlobalId');
  assert.equal(project.attributes[2].name, 'Name');
  assert.equal(project.attributes[8].name, 'UnitsInContext');
});

test('optional flag is detected', () => {
  const schema = loadDefaultSchema();
  const project = schema.get('IFCPROJECT')!;
  assert.equal(project.attributes[0].optional, false); // GlobalId
  assert.equal(project.attributes[1].optional, true);  // OwnerHistory
  assert.equal(project.attributes[2].optional, true);  // Name
});

test('abstract entities are flagged', () => {
  const schema = loadDefaultSchema();
  const root = schema.get('IFCROOT');
  assert.ok(root);
  assert.equal(root.abstract, true);
});

test('rooted detects IfcRoot descendants', () => {
  const schema = loadDefaultSchema();
  assert.ok(schema.rooted('IFCWALLSTANDARDCASE'));
  assert.ok(schema.rooted('IFCPROJECT'));
  assert.ok(schema.rooted('IFCROOT'));
  assert.ok(!schema.rooted('IFCCARTESIANPOINT'));
  assert.ok(!schema.rooted('IFCDIRECTION'));
});

test('inheritance is flattened root-to-leaf', () => {
  const schema = loadDefaultSchema();
  const wall = schema.get('IFCWALLSTANDARDCASE')!;
  // 9 forward attributes: GlobalId, OwnerHistory, Name, Description,
  // ObjectType, ObjectPlacement, Representation, Tag, PredefinedType
  assert.equal(wall.attributes.length, 9);
  assert.equal(wall.attributes[0].name, 'GlobalId');
  assert.equal(wall.attributes[wall.attributes.length - 1].name, 'PredefinedType');
});

test('parseSchema handles cyclic guards without crashing', () => {
  const schema = parseSchema(`
ENTITY IfcRoot ABSTRACT SUPERTYPE OF (ONEOF (IfcObjectDefinition, IfcPropertyDefinition, IfcRelationship));
	GlobalId : IfcGloballyUniqueId;
END_ENTITY;

ENTITY IfcObjectDefinition
 ABSTRACT SUPERTYPE OF (ONEOF (IfcContext, IfcObject, IfcTypeObject))
 SUBTYPE OF (IfcRoot);
END_ENTITY;

ENTITY IfcProject
 SUBTYPE OF (IfcObjectDefinition);
END_ENTITY;
`);
  const project = schema.get('IFCPROJECT');
  assert.ok(project);
  assert.equal(project.attributes.length, 1); // GlobalId inherited
});

test('header schema extraction', () => {
  const { parseDocument, headerSchemaNames } = require('../src/parser');
  const text = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4X1'));
ENDSEC;
DATA;
#1 = IFCPROJECT($, $, $, $, $, $, $, $, $);
ENDSEC;
END-ISO-10303-21;
`;
  const doc = parseDocument(text);
  assert.deepEqual(headerSchemaNames(doc), ['IFC4X1']);
});

test('header schema extraction with multiple names', () => {
  const { parseDocument, headerSchemaNames } = require('../src/parser');
  const text = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC4X3','IFC4'));
ENDSEC;
DATA;
ENDSEC;
END-ISO-10303-21;
`;
  const doc = parseDocument(text);
  assert.deepEqual(headerSchemaNames(doc), ['IFC4X3', 'IFC4']);
});

test('registry resolves all vendored schemas', () => {
  const { loadSchemaRegistry } = require('../src/schema');
  const registry = loadSchemaRegistry();
  assert.ok(registry.has('IFC4'), 'IFC4 should be vendored');
  assert.ok(registry.has('IFC2X3'), 'IFC2X3 should be vendored');
  assert.ok(registry.has('IFC4X1'), 'IFC4X1 should be vendored');
  assert.ok(registry.has('IFC4X2'), 'IFC4X2 should be vendored');
});

test('loadSchemaFor returns the right entity count', () => {
  const { loadSchemaFor } = require('../src/schema');
  assert.equal(loadSchemaFor('IFC2X3').size, 653);
  assert.equal(loadSchemaFor('IFC4').size, 776);
  assert.equal(loadSchemaFor('IFC4X1').size, 801);
  assert.equal(loadSchemaFor('IFC4X2').size, 816);
});

test('loadSchemaFor is case-insensitive', () => {
  const { loadSchemaFor } = require('../src/schema');
  const a = loadSchemaFor('ifc4');
  const b = loadSchemaFor('IFC4');
  assert.equal(a.size, b.size);
});

test('loadSchemaFor throws for unknown schema', () => {
  const { loadSchemaFor } = require('../src/schema');
  assert.throws(() => loadSchemaFor('IFC9'), /not available/);
});

test('IFC2X3 and IFC4 arity differ for some entities', () => {
  const { loadSchemaFor } = require('../src/schema');
  const ifc2x3 = loadSchemaFor('IFC2X3').get('IFCWALLSTANDARDCASE');
  const ifc4 = loadSchemaFor('IFC4').get('IFCWALLSTANDARDCASE');
  assert.ok(ifc2x3 && ifc4);
  // IFC4 has one more attribute (PredefinedType was split/renamed)
  assert.notDeepEqual(
    ifc2x3.attributes.map((a: any) => a.name),
    ifc4.attributes.map((a: any) => a.name),
  );
  assert.equal(ifc2x3.attributes.length, 8);
  assert.equal(ifc4.attributes.length, 9);
});
