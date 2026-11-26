/**
 * Entity-instance graph for IFC STEP Part 21 documents.
 *
 * Builds the reference graph around a root entity (#n):
 *  - incoming: entities that reference the node, each labeled with the
 *    attribute of the referencing entity that holds the ref
 *  - args: the node's own top-level arguments (attribute label + value)
 *
 * and renders it as a `tree(1)`-style ASCII diagram so TUIs (and the VS Code
 * panel) can display it without a layout engine. The ASCII output is a pure
 * function of the graph, so both editors render identical bytes.
 */
import type { IfcDocument, IfcEntity } from './types';
import type { Position } from 'vscode-languageserver-types';
import { entitiesByRef } from './parser';
import type { SchemaIndex } from './schema';

/** Parameters of the `ifc/entityGraph` LSP request. */
export interface EntityGraphParams {
  textDocument: { uri: string };
  /** Cursor position; used to locate the root entity when `ref` is absent. */
  position?: Position;
  /** Explicit root reference (#n). Takes precedence over `position`. */
  ref?: number;
  /** Maximum tree depth in hops from the root (default 2). */
  depth?: number;
  /** Maximum number of graph nodes assembled (default 300). */
  maxNodes?: number;
  /** Maximum ASCII line width (default 64). */
  maxWidth?: number;
  /** Maximum children rendered per node (default 12). */
  perNodeCap?: number;
}

/** One connection site: where a reference enters (incoming) or leaves (args). */
export interface GraphSite {
  /** Referencing entity ref for incoming sites; -1 for argument sites. */
  ref: number;
  /** Flattened attribute label ('?' when the schema has no such attribute). */
  attr: string;
  /** Display value: `#n NAME` for references, raw argument text otherwise. */
  value: string;
  /** Raw argument text (argument sites only). */
  raw: string;
}

export interface GraphNode {
  ref: number;
  name: string;
  /** 0-based line of the entity definition. */
  line: number;
  /** True if the entity descends from IfcRoot (carries a Name attribute). */
  rooted: boolean;
  /** The instance's Name value, or null for unnamed/leaf geometries. */
  nameValue: string | null;
  /** Entities referencing this node (reverse edges). */
  incoming: GraphSite[];
  /** The node's own arguments (forward edges and values). */
  args: GraphSite[];
}

export interface EntityGraph {
  root: number;
  nodes: Map<number, GraphNode>;
  truncated: boolean;
}

export interface AsciiTreeOptions {
  depth?: number;
  perNodeCap?: number;
  maxWidth?: number;
}

/**
 * Scan an argument for `#n` references, skipping string literals (with `''`
 * escapes) so GUIDs and other string content never count as references.
 */
