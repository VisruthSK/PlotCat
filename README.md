

# `PlotCat`

`PlotCat` is a Quarto extension for plot-recreation exercises. Authors
provide a target plot and optional starter code. Students write R or
Python in the browser, render their plot with WebR or Pyodide, and
compare it with the target.

`PlotCat` compares SVG structure and plot text for static plots. It
compares Plotly traces and layout separately. Plotly exercises use
side-by-side comparison; overlay and wipe apply to SVG plots. PlotCat
obfuscates the target source in the rendered HTML to discourage casual
inspection.

## Requirements

`PlotCat` exercises work in interactive HTML only. Other formats show a
short notice in place of each exercise, without any of its code, and the
render warns once. Use `live-html`, `live-revealjs`, or
`live-dashboard`.

Reveal and dashboard formats hide code by default, which also removes
`{r}` and `{python}` chunks before `PlotCat` can read them. Set this in
those documents:

``` yaml
execute:
  echo: true
``` Its browser runtimes need
network access on first use and package availability in WebR or Pyodide.
The included examples cover base R, `ggplot2`, `tinyplot`, `lattice`,
`matplotlib`, `plotnine`, `seaborn`, and `Plotly`.

## Installation

Add Quarto Live (v0.2.0 or later), then `PlotCat`:

``` bash
quarto add r-wasm/quarto-live
quarto add VisruthSK/PlotCat
```

Then enable the filter in a document or project config:

``` yaml
format:
  live-html:
    webr:
      packages:
        - svglite
        - ggplot2

    pyodide:
      packages:
        - matplotlib

filters:
  - plotcat 
```

R pages using `PlotCat` must declare `svglite`. Authors must declare
every non-base R or Python package used by target or starter code.
`PlotCat` does not infer or install runtime packages. Package
configuration belongs to Quarto Live.

For a single document, put `webr` and `pyodide` options in the document
front matter. In project configuration, nest them under `live-html` to
avoid metadata-merging problems.

`live-html` supplies the native WebR and Pyodide editors. Set
`#| eval: false` on every `PlotCat` chunk so Quarto leaves it for the
browser runtime.

## Example

Write the target plot as the first chunk inside a `.plotcat` Div and set
`#| eval: false`. `PlotCat` renders the target and the student’s
submission in the browser. Apply the option to every `PlotCat` chunk:
Quarto decides whether to execute chunks before `PlotCat`’s filter runs.

```` markdown
::: {.plotcat}

::: {.cell}

```{.r .cell-code}
tinyplot::tinyplot(
  dist ~ speed,
  data = cars,
  main = "Stopping distance by speed",
  xlab = "Speed",
  ylab = "Stopping distance"
)
```
:::

:::
````

Add a second chunk for starter code. Set `#| eval: false` on the starter
chunk.

```` markdown
::: {.plotcat}

::: {.cell}

```{.r .cell-code}
tinyplot::tinyplot(
  dist ~ speed,
  data = cars,
  main = "Stopping distance by speed",
  xlab = "Speed",
  ylab = "Stopping distance"
)
```
:::



::: {.cell}

```{.r .cell-code}
tinyplot::tinyplot(
  dist ~ speed,
  data = cars
)
```
:::

:::
````

The first chunk becomes the browser-rendered target, and its source is
obfuscated in the rendered HTML. The second chunk appears in the editor.

`PlotCat` accepts R and Python chunks. Both chunks in an exercise must
use the same language.

Use either `{r}` or `{webr}` for R, and either `{python}` or `{pyodide}`
for Python. `PlotCat` turns the student editor into Quarto Live’s native
`webr` or `pyodide` cell.

## Setup code

Put code that the target and the student both need in a `.setup` Div.
`PlotCat` runs it before each of them. Use it for shared data and for
seeding random numbers.

```` markdown
::: {.plotcat}
::: {.setup}

::: {.cell}

```{.r .cell-code}
set.seed(1)
values <- rnorm(100)
```
:::

:::


::: {.cell}

```{.r .cell-code}
hist(values)
```
:::

:::
````

Students don’t see setup code in the editor. Like the target, it is
obfuscated in the HTML and is readable by anyone who decodes it.

## Feedback

Feedback is off by default. Turn it on for one exercise or for the whole
document to list what differs after each run.

``` markdown
::: {.plotcat plotcat-feedback="true"}
```

``` yaml
plotcat:
  feedback: true
```

