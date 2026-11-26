/**
 * VS Code client for the IFC STEP Part 21 language server.
 *
 * The server is bundled at server/server.js (built from the lsp/ package).
 *
 * `ifc.showGraph` ("IFC: Instance graph visualization") opens a webview panel that
 * renders the `tree(1)`-style ASCII instance diagram around the entity at the
 * editor cursor, live-updating on selection changes and edits.
 */
import * as path from 'path';
import { workspace, window, commands, ExtensionContext, ViewColumn, WebviewPanel } from 'vscode';
import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  TransportKind,
} from 'vscode-languageclient/node';

let client: LanguageClient | undefined;
let graphPanel: WebviewPanel | undefined;
let refreshTimer: NodeJS.Timeout | undefined;
let docsPanel: WebviewPanel | undefined;
let docsTimer: NodeJS.Timeout | undefined;
const output = window.createOutputChannel('IFC-LSP');

function graphHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';">
</head>
<body>
<pre id="out" style="font-family: var(--vscode-editor-font-family), 'Menlo', monospace; font-size: 13px; color: var(--vscode-foreground);"></pre>
<script>
const vscode = acquireVsCodeApi();
vscode.postMessage({ type: 'ready', v: 5 });
window.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'graph') {
    const el = document.getElementById('out');
    try {
      el.textContent = '';
      const raw = e.data.text || '(no entity under cursor)';
      // Bold spans arrive as single-line double-star names (the server strips
      // newlines). Rebuild as text nodes + strong elements: no innerHTML, no
      // string-to-HTML parsing, nothing for a CSP to block.
      const parts = raw.split(/\*\*(.+?)\*\*/g);
      for (let i = 0; i < parts.length; i++) {
        if (i % 2 === 1) {
          const b = document.createElement('strong');
          b.textContent = parts[i];
          el.appendChild(b);
        } else {
          el.appendChild(document.createTextNode(parts[i]));
        }
      }
    } catch (err) {
      el.textContent = 'render error: ' + String(err);
      vscode.postMessage({ type: 'error', message: String(err) });
    }
  }
});
</script>
</body>
</html>`;
}

function docsHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';">
<style>
  body { padding: 10px 14px; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); }
  #docs p { margin: 0 0 10px; line-height: 1.45; }
  #docs pre { margin: 0 0 10px; padding: 8px 10px; overflow-x: auto; white-space: pre;
    background: var(--vscode-textCodeBlock-background); border-radius: 4px;
    font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; line-height: 1.4; }
  #docs code { font-family: var(--vscode-editor-font-family, monospace); font-size: 0.95em;
    background: var(--vscode-textCodeBlock-background); border-radius: 3px; padding: 0 3px; }
  #docs strong { font-weight: 600; }
</style>
</head>
<body>
<div id="docs"></div>
<script>
const vscode = acquireVsCodeApi();
const TICK = String.fromCharCode(96);

function addCode(el, text) {
  const re = new RegExp(TICK + '([^' + TICK + ']+)' + TICK, 'g');
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
    const code = document.createElement('code');
    code.textContent = m[1];
    el.appendChild(code);
    last = re.lastIndex;
  }
  if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
}

function addInline(el, text) {
  const strong = /\\*\\*([^*]+)\\*\\*/g;
  let last = 0;
  let m;
  while ((m = strong.exec(text)) !== null) {
    if (m.index > last) addCode(el, text.slice(last, m.index));
    const b = document.createElement('strong');
    addCode(b, m[1]);
    el.appendChild(b);
    last = strong.lastIndex;
  }
  if (last < text.length) addCode(el, text.slice(last));
}

function addBoldOnly(el, text) {
  const strong = /\\*\\*([^*]+)\\*\\*/g;
  let last = 0;
  let m;
  while ((m = strong.exec(text)) !== null) {
    if (m.index > last) el.appendChild(document.createTextNode(text.slice(last, m.index)));
    const b = document.createElement('strong');
    b.textContent = m[1];
    el.appendChild(b);
    last = strong.lastIndex;
  }
  if (last < text.length) el.appendChild(document.createTextNode(text.slice(last)));
}

function render(text) {
  const root = document.getElementById('docs');
  root.textContent = '';
  const lines = (text || '').split(/\\r?\\n/);
  let i = 0;
  while (i < lines.length) {
    if (/^\\s*\`\`\`/.test(lines[i])) {
      const code = [];
      i++;
      while (i < lines.length && !/^\\s*\`\`\`/.test(lines[i])) { code.push(lines[i]); i++; }
      i++;
      const pre = document.createElement('pre');
      for (let k = 0; k < code.length; k++) {
        if (k > 0) pre.appendChild(document.createTextNode('\\n'));
        addBoldOnly(pre, code[k]);
      }
      root.appendChild(pre);
      continue;
    }
    if (lines[i].trim() === '') { i++; continue; }
    const p = document.createElement('p');
    addInline(p, lines[i]);
    root.appendChild(p);
    i++;
  }
}

vscode.postMessage({ type: 'ready', v: 1 });
window.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'docs') {
    try {
      render(e.data.text || '');
    } catch (err) {
      document.getElementById('docs').textContent = 'render error: ' + String(err);
      vscode.postMessage({ type: 'error', message: String(err) });
    }
  }
});
</script>
</body>
</html>`;
}

