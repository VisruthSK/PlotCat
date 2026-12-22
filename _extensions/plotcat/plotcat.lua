local seen_ids = {}
local engines_in_use = {}
local validation_errors = {}
local validation_error_set = {}
local exercise_counter = 0
local warned_unsupported = false

local function fail(message)
  local full_message = "PlotCat: " .. message
  if validation_error_set[full_message] then
    return
  end
  validation_error_set[full_message] = true
  table.insert(validation_errors, full_message)
end

local ENGINE_MAP = {
  webr = "r",
  r = "r",
  pyodide = "python",
  python = "python"
}

local function extension_version()
  local file = assert(io.open(quarto.utils.resolve_path("_extension.yml"), "r"))
  local manifest = file:read("a")
  file:close()
  return manifest:match("\nversion:%s*([^%s]+)")
end

local function engine_of(block)
  local raw = block.classes[1]
  local engine = raw and ENGINE_MAP[(raw:gsub("^{(.*)}$", "%1"))]
  if engine then
    return engine
  end
  fail("unsupported engine '" .. (raw or "") .. "'; use webr, pyodide, r, or python")
  return nil
end

local ATTR_SPEC = {
  ["svg-geometry"] = {"svg", "geometry"},
  ["svg-text"] = {"svg", "text"},
  ["svg-style"] = {"svg", "style"},
  ["plotly-trace"] = {"plotly", "trace"},
  ["plotly-data"] = {"plotly", "data"},
  ["plotly-style"] = {"plotly", "style"},
  ["plotly-layout"] = {"plotly", "layout"},
  ["plotcat-width"] = "width",
  ["plotcat-height"] = "height",
  ["plotcat-heading"] = "heading",
  ["plotcat-feedback"] = "feedback"
}

local DEFAULT_WEIGHTS = {
  svg = {geometry = 0.6, text = 0.2, style = 0.2},
  plotly = {trace = 0.3, data = 0.4, style = 0.2, layout = 0.1}
}

local function extract_engine(block)
  for _, class in ipairs(block.classes) do
    if class ~= "cell-code" and class ~= "sourceCode" then
      return class
    end
  end
  return nil
end

local function copy_weights()
  local copy = {}
  for category, fields in pairs(DEFAULT_WEIGHTS) do
    copy[category] = {}
    for field, value in pairs(fields) do
      copy[category][field] = value
    end
  end
  return copy
end

local function parse_number(value, label, positive)
  local raw = (type(value) == "number" or type(value) == "string") and tostring(value) or pandoc.utils.stringify(value)
  local num = tonumber(raw)
  if num and num >= 0 and num < math.huge and (not positive or num > 0) then
    return num
  end
  local requirement = positive and "a positive finite number" or "a finite non-negative number"
  fail(label .. " must be " .. requirement .. ", got '" .. raw .. "'")
end

local function parse_boolean(value, label)
  local raw = type(value) == "boolean" and tostring(value) or pandoc.utils.stringify(value)
  if raw == "true" or raw == "false" then return raw == "true" end
  fail(label .. " must be true or false, got '" .. raw .. "'")
  return false
end

local function reject_unknown_keys(tbl, known, path)
  for key, _ in pairs(tbl) do
    if known[key] == nil then
      local names = {}
      for name, _ in pairs(known) do table.insert(names, name) end
      table.sort(names)
      fail("unknown option '" .. path .. "." .. tostring(key) .. "'; expected one of: " .. table.concat(names, ", "))
    end
  end
end

local function validate_metadata(meta)
  reject_unknown_keys(meta, {weights = true, dimensions = true, heading = true, feedback = true}, "plotcat")
  if meta.dimensions then
    reject_unknown_keys(meta.dimensions, {width = true, height = true}, "plotcat.dimensions")
  end
  if meta.weights then
    reject_unknown_keys(meta.weights, DEFAULT_WEIGHTS, "plotcat.weights")
    for category, fields in pairs(meta.weights) do
      if DEFAULT_WEIGHTS[category] then
        reject_unknown_keys(fields, DEFAULT_WEIGHTS[category], "plotcat.weights." .. category)
      end
    end
  end
end

