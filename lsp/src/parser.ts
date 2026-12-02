/**
 * ISO 10303-21 (STEP) parser.
 *
 * Handles the header/data structure, `#n=NAME(...);` entities with
 * multi-line text, quoted strings with '' escapes, nested parens,
 * lists, references and missing values ($).
 */
import type { IfcDocument, IfcEntity, Position } from './types';

const isWhitespace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r';

interface Snapshot {
  pos: number;
  line: number;
  col: number;
}

class Scanner {
  pos = 0;
  line = 0;
  col = 0;

  constructor(public text: string) {}

  get done(): boolean {
    return this.pos >= this.text.length;
  }

  peek(offset = 0): string {
    return this.text[this.pos + offset] ?? '';
  }

  next(): string {
    const c = this.text[this.pos];
    if (c === undefined) return '';
    this.pos++;
    if (c === '\n') { this.line++; this.col = 0; }
    else this.col++;
    return c;
  }

  position(): Position {
    return { line: this.line, character: this.col };
  }

  save(): Snapshot {
    return { pos: this.pos, line: this.line, col: this.col };
  }

  restore(snap: Snapshot): void {
    this.pos = snap.pos;
    this.line = snap.line;
    this.col = snap.col;
  }

  skipWhitespace(): void {
    while (!this.done && isWhitespace(this.peek())) this.next();
  }

  /** Skip whitespace and block comments. */
  skipWhitespaceAndComments(): void {
    for (;;) {
      this.skipWhitespace();
      if (this.peek() === '/' && this.peek(1) === '*') {
        const end = this.text.indexOf('*/', this.pos + 2);
        if (end === -1) { this.pos = this.text.length; return; }
        // advance line/col through the comment
        const comment = this.text.slice(this.pos, end + 2);
        for (const c of comment) {
          if (c === '\n') { this.line++; this.col = 0; }
          else this.col++;
        }
        this.pos = end + 2;
        continue;
      }
      return;
    }
  }

  matchLiteral(literal: string): boolean {
    const end = this.pos + literal.length;
    if (end > this.text.length) return false;
    return this.text.slice(this.pos, end).toUpperCase() === literal.toUpperCase();
  }

  consumeLiteral(literal: string): boolean {
    if (!this.matchLiteral(literal)) return false;
    for (let i = 0; i < literal.length; i++) this.next();
    return true;
  }

  /** Match `#n =` — consumes it on success. Whitespace is allowed before `=`. */
  matchRef(): number | null {
    const snap = this.save();
    if (this.peek() !== '#') return null;
    this.next(); // #
    let digits = '';
    while (!this.done && /[0-9]/.test(this.peek())) digits += this.next();
    if (digits.length === 0) { this.restore(snap); return null; }
    this.skipWhitespace();
    if (!this.consumeLiteral('=')) { this.restore(snap); return null; }
    this.skipWhitespace();
    return parseInt(digits, 10);
  }

  /** Match an identifier ([A-Za-z_][A-Za-z0-9_]*). Consumes on success. */
  matchIdentifier(): string | null {
    if (!/[A-Za-z_]/.test(this.peek())) return null;
    let name = '';
    while (!this.done && /[A-Za-z0-9_]/.test(this.peek())) name += this.next();
    return name;
  }
}

export function offsetToPosition(text: string, offset: number): Position {
  let line = 0;
  let lastNewline = -1;
  for (let i = 0; i < offset; i++) {
    if (text[i] === '\n') { line++; lastNewline = i; }
  }
  return { line, character: offset - (lastNewline + 1) };
}

export function positionToOffset(text: string, pos: Position): number {
  let offset = 0;
  let line = 0;
  while (line < pos.line) {
    const nl = text.indexOf('\n', offset);
    if (nl === -1) return text.length;
    offset = nl + 1;
    line++;
  }
  return Math.min(offset + pos.character, text.length);
}

/**
 * Offset → Position converter backed by a line-start table, so parsing stays
 * O(n) instead of rescanning the document for every entity and argument.
 */
function linePositioner(text: string): (offset: number) => Position {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }
  return (offset: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo, character: offset - starts[lo] };
  };
}

/**
 * Scan the argument text of a parenthesized entity (text between the outer parens)
 * and return the raw top-level argument texts plus their start positions.
 * Returns null if the paren structure is unbalanced.
 */
