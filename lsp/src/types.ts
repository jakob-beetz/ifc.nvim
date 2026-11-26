export interface Position {
  line: number;      // 0-based
  character: number; // 0-based
}

export interface IfcEntity {
  /** Entity reference number from the `#n` prefix, null if absent. */
  ref: number | null;
  /** Entity type, e.g. IFCPROJECT. */
  name: string;
  /** Raw text of each top-level argument (without surrounding parens). */
  args: string[];
  /** Position of each argument's first character (0-based). */
  argStarts: Position[];
  /** Raw source text of the whole entity (including `#n=` and trailing `;`). */
  raw: string;
  section: 'header' | 'data';
  start: Position;
  end: Position; // position of the character after the trailing `;`
}

export interface IfcDocument {
  entities: IfcEntity[];
  /** Header statements (FILE_DESCRIPTION, FILE_NAME, FILE_SCHEMA). */
  header: IfcEntity[];
  /** Number of entities that failed to parse (kept out of `entities`). */
  errors: { position: Position; message: string }[];
}