local function parse_attributes(attrs, yaml_meta)
  validate_metadata(yaml_meta)
  local weights = copy_weights()

  local yaml_overrides = yaml_meta.weights
  if yaml_overrides then
    for cat, fields in pairs(yaml_overrides) do
      if weights[cat] then
        for field, val in pairs(fields) do
          if weights[cat][field] ~= nil then
            local num = parse_number(val, "weight 'plotcat.weights." .. cat .. "." .. field .. "'", false)
            if num then weights[cat][field] = num end
          end
        end
      end
    end
  end

  local yaml_dims = yaml_meta.dimensions or {}
  local dims = {}
  for _, name in ipairs({"width", "height"}) do
    if yaml_dims[name] ~= nil then
      dims[name] = parse_number(yaml_dims[name], "dimension 'plotcat.dimensions." .. name .. "'", true)
    end
  end

  local heading = yaml_meta.heading and pandoc.utils.stringify(yaml_meta.heading) or nil
  local feedback = false
  if yaml_meta.feedback ~= nil then feedback = parse_boolean(yaml_meta.feedback, "'plotcat.feedback'") end

  for key, value in pairs(attrs) do
    local spec = ATTR_SPEC[key]
    if type(spec) == "table" then
      local num = parse_number(value, "weight '" .. key .. "'", false)
      if num then weights[spec[1]][spec[2]] = num end
    elseif spec == "width" or spec == "height" then
      dims[spec] = parse_number(value, "dimension '" .. key .. "'", true)
    elseif spec == "heading" then
      heading = value
    elseif spec == "feedback" then
      feedback = parse_boolean(value, "'" .. key .. "'")
    end
  end

  local svg_sum = weights.svg.geometry + weights.svg.text + weights.svg.style
  if math.abs(svg_sum - 1.0) > 1e-3 then
    fail("SVG weights must sum to 1.0, got " .. string.format("%.4g", svg_sum))
  end
  local plotly_sum = weights.plotly.trace + weights.plotly.data + weights.plotly.style + weights.plotly.layout
  if math.abs(plotly_sum - 1.0) > 1e-3 then
    fail("Plotly weights must sum to 1.0, got " .. string.format("%.4g", plotly_sum))
  end

  return weights, dims, heading, feedback
end

local function escape_html(value)
  return (value:gsub("&", "&amp;"):gsub("<", "&lt;"):gsub(">", "&gt;"):gsub('"', "&quot;"))
end

local function widget(id, engine, target, starter, setup, extra_classes, weights_json, dimensions, heading, feedback)
  local dom_id = "plotcat-" .. id:gsub("[^%w_-]", "-")
  local manifest = quarto.json.encode({
    id = id,
    engine = engine,
    plotly = target:lower():find("plotly", 1, true) ~= nil,
    width = dimensions and dimensions.width or nil,
    height = dimensions and dimensions.height or nil,
    feedback = feedback or nil
  })
  local encoded_target = quarto.base64.encode(target)
  local encoded_weights = quarto.base64.encode(weights_json)
  local setup_attribute = setup and ('" data-plotcat-setup-code="' .. escape_html(quarto.base64.encode(setup))) or ""

  local live_engine = engine == "r" and "webr" or "pyodide"
  local heading_text = escape_html(heading or "Recreate this plot")

  local html_parts = {
    '<section class="plotcat plotcat--side-by-side', escape_html(extra_classes or ""), '" id="', escape_html(dom_id),
    '" data-plotcat-manifest="', escape_html(manifest),
    '" data-plotcat-target-code="', escape_html(encoded_target), setup_attribute,
    '" data-plotcat-weights="', escape_html(encoded_weights), '">\n',
    '  <header class="plotcat__header"><span>', heading_text, '</span><output class="plotcat__score" aria-live="polite"></output></header>\n',
    '  <div class="plotcat__body">\n',
    '    <figure class="plotcat__plot plotcat__target" data-plotcat-target><div class="plotcat__target-loading"><span class="plotcat__spinner"></span>Loading plot…</div></figure>\n',
    '    <figure class="plotcat__plot plotcat__student" data-plotcat-student aria-label="Your plot"></figure>\n',
    '    <button class="plotcat__wipe-handle" type="button" data-plotcat-wipe-handle role="slider" aria-label="Wipe comparison boundary" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"></button>\n',
    '  </div>\n',
    '  <div class="plotcat-editor-container"><div class="plotcat__editor" id="', escape_html(dom_id), '-editor">\n'
  }

  local mode_labels = {
    {"side-by-side", "Side by side", true},
    {"overlay", "Overlay", false},
    {"wipe", "Wipe", false}
  }
  local mode_inputs = {}
  for _, mode in ipairs(mode_labels) do
    table.insert(mode_inputs, '        <label><input type="radio" name="' .. escape_html(dom_id) .. '-mode" value="' ..
      mode[1] .. '"' .. (mode[3] and " checked" or "") .. "> " .. mode[2] .. "</label>\n")
  end

  local html_after_parts = {
    '  </div></div>\n',
    '  <div class="plotcat__actions">\n',
    '    <button class="plotcat__button" type="button" data-plotcat-run>Run</button>\n',
    '    <div class="plotcat__compare plotcat__controls"><span class="plotcat__compare-label">Compare</span>\n',
    '      <div class="plotcat__compare-options">\n',
    table.concat(mode_inputs),
    '      </div>\n',
    '    </div>\n',
    '  </div>\n',
    '  <div class="plotcat__status" role="status" aria-live="polite"></div>\n',
    '  <ul class="plotcat__feedback" aria-live="polite"></ul>\n',
    '</section>'
  }

  local cell_options = "#| completion: true\n#| output: false\n"
  return {
    pandoc.RawBlock("html", table.concat(html_parts)),
    pandoc.CodeBlock(cell_options .. starter, pandoc.Attr("", {live_engine})),
    pandoc.RawBlock("html", table.concat(html_after_parts))
  }
