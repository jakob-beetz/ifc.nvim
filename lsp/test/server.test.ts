import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, ChildProcess } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const here = dirname(fileURLToPath(require('node:url').pathToFileURL(__filename).href));
const serverPath = join(here, '..', 'src', 'server.js');
const sample = readFileSync(join(here, '..', '..', '..', 'examples', 'sample.ifc'), 'utf8');

class RpcClient {
  private buffer = Buffer.alloc(0);
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  private nextId = 1;
  private proc: ChildProcess;
  notifications: { method: string; params: any }[] = [];

  constructor(proc: ChildProcess) {
    this.proc = proc;
    proc.stdout!.on('data', (chunk: Buffer) => this.onData(chunk));
  }

  private onData(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;
      const header = this.buffer.slice(0, headerEnd).toString('utf8');
      const match = /Content-Length: (\d+)/i.exec(header);
      if (!match) throw new Error('bad header: ' + header);
      const len = parseInt(match[1], 10);
      const bodyStart = headerEnd + 4;
      if (this.buffer.length < bodyStart + len) return;
      const body = this.buffer.slice(bodyStart, bodyStart + len).toString('utf8');
      this.buffer = this.buffer.slice(bodyStart + len);
      this.handleMessage(JSON.parse(body));
    }
  }

  private handleMessage(msg: any) {
    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const { resolve, reject } = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
      return;
    }
    if (msg.method) {
      this.notifications.push({ method: msg.method, params: msg.params });
    }
  }

  private send(msg: any) {
    const body = JSON.stringify(msg);
    this.proc.stdin!.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  }

  request(method: string, params?: any): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params?: any) {
    this.send({ jsonrpc: '2.0', method, params });
  }
}

let proc: ChildProcess;
let client: RpcClient;

before(async () => {
  proc = spawn(process.execPath, [serverPath], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, IFC_DOCS: '0' },
  });
  client = new RpcClient(proc);
  const init = await client.request('initialize', {
    processId: process.pid,
    rootUri: null,
    capabilities: {},
  });
  assert.ok(init.capabilities, 'initialize should return capabilities');
  client.notify('initialized', {});
});

after(() => {
  proc.kill();
});

const URI = 'file:///sample.ifc';

test('documentSymbol returns entities', async () => {
  client.notify('textDocument/didOpen', {
    textDocument: { uri: URI, languageId: 'ifc', version: 1, text: sample },
  });
  // give the server a tick to process the notification
  await new Promise((r) => setTimeout(r, 50));
  const symbols = await client.request('textDocument/documentSymbol', {
    textDocument: { uri: URI },
  });
  assert.ok(Array.isArray(symbols), 'should return an array');
  assert.ok(symbols.length >= 11, `expected >= 11 symbols, got ${symbols.length}`);
  const names = symbols.map((s: any) => s.name);
  assert.ok(names.includes('#1'), `expected #1 in ${names}`);
});

test('hover on a reference shows the entity', async () => {
  const text = sample;
  const line = text.split('\n').findIndex((l) => l.includes('(#5)'));
  const col = text.split('\n')[line].indexOf('#5');
  const hover = await client.request('textDocument/hover', {
    textDocument: { uri: URI },
    position: { line, character: col + 1 },
  });
  assert.ok(hover, 'should return a hover');
  const value = hover.contents.value ?? hover.contents[0].value;
  assert.ok(value.includes('IFCSHAPEREPRESENTATION'), `hover should mention IFCSHAPEREPRESENTATION: ${value}`);
});

test('hover on a reference shows the containing attribute', async () => {
  const text = sample;
  const line = text.split('\n').findIndex((l) => l.includes('(#5)'));
  const col = text.split('\n')[line].indexOf('#5');
  const hover = await client.request('textDocument/hover', {
    textDocument: { uri: URI },
    position: { line, character: col + 1 },
  });
  assert.ok(hover, 'should return a hover');
  const value = hover.contents.value ?? hover.contents[0].value;
  assert.ok(
    value.includes('Representations') && value.includes('IFCPRODUCTDEFINITIONSHAPE'),
    `hover should name the containing entity and attribute: ${value}`,
  );
});

