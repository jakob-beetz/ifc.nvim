-- ifc.nvim: navigation + syntax highlighting for IFC STEP Part 21 files
--
-- Usage (lazy.nvim):
--   { "jakob/ifc.nvim", ft = "ifc", opts = {} }
-- or manually:
--   require("ifc").setup()

local M = {}

---@class IfcOpts
---@field lsp? boolean|string   enable/disable the LSP (default: true)
---@field server_cmd? string[]  command used to launch the LSP server
---@field treesitter? boolean   enable/disable tree-sitter highlighting (default: true)

local default_opts = {
  lsp = true,
  server_cmd = nil, -- auto-detected: <plugin>/lsp/dist/src/server.js
  treesitter = true,
}

local function resolve_plugin_root()
  -- lua/ifc/init.lua -> plugin root is two levels up.
  local source = debug.getinfo(1, "S").source:sub(2)
  return vim.fn.fnamemodify(source, ":h:h:h")
end

local function resolve_server_cmd()
  local plugin_root = resolve_plugin_root()
  local server = plugin_root .. "/lsp/dist/src/server.js"
  return { "node", server }
end

---@param opts? IfcOpts
function M.setup(opts)
  opts = vim.tbl_deep_extend("force", default_opts, opts or {})

  if opts.treesitter then
    local plugin_root = resolve_plugin_root()
    local parser = nil
    for _, ext in ipairs({ "dylib", "so", "dll" }) do
      local candidate = plugin_root .. "/parser/ifc." .. ext
      if vim.fn.filereadable(candidate) == 1 then
        parser = candidate
        break
      end
    end
    if parser then
      vim.treesitter.language.add("ifc", { path = parser, filetype = "ifc" })
      local query_file = plugin_root .. "/queries/ifc/highlights.scm"
      if vim.fn.filereadable(query_file) == 1 then
        local text = table.concat(vim.fn.readfile(query_file), "\n")
        vim.treesitter.query.set("ifc", "highlights", text)
      end
      -- Start tree-sitter highlighting. setup() may run from a FileType
      -- handler (lazy `ft = "ifc"`), so also start it for already-loaded
      -- ifc buffers; later buffers are covered by the autocmd.
      local group = vim.api.nvim_create_augroup("ifc_treesitter", { clear = true })
      vim.api.nvim_create_autocmd("FileType", {
        group = group,
        pattern = "ifc",
        callback = function(args) pcall(vim.treesitter.start, args.buf, "ifc") end,
      })
      for _, b in ipairs(vim.api.nvim_list_bufs()) do
        if vim.api.nvim_buf_is_loaded(b) and vim.bo[b].filetype == "ifc" then
          pcall(vim.treesitter.start, b, "ifc")
        end
      end
    end
  end

  if opts.lsp then
    local cmd = opts.server_cmd or resolve_server_cmd()
    vim.lsp.config("ifc", {
      cmd = cmd,
      filetypes = { "ifc" },
      root_markers = { ".ifc.root", ".git" },
      single_file_support = true,
    })
    vim.lsp.enable("ifc")
  end

  -- Global so the pane can be toggled while it has focus.
  if vim.fn.exists(":IfcDoc") == 0 then
    vim.api.nvim_create_user_command("IfcDoc", function() require("ifc.doc").open() end,
      { desc = "IFC: toggle documentation pane" })
  end
end

return M