end

local function read_chunk(element)
  if element.t == "CodeBlock" then
    local block = element:clone()
    while block.text:match("^#|") do block.text = block.text:gsub("^[^\n]*\n?", "") end
    return { block = block, produced_output = false }
  end
  if element.t ~= "Div" or not element.classes:includes("cell") then return nil end
  local pieces, engine, produced_output = {}, nil, false
  for _, block in ipairs(element.content) do
    if block.t == "Div" and (block.classes:includes("cell-output") or block.classes:includes("cell-output-display")) then
      produced_output = true
    elseif block.t == "CodeBlock" and block.classes:includes("cell-code") then
      table.insert(pieces, block.text)
      engine = engine or extract_engine(block)
    end
  end
  if #pieces == 0 then return nil end
  return {
    block = pandoc.CodeBlock(table.concat(pieces, "\n"), pandoc.Attr("", engine and {engine} or {})),
    produced_output = produced_output
  }
end

local function read_exercise(div, id)
  local chunks, setups = {}, {}
  for _, element in ipairs(div.content) do
    if element.t == "Div" and element.classes:includes("setup") then
      for _, inner in ipairs(element.content) do
        table.insert(setups, read_chunk(inner))
      end
    elseif element.t == "Div" and not element.classes:includes("cell") then
      fail("'" .. id .. "' contains an unsupported Div '." .. table.concat(element.classes, " .") .. "'; only .setup is allowed")
    else
      table.insert(chunks, read_chunk(element))
    end
  end
  return chunks, setups
end

local function static_notice(heading)
  if not warned_unsupported then
    quarto.log.warning("PlotCat is not supported in non-HTML output; exercises are replaced with a notice.")
    warned_unsupported = true
  end
  local meta = quarto.metadata.get("plotcat") or {}
  local title = heading or (meta.heading and pandoc.utils.stringify(meta.heading)) or "Recreate this plot"
  return pandoc.Div({
    pandoc.Para({pandoc.Strong({pandoc.Str(title)})}),
    pandoc.Para({pandoc.Str("This exercise is interactive. Open the HTML version of this document to complete it.")})
  })
end

