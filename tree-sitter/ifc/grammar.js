/**
 * Tree-sitter grammar for IFC STEP Part 21 files (ISO 10303-21).
 *
 * Scope: lexical-level structure for syntax highlighting. Entities,
 * header items, comments, strings, references, numbers, enums, missing and
 * unspecified values are all captured as named nodes.
 */
module.exports = grammar({
  name: 'ifc',

  extras: $ => [/[ \t\r\n]/, $.comment],

  word: $ => $.identifier,

  rules: {
    source_file: $ => repeat(choice($.entity, $.header_item, $.comment, $.identifier, /[ \t\r\n]+/)),

    entity: $ => seq(
      $.reference,
      /\s*=\s*/,
      $.identifier,
      /\s*\(/,
      optional($.arguments),
      /\)/,
      /\s*;/
    ),

    header_item: $ => seq(
      $.header_keyword,
      optional($.arguments),
      /;/
    ),

    arguments: $ => seq(
      $.argument,
      repeat(seq(/\s*,\s*/, $.argument))
    ),

    argument: $ => choice(
      $.string,
      $.reference,
      $.number,
      $.enum,
      $.missing,
      $.unspecified,
      $.identifier,
      $.tuple
    ),

    tuple: $ => seq(/\(/, optional($.arguments), /\)/),

    string: $ => seq(/'/, repeat(choice(/''/, /[^']/)), /'/),

    reference: $ => /#[0-9]+/,

    number: $ => /-?[0-9]+(\.[0-9]*)?([Ee][+-]?[0-9]+)?/,

    enum: $ => /\.[A-Za-z0-9_]+\./,

    missing: $ => /\$/,

    unspecified: $ => /\*/,

    identifier: $ => /[A-Za-z_][A-Za-z0-9_]*/,

    header_keyword: $ => choice(
      'ISO-10303-21',
      'HEADER',
      'DATA',
      'ENDSEC',
      'END-ISO-10303-21',
      'FILE_DESCRIPTION',
      'FILE_NAME',
      'FILE_SCHEMA'
    ),

    comment: $ => /\/\*[\s\S]*?\*\//,
  },
});