test('hover on a reference inside a list arg shows the containing attribute', async () => {
  const text = sample;
  const line = text.split('\n').findIndex((l) => l.includes('(#9, #10)'));
  const col = text.split('\n')[line].indexOf('#9');
  const hover = await client.request('textDocument/hover', {
    textDocument: { uri: URI },
    position: { line, character: col + 1 },
  });
  assert.ok(hover, 'should return a hover');
  const value = hover.contents.value ?? hover.contents[0].value;
  assert.ok(
    value.includes('Units') && value.includes('IFCUNITASSIGNMENT'),
    `hover should name the containing entity and attribute: ${value}`,
  );
});

test('definition on a reference returns the entity range', async () => {
  const text = sample;
  const line = text.split('\n').findIndex((l) => l.includes('(#5)'));
  const col = text.split('\n')[line].indexOf('#5');
  const location = await client.request('textDocument/definition', {
    textDocument: { uri: URI },
    position: { line, character: col + 1 },
  });
  assert.ok(location, 'should return a location');
  assert.equal(location.uri, URI);
  assert.equal(location.range.start.line, 12, 'should point at the #5 definition');
});

test('references on a reference returns all occurrences', async () => {
  const text = sample;
  const line = text.split('\n').findIndex((l) => l.includes('(#5)'));
  const col = text.split('\n')[line].indexOf('#5');
  const refs = await client.request('textDocument/references', {
    textDocument: { uri: URI },
    position: { line, character: col + 1 },
    context: { includeDeclaration: true },
  });
  assert.ok(Array.isArray(refs), 'should return an array');
  assert.ok(refs.length >= 2, `expected >= 2 references, got ${refs.length}`);
});

test('documentHighlight returns highlights', async () => {
  const text = sample;
  const line = text.split('\n').findIndex((l) => l.includes('(#5)'));
  const col = text.split('\n')[line].indexOf('#5');
  const highlights = await client.request('textDocument/documentHighlight', {
    textDocument: { uri: URI },
    position: { line, character: col + 1 },
  });
  assert.ok(Array.isArray(highlights), 'should return an array');
  assert.ok(highlights.length >= 2, `expected >= 2 highlights, got ${highlights.length}`);
});

test('completion suggests IFC entities after =', async () => {
  const text = sample;
  const line = text.split('\n').findIndex((l) => l.includes('#4'));
  // cursor right after "IFCP" in the entity name of #4 — find the = position
  const lineText = text.split('\n')[line];
  const eq = lineText.indexOf('=');
  const completion = await client.request('textDocument/completion', {
    textDocument: { uri: URI },
    position: { line, character: eq + 2 },
  });
  assert.ok(completion, 'should return completions');
  const items = completion.items ?? completion;
  assert.ok(Array.isArray(items), 'should be an array');
  const labels = items.map((i: any) => i.label);
  assert.ok(labels.some((l: string) => l.startsWith('IFC')), `expected IFC entities: ${labels.slice(0, 10)}`);
});