function postDocs(text: string): void {
  docsPanel?.webview.postMessage({ type: 'docs', text });
}

async function refreshDocs(): Promise<void> {
  if (!client) {
    output.appendLine('refreshDocs: skipped — LSP client not started yet');
    return;
  }
  if (!docsPanel || !docsPanel.visible) {
    output.appendLine('refreshDocs: skipped — panel not visible');
    return;
  }
  const editor = window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'ifc') {
    postDocs('No IFC editor active.');
    return;
  }
  const params = {
    textDocument: { uri: editor.document.uri.toString() },
    position: editor.selection.active,
  };
  try {
    const result: unknown = await client.sendRequest('textDocument/hover', params);
    let text = '';
    if (result !== null && typeof result === 'object' && 'contents' in result) {
      const contents = result.contents;
      if (typeof contents === 'string') {
        text = contents;
      } else if (contents !== null && typeof contents === 'object' && 'value' in contents) {
        const value = contents.value;
        text = typeof value === 'string' ? value : '';
      }
    }
    if (text === '') text = 'No documentation at the cursor.';
    output.appendLine(
      `docs <- ${text.length} chars at ${params.position.line}:${params.position.character}`,
    );
    postDocs(text);
  } catch (err) {
    output.appendLine(`docs ERROR: ${String(err)}`);
    postDocs(`Error: ${String(err)}`);
  }
}

function scheduleDocsRefresh(): void {
  clearTimeout(docsTimer);
  docsTimer = setTimeout(() => {
    void refreshDocs();
  }, 120);
}

function showDocs(): void {
  if (docsPanel) {
    docsPanel.dispose();
    docsPanel = undefined;
  }
  docsPanel = window.createWebviewPanel(
    'ifcDocs',
    'IFC: documentation',
    ViewColumn.Beside,
    { enableScripts: true },
  );
  docsPanel.webview.html = docsHtml();
  output.appendLine('docs panel created');
  docsPanel.webview.onDidReceiveMessage((msg) => {
    if (msg && msg.type === 'ready') {
      void refreshDocs();
    }
    if (msg && msg.type === 'error' && 'message' in msg) {
      output.appendLine(`docs webview error: ${String(msg.message)}`);
    }
  });
  docsPanel.onDidChangeViewState((e) => {
    if (e.webviewPanel.visible) void refreshDocs();
  });
  docsPanel.onDidDispose(() => {
    output.appendLine('docs panel disposed');
    docsPanel = undefined;
  });
  docsPanel.reveal();
}

function postGraph(text: string): void {
  graphPanel?.webview.postMessage({ type: 'graph', text });
}

