-- Instance-graph viewer for IFC STEP Part 21 files.
--
-- Requests `ifc/entityGraph` from the bundled language server and renders the
-- returned ASCII diagram (tree(1)-style, incoming refs above the current
-- node, its arguments below) in a floating window.
--
-- Keys inside the float:
--   <CR>  jump to the #n definition on the cursor line (closes the float)
--   r     re-root the graph at the #n on the cursor line
--   q     close

local M = {}

local src_buf = nil
local src_win = nil
local win = nil
local buf = nil

local function close()
  if win ~= nil and vim.api.nvim_win_is_valid(win) then
    vim.api.nvim_win_close(win, true)
  end
  win = nil
end

--- Extract the first `#n` on the float's current line, or nil.
local function ref_on_line()
  local line = vim.api.nvim_get_current_line()
  return line:match("#(%d+)")
end

--- Jump to the definition of the #n under the cursor.
local function jump()
  local ref = ref_on_line()
  close()
  if ref == nil then
    return
  end
  -- The float is gone, so the source window is current again. searchpos with
  -- the 'n' flag only reports; it does not move the cursor.
  local pos = vim.fn.searchpos("#" .. ref .. "[ \t]*=", "n")
  if pos[1] > 0 then
    vim.api.nvim_win_set_cursor(0, { pos[1], math.max(pos[2] - 1, 0) })
    vim.cmd("normal! zz")
  end
end

--- Assigned below (after open_float); forward declaration so re_root can use it.
local request_graph

--- Re-root the graph at the #n under the cursor (keeps the float open).
local function re_root()
  local ref = ref_on_line()
  if ref ~= nil and src_buf ~= nil then
    request_graph(src_buf, { ref = tonumber(ref) })
  end
end

-- Strip `**name**` bold markers and record their 1-based byte columns so the
-- float can render the rooted-entity names in bold via a highlight group.
local function strip_bold_and_mark(line)
  local out = {}
  local marks = {}
  local lo = 1
  while true do
    local s1 = line:find("%*%*", lo)
    if not s1 then
      out[#out + 1] = line:sub(lo)
      break
    end
    out[#out + 1] = line:sub(lo, s1 - 1)
    local s2 = line:find("%*%*", s1 + 2)
    if not s2 then
      out[#out + 1] = line:sub(s1)
      break
    end
    local seg = line:sub(s1 + 2, s2 - 1)
    out[#out + 1] = seg
    marks[#marks + 1] = { col = #table.concat(out) - #seg + 1, len = #seg }
    lo = s2 + 2
  end
  return table.concat(out), marks
end

local function open_float(lines)
  if buf == nil or not vim.api.nvim_buf_is_valid(buf) then
    buf = vim.api.nvim_create_buf(false, true) -- scratch
    vim.bo[buf].buftype = "nofile"
    vim.bo[buf].bufhidden = "wipe"
    vim.bo[buf].swapfile = false
  end
  local hint = { "", "Enter: jump · r: re-root · q: close" }
  local all = vim.list_extend(lines, hint)
  local ns = vim.api.nvim_create_namespace("IfcGraph")
  local hl = {}
  for i, line in ipairs(all) do
    local plain, marks = strip_bold_and_mark(line)
    all[i] = plain
    for _, m in ipairs(marks) do
      hl[#hl + 1] = { line = i - 1, col = m.col - 1, len = m.len }
    end
  end
  vim.bo[buf].modifiable = true
  vim.api.nvim_buf_set_lines(buf, 0, -1, false, all)
  vim.api.nvim_buf_clear_namespace(buf, ns, 0, -1)
  vim.bo[buf].modifiable = false
  if #hl > 0 then
    vim.api.nvim_set_hl(0, "IfcGraphName", { bold = true })
    for _, h in ipairs(hl) do
      vim.api.nvim_buf_add_highlight(buf, ns, "IfcGraphName", h.line, h.col, h.col + h.len)
    end
  end

  local width = 0
  for _, l in ipairs(all) do
    width = math.max(width, vim.fn.strdisplaywidth(l))
  end
  width = math.min(math.max(width + 2, 30), math.max(vim.o.columns - 8, 30))
  local height = math.min(#all + 2, math.max(vim.o.lines - 8, 3))

  local config = {
    relative = "editor",
    width = width,
    height = height,
    row = math.max(0, math.floor((vim.o.lines - height) / 2) - 4),
    col = math.max(0, math.floor((vim.o.columns - width) / 2)),
    style = "minimal",
    border = "rounded",
    title = "IFC instance graph visualization",
  }
  if win ~= nil and vim.api.nvim_win_is_valid(win) then
    vim.api.nvim_win_set_config(win, config)
    vim.api.nvim_win_set_buf(win, buf)
  else
    win = vim.api.nvim_open_win(buf, true, config)
  end

  vim.keymap.set("n", "q", close, { buffer = buf, nowait = true })
  vim.keymap.set("n", "<CR>", jump, { buffer = buf, nowait = true })
  vim.keymap.set("n", "r", re_root, { buffer = buf, nowait = true })
end

--- Send `ifc/entityGraph` for the given buffer; render the returned ASCII.
request_graph = function(bufnr, extra)
  if not vim.api.nvim_buf_is_valid(bufnr) then
    return
  end
  local client = nil
  for _, c in ipairs(vim.lsp.get_clients({ bufnr = bufnr })) do
    if c.name == "ifc" then
      client = c
      break
    end
  end
  if client == nil then
    vim.notify("IfcGraph: ifc LSP client not running (does require('ifc').setup() run?)", vim.log.levels.WARN)
    return
  end

  local params = {
    textDocument = { uri = vim.uri_from_fname(vim.api.nvim_buf_get_name(bufnr)) },
    depth = 2,
    maxWidth = 60,
  }
  if extra.ref ~= nil then
    params.ref = extra.ref
  else
    local cursor = vim.api.nvim_win_get_cursor(src_win)
    params.position = { line = cursor[1] - 1, character = cursor[2] }
  end

  vim.lsp.buf_request(bufnr, "ifc/entityGraph", params, function(err, result)
    if err then
      vim.notify("IfcGraph: " .. tostring(err), vim.log.levels.ERROR)
      return
    end
    if not vim.api.nvim_buf_is_valid(bufnr) then
      return
    end
    if result == nil or result.ascii == nil then
      vim.notify("IfcGraph: no entity at the cursor", vim.log.levels.INFO)
      return
    end
    local lines = vim.split(result.ascii, "\n", { plain = true })
    open_float(lines)
  end)
end

--- Open the instance graph for the current entity (cursor position).
function M.open()
  local bufnr = vim.api.nvim_get_current_buf()
  if vim.bo[bufnr].filetype ~= "ifc" then
    vim.notify("IfcGraph: not an ifc file", vim.log.levels.WARN)
    return
  end
  src_buf = bufnr
  src_win = vim.api.nvim_get_current_win()
  request_graph(bufnr, {})
end

return M