function splitArgs(
  argsText: string,
  argsStartOffset: number,
  positionAt: (offset: number) => Position,
): { args: string[]; argStarts: Position[] } | null {
  const args: string[] = [];
  const argStarts: Position[] = [];
  let depth = 0;
  let inString = false;
  let i = 0;
  let argStart = 0;
  while (i < argsText.length) {
    const c = argsText[i];
    if (inString) {
      if (c === "'") {
        if (argsText[i + 1] === "'") { i += 2; continue; }
        inString = false;
      }
      i++;
      continue;
    }
    if (c === "'") { inString = true; i++; continue; }
    if (c === '(') { depth++; i++; continue; }
    if (c === ')') {
      depth--;
      if (depth < 0) return null;
      i++;
      continue;
    }
    if (c === ',' && depth === 0) {
      const raw = argsText.slice(argStart, i);
      const trimmed = raw.trim();
      if (trimmed.length > 0) {
        const leadingWs = raw.length - raw.trimStart().length;
        args.push(trimmed);
        argStarts.push(positionAt(argsStartOffset + argStart + leadingWs));
      }
      i++;
      argStart = i;
      continue;
    }
    i++;
  }
  const raw = argsText.slice(argStart);
  const trimmed = raw.trim();
  if (trimmed.length > 0) {
    const leadingWs = raw.length - raw.trimStart().length;
    args.push(trimmed);
    argStarts.push(positionAt(argsStartOffset + argStart + leadingWs));
  }
  return { args, argStarts };
}

/** Scan a parenthesized group starting at the opening `(` (already consumed? no — peeked). */
function readParenthesized(
  scanner: Scanner,
  text: string,
  startPos: Position,
): { argsText: string; endOffset: number; startOffset: number } | null {
  // scanner is positioned at the opening '('
  scanner.next(); // consume '('
  const startOffset = scanner.pos;
  const argsStartPos = scanner.position();
  let depth = 1;
  let inString = false;
  while (!scanner.done && depth > 0) {
    const c = scanner.peek();
    if (inString) {
      if (c === "'") {
        if (scanner.peek(1) === "'") { scanner.next(); scanner.next(); continue; }
        inString = false;
      }
      scanner.next();
      continue;
    }
    if (c === "'") { inString = true; scanner.next(); continue; }
    if (c === '(') { depth++; scanner.next(); continue; }
    if (c === ')') { depth--; scanner.next(); continue; }
    scanner.next();
  }
  const endOffset = scanner.pos; // past closing paren
  if (depth > 0) return null; // unbalanced
  const argsText = text.slice(startOffset, endOffset - 1); // minus closing paren
  void argsStartPos;
  return { argsText, endOffset, startOffset };
}