async function refreshGraph(): Promise<void> {
  if (!client) {
    output.appendLine('refreshGraph: skipped — LSP client not started yet');
    return;
  }
  if (!graphPanel || !graphPanel.visible) {
    output.appendLine('refreshGraph: skipped — panel not visible');
    return;
  }
  const editor = window.activeTextEditor;
  if (!editor) {
    output.appendLine('refreshGraph: skipped — no active text editor');
    return;
  }
  if (editor.document.languageId !== 'ifc') {
    // Reading the IFC-LSP output channel focuses the Log editor — not noise
    // worth logging, so stay quiet for it.
    if (editor.document.languageId !== 'Log') {
      output.appendLine(
        `refreshGraph: skipped — active editor is '${editor.document.languageId}', not 'ifc'`,
      );
    }
    return;
  }
  const params = {
    textDocument: { uri: editor.document.uri.toString() },
    position: editor.selection.active,
    depth: 2,
    maxWidth: 72,
  };
  output.appendLine(
    `entityGraph -> ${params.textDocument.uri} at ${params.position.line}:${params.position.character}`,
  );
  try {
    const result: unknown = await client.sendRequest('ifc/entityGraph', params);
    if (result !== null && typeof result === 'object' && 'ascii' in result) {
      const ascii = result.ascii;
      if (typeof ascii === 'string') {
        output.appendLine(`entityGraph <- ${ascii.length} chars, ${ascii.split('\n').length} lines`);
        // Fallback surface: the graph always lands in this channel too, so it
        // is visible even if the webview ever fails.
        output.appendLine(ascii);
        postGraph(ascii);
      } else {
        output.appendLine('entityGraph <- non-string ascii field');
        postGraph('(no entity under cursor)');
      }
    } else {
      output.appendLine('entityGraph <- null result (no entity at cursor)');
      postGraph('(no entity under cursor)');
    }
  } catch (err) {
    output.appendLine(`entityGraph ERROR: ${String(err)}`);
    postGraph(`error: ${String(err)}`);
  }
}

function scheduleRefresh(): void {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    void refreshGraph();
  }, 150);
}

function showGraph(): void {
  // Always create a fresh panel: VS Code can restore stale webview panels
  // (with older script versions) across reloads, which showed up as phantom
  // render errors from code that no longer ships.
  if (graphPanel) {
    graphPanel.dispose();
    graphPanel = undefined;
  }
  if (!graphPanel) {
    graphPanel = window.createWebviewPanel(
      'ifcGraph',
      'IFC: instance graph visualization',
      ViewColumn.Beside,
      { enableScripts: true },
    );
    graphPanel.webview.html = graphHtml();
    output.appendLine('panel created');
    // The webview announces itself when its listener is attached; only then
    // post the first graph, or the initial message is lost while the page
    // loads and the panel stays blank until the next cursor move.
    graphPanel.webview.onDidReceiveMessage((msg) => {
      const type =
        msg !== null && typeof msg === 'object' && 'type' in msg ? String(msg.type) : String(msg);
      output.appendLine(
        `webview message: ${type}${type === 'ready' && msg && 'v' in msg ? ` (script v${String(msg.v)})` : ''}`,
      );
      if (msg && msg.type === 'ready') {
        void refreshGraph();
      }
      if (msg !== null && typeof msg === 'object' && 'type' in msg && msg.type === 'error' && 'message' in msg) {
        output.appendLine(`webview error: ${String(msg.message)}`);
      }
    });
    graphPanel.onDidChangeViewState((e) => {
      output.appendLine(`panel view state: visible=${e.webviewPanel.visible}`);
      if (e.webviewPanel.visible) void refreshGraph();
    });
    graphPanel.onDidDispose(() => {
      output.appendLine('panel disposed');
      graphPanel = undefined;
    });
  }
  graphPanel.reveal();
}

export function activate(context: ExtensionContext) {
  const serverModule = context.asAbsolutePath(path.join('server', 'server.js'));

  const serverOptions: ServerOptions = {
    run: { module: serverModule, transport: TransportKind.stdio },
    debug: { module: serverModule, transport: TransportKind.stdio },
  };

  const clientOptions: LanguageClientOptions = {
    documentSelector: [{ scheme: 'file', language: 'ifc' }],
    synchronize: {
      fileEvents: workspace.createFileSystemWatcher('**/*.ifc'),
    },
  };

  client = new LanguageClient(
    'ifc-lsp',
    'IFC STEP Part 21 Language Server',
    serverOptions,
    clientOptions,
  );

  context.subscriptions.push(commands.registerCommand('ifc.showGraph', showGraph));
  context.subscriptions.push(commands.registerCommand('ifc.showDocs', showDocs));
  context.subscriptions.push(
    window.onDidChangeTextEditorSelection(() => {
      scheduleRefresh();
      scheduleDocsRefresh();
    }),
    window.onDidChangeActiveTextEditor(() => {
      scheduleRefresh();
      scheduleDocsRefresh();
    }),
    workspace.onDidChangeTextDocument(() => {
      scheduleRefresh();
      scheduleDocsRefresh();
    }),
  );

  client.start();
}

export function deactivate(): Thenable<void> | undefined {
  if (!client) {
    return undefined;
  }
  return client.stop();
}
