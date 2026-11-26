-- Persistent documentation pane for IFC STEP Part 21 files.
--
-- `:IfcDoc` opens a side window that shows the hover content (schema signature,
-- attribute list, instance-graph block) for the entity under the cursor and
-- follows the cursor while you edit. `:IfcDoc` again closes it.
--
-- The pane is a passive plain-text scratch buffer (markdown markers and code
-- fences stripped, bold via extmarks); keystrokes stay in the source window.
-- Use <C-w>l / <C-w>h to scroll the pane if needed.

local M = {}

local pane_win = nil
local pane_buf = nil
local src_buf = nil
local pending = 0

local PANE_WIDTH = 62
local DEBOUNCE_MS = 120

local function valid()
  return pane_win ~= nil and vim.api.nvim_win_is_valid(pane_win)
end

local function ensure_buf()
  if pane_buf ~= nil and vim.api.nvim_buf_is_valid(pane_buf) then
    return pane_buf
  end
  pane_buf = vim.api.nvim_create_buf(false, true)
  vim.bo[pane_buf].buftype = "nofile"
  vim.bo[pane_buf].bufhidden = "hide"
  vim.bo[pane_buf].swapfile = false
  vim.bo[pane_buf].undolevels = -1
  vim.b[pane_buf].ifc_doc_pane = true
  return pane_buf
end

local ns = vim.api.nvim_create_namespace("IfcDoc")

--- Strip inline-code backticks and bold markers from one hover line.
--- Returns the plain text and 0-based byte ranges of the bold segments.
local function render_line(line)
  line = line:gsub("`", "")
  local out, marks, lo = {}, {}, 1
  while true do
    local s1 = line:find("%*%*", lo)
    if s1 == nil then
      out[#out + 1] = line:sub(lo)
      break
    end
    out[#out + 1] = line:sub(lo, s1 - 1)
    local s2 = line:find("%*%*", s1 + 2)
    if s2 == nil then
      out[#out + 1] = line:sub(s1)
      break
    end
    local seg = line:sub(s1 + 2, s2 - 1)
    out[#out + 1] = seg
    marks[#marks + 1] = { col = #table.concat(out) - #seg, len = #seg }
    lo = s2 + 2
  end
  return table.concat(out), marks
end

--- Replace the pane contents: drop code-fence delimiters, collapse blank
--- runs, remove markdown markers, and bold what was **strong**.
local function set_lines(lines)
  local buf = ensure_buf()
  local plain, marks = {}, {}
  for _, line in ipairs(lines) do
    if not line:match("^%s*```") then
      if line:match("^%s*$") then
        if #plain > 0 and plain[#plain] ~= "" then
          plain[#plain + 1] = ""
        end
      else
        local text, m = render_line(line)
        plain[#plain + 1] = text
        for _, range in ipairs(m) do
          marks[#marks + 1] = { line = #plain, col = range.col, len = range.len }
        end
      end
    end
  end
  if #plain > 0 and plain[#plain] == "" then
    plain[#plain] = nil
  end

  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, plain)
  vim.bo[buf].modifiable = false
  vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
  if #marks > 0 then
    vim.api.nvim_set_hl(0, "IfcDocBold", { bold = true, default = true })
    for _, m in ipairs(marks) do
      vim.api.nvim_buf_set_extmark(buf, ns, m.line - 1, m.col, {
        end_col = m.col + m.len,
        hl_group = "IfcDocBold",
      })
    end
  end
end

--- Render the hover result for the cursor position in the source buffer.
local function update()
  if not valid() then
    return
  end
  local buf = src_buf
  if buf == nil or not vim.api.nvim_buf_is_valid(buf) or vim.bo[buf].filetype ~= "ifc" then
    return
  end

  local client = nil
  for _, c in ipairs(vim.lsp.get_clients({ bufnr = buf, name = "ifc" })) do
    client = c
    break
  end
  if client == nil then
    set_lines({ "IfcDoc: ifc LSP client is not running." })
    return
  end

  local win = vim.fn.bufwinid(buf)
  if win == -1 or not vim.api.nvim_win_is_valid(win) then
    win = vim.api.nvim_get_current_win()
  end
  local params = vim.lsp.util.make_position_params(win, client.offset_encoding)

  pending = pending + 1
  local generation = pending
  vim.lsp.buf_request(buf, "textDocument/hover", params, function(err, result)
    if generation ~= pending or not valid() then
      return
    end
    if err ~= nil or result == nil or result.contents == nil then
      set_lines({ "No documentation at the cursor." })
      return
    end
    local lines = vim.lsp.util.convert_input_to_markdown_lines(result.contents)
    if #lines == 0 then
      lines = { "No documentation at the cursor." }
    end
    set_lines(lines)
  end)
end

local function schedule_update()
  pending = pending + 1
  local generation = pending
  vim.defer_fn(function()
    if generation == pending then
      update()
    end
  end, DEBOUNCE_MS)
end

local function setup_autocmds()
  local group = vim.api.nvim_create_augroup("IfcDoc", { clear = true })
  vim.api.nvim_create_autocmd({ "CursorMoved", "BufEnter" }, {
    group = group,
    callback = function()
      if not valid() then
        return
      end
      local buf = vim.api.nvim_get_current_buf()
      if buf ~= pane_buf and vim.bo[buf].filetype == "ifc" then
        src_buf = buf
        schedule_update()
      end
    end,
  })
  vim.api.nvim_create_autocmd("WinClosed", {
    group = group,
    callback = function(ev)
      if valid() and tonumber(ev.match) == pane_win then
        pane_win = nil
      end
    end,
  })
end

function M.close()
  if valid() then
    vim.api.nvim_win_close(pane_win, true)
  end
  pane_win = nil
end

--- Toggle the documentation pane for the current IFC buffer.
function M.open()
  if valid() then
    M.close()
    return
  end

  local buf = vim.api.nvim_get_current_buf()
  if vim.bo[buf].filetype ~= "ifc" then
    vim.notify("IfcDoc: not an ifc file", vim.log.levels.WARN)
    return
  end
  if vim.tbl_isempty(vim.lsp.get_clients({ bufnr = buf, name = "ifc" })) then
    vim.notify("IfcDoc: ifc LSP client not running (does require('ifc').setup() run?)", vim.log.levels.WARN)
    return
  end

  setup_autocmds()
  src_buf = buf
  local src_win = vim.api.nvim_get_current_win()
  vim.cmd("botright " .. PANE_WIDTH .. "vsplit")
  pane_win = vim.api.nvim_get_current_win()
  vim.api.nvim_win_set_buf(pane_win, ensure_buf())
  vim.wo[pane_win].winfixwidth = true
  vim.wo[pane_win].number = false
  vim.wo[pane_win].relativenumber = false
  vim.wo[pane_win].signcolumn = "no"
  vim.wo[pane_win].wrap = true
  vim.wo[pane_win].linebreak = true
  vim.api.nvim_set_current_win(src_win)
  update()
end

return M