Feedback for static plots can quote text from the target, such as a
missing title.

## Weights

`PlotCat` scores student plots against a target using a weighted
comparison. You can override individual weights per exercise as
attributes on the `.plotcat` Div.

Unset attributes keep their defaults.

### Global defaults

Set project-wide or document-wide weights under `plotcat.weights` in
YAML frontmatter. Per-exercise attributes on the `.plotcat` Div override
these.

``` yaml
plotcat:
  weights:
    svg:
      geometry: 0.5
      text: 0.3
    plotly:
      trace: 0.2
      data: 0.5
      style: 0.1
      layout: 0.2
```

### SVG weights

| Attribute | Default | Controls |
|----|----|----|
| `svg-geometry` | 0.6 | Position and size of drawn marks |
| `svg-text` | 0.2 | Text content, with numbers and words scored separately |
| `svg-style` | 0.2 | Fill, stroke, opacity, line width and dashes |

Raise `svg-text` when axis labels matter more in a scatter exercise.
Raise `svg-geometry` when missing bars should reduce a bar-chart score.

### Plotly weights

| Attribute | Default | Controls |
|----|----|----|
| `plotly-trace` | 0.3 | Trace type and count |
| `plotly-data` | 0.4 | All non-style trace data, including coordinates, names, hover text, and `customdata` |
| `plotly-style` | 0.2 | Trace styling, including marker, line, fill, and opacity settings |
| `plotly-layout` | 0.1 | Layout, animation frames, and Plotly configuration |

PlotCat grades every serialized target property in one of these
categories. Extra properties inside a student object are allowed, but
missing or extra array entries reduce the score.

### Example

``` markdown
::: {.plotcat id="scatter"
    svg-geometry="0.4"
    svg-text="0.4"}
```

The final score sums each category multiplied by its top-level weight:
`geometry * svg-geometry + text * svg-text + style * svg-style`.

### Dimensions

Override the default plot dimensions per exercise using `plotcat-width`
and `plotcat-height` attributes on the `.plotcat` Div. The default is
7×5 in for both R and Python.

Set document-wide defaults under `plotcat.dimensions` in YAML
frontmatter:

``` yaml
plotcat:
  dimensions:
    width: 8
    height: 6
```

``` markdown
::: {.plotcat id="tall-plot" plotcat-width="4" plotcat-height="6"}
```

### Heading

Override the heading text with `plotcat-heading` on the `.plotcat` Div
or `plotcat.heading` in YAML frontmatter. Defaults to “Recreate this
plot”.

``` markdown
::: {.plotcat id="labeled" plotcat-heading="Reproduce the graphic"}
```

``` yaml
plotcat:
  heading: "Reproduce the graphic"
```

## Limitations

- Font and text styling: SVG comparison checks text content, but ignores
  font families, font sizes, font weights, and text positioning.
- Geometry matching: Positions are rounded to 0.1% of the plot panel and
  marks are matched without order. Seed random jitter in a `.setup`
  chunk.
- Raster images: `PlotCat` removes embedded images, so it can’t show or
  score plots such as `imshow`.
- No code inspection: `PlotCat` evaluates rendered plot output (SVG or
  Plotly JSON), not R or Python code structure. It cannot check for
  specific function calls or idioms.
- Plotly support: Plotly exercises use side-by-side comparison and
  evaluate a subset of trace data, mark attributes, and titles.
- Runtime sandbox: WebR and Pyodide run in the browser WebAssembly
  sandbox, so code cannot access files on the local filesystem (e.g.,
  `read.csv("C:/data.csv")`). Remote data files can be fetched directly
  with functions such as `read.csv("https://...")` in R or
  `pd.read_csv("https://...")` in Python. Required packages must be
  available in WebAssembly.

## Development

Quarto Live is a pinned dev dependency, so `pnpm install` fetches it.
Builds and transform tests copy it, and PlotCat, into their output
directories. Edit PlotCat under `_extensions/plotcat`, then run
`pnpm check`.

## License

GPL-3.0-or-later. See
[LICENSE](https://github.com/VisruthSK/PlotCat/blob/main/LICENSE) and
[CHANGELOG](https://github.com/VisruthSK/PlotCat/blob/main/CHANGELOG.md).

## Design Inspiration

`PlotCat` was inspired by [ggplot2
Battles](https://github.com/MikeLydeamore/ggplot2-battles), brought to
my attention by [Emily Robinson](https://www.emilyarobinson.com/).
