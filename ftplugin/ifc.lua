-- ftplugin for IFC STEP Part 21 files

-- 2-space indentation is typical for STEP files
vim.bo["shiftwidth"] = 2
vim.bo["tabstop"] = 2
vim.bo["softtabstop"] = 2
vim.bo["expandtab"] = true

-- Keymaps (buffer-local). The leader is the user's configured mapleader.
local leader = vim.g.mapleader or "\\"
local map_opts = { buffer = true, silent = true, noremap = true }

-- Document symbols: telescope if available, else the built-in picker
vim.keymap.set("n", leader .. "is", function()
  local ok, builtin = pcall(require, "telescope.builtin")
  if ok then
    builtin.lsp_document_symbols()
  else
    vim.lsp.buf.document_symbol()
  end
end, vim.tbl_extend("force", map_opts, { desc = "IFC: document symbols" }))

-- Go to definition (reference → entity)
vim.keymap.set("n", leader .. "id", function() vim.lsp.buf.definition() end,
  vim.tbl_extend("force", map_opts, { desc = "IFC: go to definition" }))

-- References at cursor
vim.keymap.set("n", leader .. "ir", function() vim.lsp.buf.references() end,
  vim.tbl_extend("force", map_opts, { desc = "IFC: references" }))

-- Hover at cursor
vim.keymap.set("n", leader .. "ih", function() vim.lsp.buf.hover() end,
  vim.tbl_extend("force", map_opts, { desc = "IFC: hover" }))

-- Instance graph (floating window with the #n reference tree)
vim.keymap.set("n", leader .. "ig", function() require("ifc.graph").open() end,
  vim.tbl_extend("force", map_opts, { desc = "IFC: instance graph visualization" }))
vim.api.nvim_buf_create_user_command(0, "IfcGraph", function() require("ifc.graph").open() end,
  { desc = "IFC: instance graph visualization" })