function Div(div)
  if not div.classes:includes("plotcat") then return nil end
  for key, _ in pairs(div.attributes) do
    if key ~= "id" and not ATTR_SPEC[key] then
      fail("attribute '" .. key .. "' is not supported; only id, weight, dimension, heading, and feedback attributes are allowed")
      return nil
    end
  end
  exercise_counter = exercise_counter + 1
  local id = div.identifier ~= "" and div.identifier or ("exercise-" .. exercise_counter)
  if seen_ids[id] then fail("duplicate id '" .. id .. "'"); return nil end
  seen_ids[id] = true

  local chunks, setups = read_exercise(div, id)

  if #chunks == 0 then fail("'" .. id .. "' needs one target chunk; live-revealjs and live-dashboard hide {r} and {python} code, so set execute: echo: true"); return nil end
  if #chunks > 2 then fail("'" .. id .. "' has more than two executable chunks"); return nil end
  local engine = engine_of(chunks[1].block)
  if not engine then return nil end
  if #chunks == 2 and engine_of(chunks[2].block) ~= engine then fail("'" .. id .. "' mixes engines"); return nil end
  if #chunks == 2 and chunks[2].produced_output then fail("'" .. id .. "' starter chunk executed; add #| eval: false to the starter chunk"); return nil end
  local starter = #chunks == 2 and chunks[2].block.text or ""
  if #setups > 1 then fail("'" .. id .. "' has more than one setup chunk"); return nil end
  local setup = setups[1]
  if setup and engine_of(setup.block) ~= engine then fail("'" .. id .. "' mixes engines"); return nil end
  if setup and setup.produced_output then fail("'" .. id .. "' setup chunk executed; add #| eval: false to the setup chunk"); return nil end

  if not quarto.doc.is_format("html") then return static_notice(div.attributes["plotcat-heading"]) end
  if not quarto.metadata.get("ojs-engine") then
    fail("PlotCat requires format: live-html, live-revealjs, or live-dashboard (install Quarto Live)")
    return nil
  end

  quarto.doc.add_html_dependency({
    name = "plotcat",
    version = extension_version(),
    scripts = {{path = "bridge.js"}, {path = "plotcat.js", attribs = {type = "module"}}},
    stylesheets = {"plotcat.css"},
    resources = {"svg.js", "plotly-compare.js", "plotly.js", "runtimes.js", "runtime-r.js", "runtime-python.js"},
    head = '<link rel="preconnect" href="https://cdn.plot.ly" crossorigin><link rel="dns-prefetch" href="https://webr.r-wasm.org"><link rel="dns-prefetch" href="https://cdn.jsdelivr.net">'
  })

  local extra_classes = {}
  for _, class in ipairs(div.classes) do
    if class ~= "plotcat" then
      table.insert(extra_classes, class)
    end
  end
  local extra_class_str = #extra_classes > 0 and (" " .. table.concat(extra_classes, " ")) or ""
  local plotcat_meta = quarto.metadata.get("plotcat") or {}
  local weights_tbl, dims, heading, feedback = parse_attributes(div.attributes, plotcat_meta)
  local weights = quarto.json.encode(weights_tbl)
  engines_in_use[engine] = true
  return widget(id, engine, chunks[1].block.text, starter, setup and setup.block.text, extra_class_str, weights, dims, heading, feedback)
end

local RUNTIME_BRIDGES = {
  { engine = "r", promise = "webROjs.webRPromise" },
  { engine = "python", promise = "pyodideOjs.pyodidePromise" }
}

local function bridge_cell(bridge)
  return {
    methodName = "interpret",
    cellName = "plotcat-bridge-" .. bridge.engine,
    inline = false,
    source = string.format('plotCatBridge_%s = window.plotCat.provide("%s", %s)', bridge.engine, bridge.engine, bridge.promise)
  }
end

local function ojs_module_block(cells)
  return pandoc.RawBlock("html", "<script type=\"ojs-module-contents\">\n" .. quarto.base64.encode(quarto.json.encode({ contents = cells })) .. "\n</script>")
end

function Pandoc(doc)
  if #validation_errors > 0 then assert(false, table.concat(validation_errors, "\n")) end
  local cells = {}
  for _, bridge in ipairs(RUNTIME_BRIDGES) do
    if engines_in_use[bridge.engine] then
      local cell = bridge_cell(bridge)
      table.insert(cells, cell)
      table.insert(doc.blocks, pandoc.Div({}, pandoc.Attr(cell.cellName, {"d-none"})))
    end
  end
  if #cells > 0 then table.insert(doc.blocks, ojs_module_block(cells)) end
  return doc
end

return {
  Div = Div,
  Pandoc = Pandoc
}