export function scanRefsInArg(arg: string): number[] {
  const refs: number[] = [];
  let i = 0;
  while (i < arg.length) {
    const c = arg[i];
    if (c === "'") {
      // skip the string literal
      i++;
      while (i < arg.length) {
        if (arg[i] === "'") {
          if (arg[i + 1] === "'") { i += 2; continue; }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (c === '#') {
      let j = i + 1;
      while (j < arg.length && /[0-9]/.test(arg[j])) j++;
      if (j > i + 1) refs.push(parseInt(arg.slice(i + 1, j), 10));
      i = j;
      continue;
    }
    i++;
  }
  return refs;
}

/** The instance's Name value (unquoted), or null when absent/unnamed. */
function instanceName(ent: IfcEntity, schema: SchemaIndex): string | null {
  const attrs = schema.get(ent.name)?.attributes;
  if (!attrs) return null;
  const idx = attrs.findIndex((a) => a.name === 'Name');
  if (idx < 0 || idx >= ent.args.length) return null;
  const raw = ent.args[idx].trim();
  if (raw.length < 2 || raw[0] !== "'" || raw[raw.length - 1] !== "'") return null;
  return raw.slice(1, -1).replace(/''/g, "'");
}

/** Display value for an argument: `#n NAME` for a bare reference, raw text otherwise. */
function argDisplay(raw: string, byRef: Map<number, IfcEntity>): string {
  const t = raw.trim();
  const refs = scanRefsInArg(t);
  if (refs.length === 1 && /^#\d+$/.test(t)) {
    const target = byRef.get(refs[0]);
    return target ? `#${refs[0]} ${target.name}` : t;
  }
  return t;
}

/**
 * Assemble the instance graph around `rootRef`, BFS-bounded by `depth` and
 * `maxNodes`. Both directions are indexed:
 *  - args: every top-level argument (with its flat attribute name)
 *  - incoming: every `#n` occurrence pointing at a node (with the attribute
 *    of the referencing entity that holds it)
 */
export function buildEntityGraph(
  doc: IfcDocument,
  schema: SchemaIndex,
  rootRef: number,
  opts: { depth?: number; maxNodes?: number } = {},
): EntityGraph {
  const depth = Math.max(1, opts.depth ?? 2);
  const maxNodes = Math.max(1, opts.maxNodes ?? 300);
  const byRef = entitiesByRef(doc);

  // Reverse index: ref -> referencing entities (one site per #n occurrence).
  const incomingMap = new Map<number, GraphSite[]>();
  for (const e of doc.entities) {
    if (e.ref === null) continue;
    for (let i = 0; i < e.args.length; i++) {
      const refs = scanRefsInArg(e.args[i]);
      if (refs.length === 0) continue;
      const site: GraphSite = {
        ref: e.ref,
        attr: schema.get(e.name)?.attributes[i]?.name ?? '?',
        value: `#${e.ref} ${e.name}`,
        raw: e.args[i],
      };
      for (const r of refs) {
        if (!incomingMap.has(r)) incomingMap.set(r, []);
        incomingMap.get(r)!.push(site);
      }
    }
  }

  const nodes = new Map<number, GraphNode>();
  const queue: Array<{ ref: number; d: number }> = [{ ref: rootRef, d: 0 }];
  const visited = new Set<number>();
  let truncated = false;
  while (queue.length > 0) {
    const { ref, d } = queue.shift()!;
    if (visited.has(ref)) continue;
    if (!byRef.has(ref)) continue;
    if (nodes.size >= maxNodes) {
      truncated = true;
      break;
    }
    visited.add(ref);
    const ent = byRef.get(ref)!;
    const args: GraphSite[] = ent.args.map((raw, i) => ({
      ref: -1,
      attr: schema.get(ent.name)?.attributes[i]?.name ?? '?',
      value: argDisplay(raw, byRef),
      raw,
    }));
    const incoming = (incomingMap.get(ref) ?? []).map((s) => ({ ...s }));
    nodes.set(ref, {
      ref,
      name: ent.name,
      line: ent.start.line,
      rooted: schema.rooted(ent.name),
      nameValue: instanceName(ent, schema),
      incoming,
      args,
    });
    if (d < depth) {
      for (const s of incoming) {
        if (!visited.has(s.ref)) queue.push({ ref: s.ref, d: d + 1 });
      }
    }
  }

  return { root: rootRef, nodes, truncated };
}

/** Annotate `#n` references in a raw value with entity names known to the graph. */
function annotateRefs(raw: string, nodes: Map<number, GraphNode>): string {
  return raw.replace(/#(\d+)/g, (match, digits, offset, full) => {
    const r = parseInt(digits, 10);
    const t = nodes.get(r);
    if (!t) return match;
    // Skip refs already expanded by argDisplay (`#7 NAME` → followed by a
    // space, or already annotated → followed by `:`); only annotate list refs.
    const after = full[offset + match.length];
    if (after === ' ' || after === ':') return match;
    return `#${r}: ${t.name}`;
  });
}

/**
 * Truncate to `width` chars; never leave a `#nn` token cut in half.
 * Multi-line STEP strings (allowed in real files) are collapsed to a single
 * space first, so a tree line is always exactly one physical line.
 */
function clip(text: string, width: number): string {
  text = text.replace(/[\r\n\t]+/g, ' ');
  if (text.length <= width) return text;
  let cut = text.slice(0, width - 1);
  const partial = /#(\d*)$/.exec(cut);
  if (partial && partial[1].length > 0) {
    const rest = text.slice(cut.length).match(/^\d*/)![0];
    if (rest) cut += rest;
  }
  return cut + '…';
}

/**
 * Render the graph as a `tree(1)`-style ASCII diagram.
 *
 * The root entity is the tree root. Incoming references hang off it as child
 * lines marked `◀` (who references me), its own arguments as `▶` (whom/what I
 * reference). Recurse into incoming references up to `depth` levels; deeper
 * sites render as leaves. Per-node children are capped with an elision line.
 */
export function renderAsciiTree(graph: EntityGraph, opts: AsciiTreeOptions = {}): string {
  const maxLevel = Math.max(1, opts.depth ?? 2);
  const perNodeCap = Math.max(1, opts.perNodeCap ?? 12);
  const maxWidth = Math.max(40, opts.maxWidth ?? 64);
  const root = graph.nodes.get(graph.root);
  if (!root) return '';
  const lines: string[] = [];

  // Node label. Rooted entities carry their instance Name in bold right after
  // the `#n`, so the name reads before the type: `#3 **Sample Wall** IFCWALL…`.
  const labelOf = (node: GraphNode): string =>
    node.nameValue
      ? `#${node.ref} **${node.nameValue}** ${node.name}`
      : `#${node.ref} ${node.name}`;

  const render = (
    node: GraphNode,
    level: number,
    prefix: string,
    isLast: boolean,
    path: Set<number>,
    label?: string,
  ): void => {
    // Recursed incoming nodes carry their site text (`◀ Items → #5 …`) so the
    // edge label survives; the root shows the `◀ current` marker instead.
    const text = label ?? `${labelOf(node)}   ◀ current`;
    const connector = level === 1 ? '' : isLast ? '└─ ' : '├─ ';
    lines.push(clip(prefix + connector + text, maxWidth));

    const children: Array<{ kind: 'in' | 'arg'; text: string; ref: number | null }> = [];
    for (const s of node.incoming) {
      const target = graph.nodes.get(s.ref);
      const shown = target ? labelOf(target) : s.value;
      children.push({ kind: 'in', ref: s.ref, text: `◀ ${s.attr} → ${shown}` });
    }
    for (const s of node.args) {
      children.push({ kind: 'arg', ref: null, text: `▶ ${s.attr} → ${annotateRefs(s.value, graph.nodes)}` });
    }

    let shown = children;
    let more = 0;
    if (children.length > perNodeCap) {
      shown = children.slice(0, perNodeCap);
      more = children.length - perNodeCap;
    }
    const childPrefix = prefix + (level === 1 ? '' : isLast ? '   ' : '│  ');

    shown.forEach((child, i) => {
      const lastShown = i === shown.length - 1 && more === 0;
      // Recurse into incoming refs while within the depth budget.
      if (child.kind === 'in' && level < maxLevel) {
        const target = graph.nodes.get(child.ref!);
        const cyclic = target !== undefined && (target.ref === node.ref || path.has(target.ref));
        // Two-hop expansion only for named (IfcRoot-descended) entities: geometry
        // leaf types are shown once and not descended into.
        if (target && !cyclic && target.rooted) {
          const next = new Set(path);
          next.add(node.ref);
          render(target, level + 1, childPrefix, lastShown, next, child.text);
          return;
        }
        lines.push(clip(
          childPrefix + (lastShown ? '└─ ' : '├─ ') + child.text + (cyclic ? '  ∿' : ''),
          maxWidth,
        ));
        return;
      }
      lines.push(clip(childPrefix + (lastShown ? '└─ ' : '├─ ') + child.text, maxWidth));
    });
    if (more > 0) {
      lines.push(clip(childPrefix + '└─ … ' + more + ' more', maxWidth));
    }
  };

  render(root, 1, '', true, new Set<number>());
  return lines.join('\n');
}