test('ifc/entityGraph returns the instance graph and ascii for the cursor entity', async () => {
  const text = sample;
  const line = text.split('\n').findIndex((l) => /^#6\s*=/.test(l));
  assert.ok(line >= 0, 'expected a #6 definition line');
  const res = await client.request('ifc/entityGraph', {
    textDocument: { uri: URI },
    position: { line, character: 10 },
  });
  assert.ok(res, 'should return a graph');
  assert.equal(res.root, 6);
  assert.ok(res.ascii.includes('◀ Items → #5 IFCSHAPEREPRESENTATION'), res.ascii);
  assert.ok(res.ascii.includes('▶ Location → #7 IFCCARTESIANPOINT'), res.ascii);
  assert.ok(res.nodes[5], 'should include node #5');
  assert.equal(res.nodes[5].incoming[0].attr, 'Representations');
});

test('ifc/entityGraph roots by explicit ref', async () => {
  const res = await client.request('ifc/entityGraph', {
    textDocument: { uri: URI },
    ref: 11,
    depth: 1,
  });
  assert.ok(res, 'should return a graph');
  assert.equal(res.root, 11);
});

test('hover includes the instance graph block', async () => {
  const text = sample;
  const line = text.split('\n').findIndex((l) => l.includes('(#5)'));
  const col = text.split('\n')[line].indexOf('#5');
  const hover = await client.request('textDocument/hover', {
    textDocument: { uri: URI },
    position: { line, character: col + 1 },
  });
  assert.ok(hover, 'should return a hover');
  const value = hover.contents.value ?? hover.contents[0].value;
  assert.ok(value.includes('Instance graph'), `hover should include the graph block: ${value}`);
  assert.ok(
    value.includes('◀ Representations → #4 IFCPRODUCTDEFINITIONSHAPE'),
    `graph should root at the hovered reference target: ${value}`,
  );
});

test('diagnostics are pushed on didOpen', async () => {
  // send a bad document with an arity mismatch
  const badUri = 'file:///bad.ifc';
  const badText = `ISO-10303-21;
HEADER;
ENDSEC;
DATA;
#1 = IFCPROJECT('only-one-arg');
ENDSEC;
END-ISO-10303-21;
`;
  const before = client.notifications.length;
  client.notify('textDocument/didOpen', {
    textDocument: { uri: badUri, languageId: 'ifc', version: 1, text: badText },
  });
  await new Promise((r) => setTimeout(r, 500));
  const diag = client.notifications
    .slice(before)
    .filter((n) => n.method === 'textDocument/publishDiagnostics')
    .find((n) => n.params?.uri === badUri);
  assert.ok(diag, 'expected a publishDiagnostics notification');
  assert.ok(diag.params.diagnostics.length >= 1, 'expected at least one diagnostic');
  const arity = diag.params.diagnostics.find((d: any) => d.message.includes('expects'));
  assert.ok(arity, `expected an arity diagnostic: ${JSON.stringify(diag.params.diagnostics)}`);
  assert.ok(arity.message.includes('9'), `arity diagnostic should mention 9 args: ${arity.message}`);
});

test('dynamic schema: IFC2X3 header loads IFC2X3 schema', async () => {
  const uri = 'file:///ifc2x3.ifc';
  const text = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC2X3'));
ENDSEC;
DATA;
#1 = IFCWALLSTANDARDCASE($, $, 'Wall', $, $, $, $);
ENDSEC;
END-ISO-10303-21;
`;
  client.notify('textDocument/didOpen', {
    textDocument: { uri, languageId: 'ifc', version: 1, text },
  });
  await new Promise((r) => setTimeout(r, 300));
  // Hover on the entity — the signature should come from the IFC2X3 schema
  const hover = await client.request('textDocument/hover', {
    textDocument: { uri },
    position: { line: 5, character: 20 },
  });
  assert.ok(hover, 'should return a hover');
  const value = hover.contents.value ?? hover.contents[0].value;
  assert.ok(value.includes('IFC2X3'), `hover should name the IFC2X3 schema: ${value}`);
  // Diagnostics should check arity against IFC2X3 (8 args), not IFC4 (9)
  const diag = client.notifications
    .filter((n) => n.method === 'textDocument/publishDiagnostics' && n.params?.uri === uri)
    .pop();
  assert.ok(diag, 'expected diagnostics for the IFC2X3 document');
  const arity = diag.params.diagnostics.find((d: any) => d.message.includes('expects'));
  assert.ok(arity, `expected arity diagnostic: ${JSON.stringify(diag.params.diagnostics)}`);
  assert.ok(arity.message.includes('8'), `IFC2X3 should expect 8 args: ${arity.message}`);
});

test('dynamic schema: unknown schema falls back with a diagnostic', async () => {
  const uri = 'file:///unknown.ifc';
  const text = `ISO-10303-21;
HEADER;
FILE_SCHEMA(('IFC9X'));
ENDSEC;
DATA;
#1 = IFCPROJECT($, $, $, $, $, $, $, $, $);
ENDSEC;
END-ISO-10303-21;
`;
  client.notify('textDocument/didOpen', {
    textDocument: { uri, languageId: 'ifc', version: 1, text },
  });
  await new Promise((r) => setTimeout(r, 300));
  const diag = client.notifications
    .filter((n) => n.method === 'textDocument/publishDiagnostics' && n.params?.uri === uri)
    .pop();
  assert.ok(diag, 'expected diagnostics for the unknown-schema document');
  const fallback = diag.params.diagnostics.find((d: any) => d.message.includes('not vendored'));
  assert.ok(fallback, `expected a fallback diagnostic: ${JSON.stringify(diag.params.diagnostics)}`);
  assert.ok(fallback.message.includes('IFC9X'), `diagnostic should name the unknown schema: ${fallback.message}`);
});
