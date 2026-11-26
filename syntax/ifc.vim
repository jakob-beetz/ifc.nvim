" Vim syntax file for IFC STEP Part 21 files (ISO 10303-21)
" Maintainer: ifc.nvim

if exists("b:current_syntax")
  finish
endif

syn keyword ifcHeader ISO-10303-21 HEADER DATA ENDSEC END-ISO-10303-21
syn keyword ifcHeader FILE_DESCRIPTION FILE_NAME FILE_SCHEMA
syn match ifcComment /\/\*.*\*\//
syn match ifcRef /#[0-9]\+/
syn match ifcEnum /\.[A-Za-z0-9_]\+\./
syn match ifcNumber /-\?[0-9]\+(\.[0-9]*)\?([Ee][+-]?[0-9]\+)\?/
syn match ifcMissing /\$/
syn match ifcUnspecified /\*/
syn match ifcString /'[^']*\(''[^']*\)*'/
syn match ifcEntityName /=\s*[A-Za-z_][A-Za-z0-9_]*/
syn match ifcType /\<IFC[A-Za-z0-9_]*\>/

highlight link ifcHeader ifcSection
highlight link ifcComment Comment
highlight link ifcRef Number
highlight link ifcEnum Constant
highlight link ifcNumber Number
highlight link ifcMissing Constant
highlight link ifcUnspecified Constant
highlight link ifcString String
highlight link ifcEntityName Type
highlight link ifcType Type

let b:current_syntax = "ifc"
