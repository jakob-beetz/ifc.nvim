; Header keywords (ISO-10303-21, HEADER, DATA, ENDSEC, END-ISO-10303-21, ...)
(header_keyword) @keyword

; Comments
(comment) @comment

; Strings
(string) @string

; References (#n) and numeric literals
(reference) @number
(number) @number

; Enums (.NAME.), missing values ($), unspecified values (*)
(enum) @constant
(missing) @constant
(unspecified) @constant

; Entity names
(entity (identifier) @type)