export function parseDocument(text: string): IfcDocument {
  // Strip a leading UTF-8 BOM
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const scanner = new Scanner(text);
  const positionAt = linePositioner(text);
  const entities: IfcEntity[] = [];
  const header: IfcEntity[] = [];
  const errors: { position: Position; message: string }[] = [];

  const parseEntity = (isHeader: boolean): void => {
    scanner.skipWhitespaceAndComments();
    const startPos = scanner.position();
    const startOffset = scanner.pos;
    const ref = isHeader ? null : scanner.matchRef();
    const name = scanner.matchIdentifier();
    if (!name) {
      errors.push({ position: startPos, message: 'Expected entity name' });
      // skip to the next semicolon at depth 0
      let depth = 0;
      let inString = false;
      let inComment = false;
      while (!scanner.done) {
        const c = scanner.peek();
        if (inComment) {
          if (c === '*' && scanner.peek(1) === '/') { scanner.next(); scanner.next(); inComment = false; }
          else scanner.next();
          continue;
        }
        if (inString) {
          if (c === "'") {
            if (scanner.peek(1) === "'") { scanner.next(); scanner.next(); continue; }
            inString = false;
          }
          scanner.next();
          continue;
        }
        if (c === '/' && scanner.peek(1) === '*') { inComment = true; scanner.next(); scanner.next(); continue; }
        if (c === "'") { inString = true; scanner.next(); continue; }
        if (c === '(') { depth++; scanner.next(); continue; }
        if (c === ')') { depth--; scanner.next(); continue; }
        if (c === ';' && depth === 0) { scanner.next(); break; }
        scanner.next();
      }
      return;
    }

    let args: string[] = [];
    let argStarts: Position[] = [];
    scanner.skipWhitespace();
    if (scanner.peek() === '(') {
      const parsed = readParenthesized(scanner, text, startPos);
      if (!parsed) {
        errors.push({ position: startPos, message: 'Unbalanced parentheses in entity' });
        return;
      }
      const split = splitArgs(parsed.argsText, parsed.startOffset, positionAt);
      if (split) { args = split.args; argStarts = split.argStarts; }
    }

    scanner.skipWhitespace();
    scanner.consumeLiteral(';');
    const endOffset = scanner.pos;
    const entity: IfcEntity = {
      ref,
      name,
      args,
      argStarts,
      raw: text.slice(startOffset, endOffset),
      section: isHeader ? 'header' : 'data',
      start: startPos,
      end: positionAt(endOffset),
    };
    if (isHeader) header.push(entity);
    else entities.push(entity);
  };

  // ---- header ----
  scanner.skipWhitespace();
  scanner.consumeLiteral('ISO-10303-21');
  scanner.skipWhitespace();
  scanner.consumeLiteral(';');
  scanner.skipWhitespace();
  if (scanner.matchLiteral('HEADER')) {
    scanner.consumeLiteral('HEADER');
    scanner.skipWhitespace();
    scanner.consumeLiteral(';');
    while (!scanner.done) {
      scanner.skipWhitespaceAndComments();
      if (scanner.matchLiteral('ENDSEC') || scanner.matchLiteral('DATA')) break;
      parseEntity(true);
    }
    scanner.skipWhitespace();
    scanner.consumeLiteral('ENDSEC');
    scanner.skipWhitespace();
    scanner.consumeLiteral(';');
  }

  // ---- data ----
  scanner.skipWhitespace();
  if (scanner.matchLiteral('DATA')) {
    scanner.consumeLiteral('DATA');
    scanner.skipWhitespace();
    scanner.consumeLiteral(';');
    while (!scanner.done) {
      scanner.skipWhitespaceAndComments();
      if (scanner.matchLiteral('ENDSEC')) break;
      parseEntity(false);
    }
    scanner.skipWhitespace();
    scanner.consumeLiteral('ENDSEC');
    scanner.skipWhitespace();
    scanner.consumeLiteral(';');
    scanner.skipWhitespace();
    scanner.consumeLiteral('END-ISO-10303-21');
    scanner.skipWhitespace();
    scanner.consumeLiteral(';');
  }

  return { entities, header, errors };
}

/**
 * Extract the schema name(s) from the FILE_SCHEMA header item.
 * `FILE_SCHEMA(('IFC4'))` → ['IFC4']; `FILE_SCHEMA(('IFC4','IFC4X1'))` → ['IFC4', 'IFC4X1'].
 * Returns [] when the header is absent or unparseable.
 */
export function headerSchemaNames(doc: IfcDocument): string[] {
  const header = doc.header.find((h) => h.name.toUpperCase() === 'FILE_SCHEMA');
  if (!header) return [];
  const names: string[] = [];
  for (const arg of header.args) {
    const matches = arg.matchAll(/'([^']*)'/g);
    for (const m of matches) {
      const name = m[1].trim();
      if (name && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

/** Build a lookup of entities by reference number. */
export function entitiesByRef(doc: IfcDocument): Map<number, IfcEntity> {
  const map = new Map<number, IfcEntity>();
  for (const e of doc.entities) {
    if (e.ref !== null) map.set(e.ref, e);
  }
  return map;
}

/** Find all `#n` reference occurrences in the document (text positions). */
export function findReferenceOccurrences(text: string, ref: number): Position[] {
  const occurrences: Position[] = [];
  const needle = `#${ref}`;
  let i = 0;
  while (i < text.length) {
    const idx = text.indexOf(needle, i);
    if (idx === -1) break;
    // ensure the next char is not a digit (avoid matching #1 inside #12)
    const next = text[idx + needle.length];
    if (next === undefined || !/[0-9]/.test(next)) {
      occurrences.push(offsetToPosition(text, idx));
    }
    i = idx + needle.length;
  }
  return occurrences;
}
