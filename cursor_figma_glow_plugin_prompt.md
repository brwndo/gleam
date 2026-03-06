# Cursor Prompt: Figma Glow Plugin

Build a Figma plugin that recreates a simplified version of the glow extraction workflow from Oniric, limited to these controls:

- Transition: dropdown with `Soft` and `Hard`
- Threshold: slider, default `0.40`
- Dynamic Range: slider, default `70`
- Glow Strength: slider, configurable (controls intensity of the composite blend)

The plugin should visually match this UI direction:
- compact dark panel
- section title like `INPUT IMAGE`
- dropdown row for `TRANSITION`
- slider rows for `THRESHOLD`, `DYNAMIC RANGE`, and `GLOW STRENGTH`
- subtle borders, low-contrast dark theme, compact spacing
- numeric value displayed on the right for sliders
- overall style similar to a professional image-effects panel in a dark app UI
- no visual reference provided; the spec text above is the only UI design reference

Important product constraints:
- This is a Figma Plugin, not a widget
- Only support one selected node in v1
- Only support glow extraction from the selected node
- Do not attempt a persistent/live layer effect like Photoshop
- The plugin should rasterize the selection, process it in the plugin UI iframe, and place the processed result back into the document as a new layer aligned over the original
- v1 should prioritize reliability and responsiveness over perfect physical accuracy

Architecture requirements:
1. `code.ts` (plugin main thread):
   - call `figma.showUI(...)`
   - read the current selection
   - validate there is exactly one exportable node selected
   - export the selected node using `exportAsync({ format: 'PNG' })`
   - send the PNG bytes and the node dimensions/position to the UI via `figma.ui.postMessage`
   - receive processed PNG bytes back from the UI
   - create a new rectangle at the same x/y and same width/height
   - name the new layer `{originalLayerName} - Glow`
   - create a Figma image from the returned bytes
   - apply the image as an `IMAGE` fill on the rectangle
   - insert the new rectangle above the original node
   - keep the original untouched
   - show helpful notifications for invalid selection or failures

2. `ui.html` or `ui.tsx` (plugin iframe):
   - render the dark control panel
   - decode the incoming PNG bytes into an image/canvas
   - create a preview canvas
   - process image pixels in the iframe, not in the plugin main thread
   - on control changes, rerender the preview
   - on Apply, render the full-resolution output and send PNG bytes back to `code.ts`
   - on Cancel, close the plugin cleanly

Technical implementation requirements:
- Use Canvas2D first, not WebGL, unless needed later
- Use a lower-resolution preview for responsiveness
- Render full-resolution output only when the user clicks Apply
- Avoid unnecessary dependencies
- Keep code modular and readable
- TypeScript preferred for main plugin code
- If using a frontend framework in UI, keep it lightweight; plain HTML/CSS/JS is acceptable
- Do not rely on external servers or network access
- Plugin should work entirely locally after install

Glow algorithm requirements:
Implement this processing pipeline:

`source image -> dynamic range boost -> threshold mask -> transition shaping -> blur -> composite`

Definitions:
- `Threshold` controls which luminance values contribute to glow
- `Dynamic Range` boosts luminance before thresholding so weaker highlights can participate
- `Transition` controls how soft or hard the threshold edge is

Implement luminance as:
- `luma = 0.2126*r + 0.7152*g + 0.0722*b`
- work in normalized 0..1 space internally

Map UI controls like this:
- `Threshold`: 0.00 to 1.00, default 0.40
- `Dynamic Range`: 0 to 100 in UI, but map internally to a smaller multiplier range such as `1.0 .. 5.0`
  - recommended mapping: `dynamicRange = 1 + (dynamicRangeUI / 100) * 4`
- `Transition`:
  - `Soft` = wider smooth threshold rolloff
  - `Hard` = narrower smooth threshold rolloff
- `Glow Strength`: 0.00 to 1.00 (or 0–100 in UI), default 1.0; passed to composite as `glowStrength`

Mask generation:
- use `smoothstep(threshold - knee, threshold + knee, boostedLuma)`
- use `boostedLuma = clamp(luma * dynamicRange, 0, 1)`

Recommended knee values:
- `Soft`: `knee = 0.08`
- `Hard`: `knee = 0.015`

Use this logic:

```ts
function luminance(r: number, g: number, b: number) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function thresholdMask(
  luma: number,
  threshold: number,
  dynamicRange: number,
  transition: "soft" | "hard"
) {
  const boosted = Math.max(0, Math.min(1, luma * dynamicRange));
  const knee = transition === "soft" ? 0.08 : 0.015;
  return smoothstep(threshold - knee, threshold + knee, boosted);
}
```

Glow extraction:
- multiply source RGB and alpha by the mask
- this produces the glow source image

Then blur the extracted glow:
- implement a separable Gaussian blur if practical
- for v1, a reasonable fixed blur radius is acceptable
- keep the blur implementation fast and simple
- preview can use a smaller radius or downscaled canvas for speed if needed

Composite:
- add the blurred glow back over the original image
- clamp channels to 255
- alpha can be `max(originalAlpha, glowAlpha)`

Suggested composite logic:

```ts
function compositeAdd(src: ImageData, glow: ImageData, glowStrength = 1): ImageData {
  const out = new ImageData(src.width, src.height);
  const s = src.data;
  const g = glow.data;
  const d = out.data;

  for (let i = 0; i < s.length; i += 4) {
    d[i] = Math.min(255, s[i] + g[i] * glowStrength);
    d[i + 1] = Math.min(255, s[i + 1] + g[i + 1] * glowStrength);
    d[i + 2] = Math.min(255, s[i + 2] + g[i + 2] * glowStrength);
    d[i + 3] = Math.max(s[i + 3], g[i + 3]);
  }

  return out;
}
```

Important Figma plugin constraints and implementation details:
- Figma plugins cannot create a true live destructive/non-destructive image effect attached to arbitrary layers in the same way Photoshop plugins do
- The correct v1 approach is export -> process in iframe -> reinsert as image layer
- Browser APIs like canvas and image decoding are available in the UI iframe, not the plugin main thread
- Scene/document mutation happens in the plugin main thread
- Keep those responsibilities separate
- Exported content should be PNG
- Use `figma.createImage(...)` with returned bytes when reinserting
- Apply the returned image as a fill on a rectangle matching the original bounds
- The plugin should handle selection errors gracefully
- The plugin should not modify the source node directly

Performance requirements:
- use a downscaled preview canvas to keep UI interactive
- only process full resolution on Apply
- avoid repeated full-resolution blur on every slider movement
- debounce slider updates if needed
- structure the code so the image processing logic is reusable between preview and final render
- keep memory usage reasonable for larger layers

Expected file structure:
- `manifest.json`
- `code.ts`
- `ui.html`
- optional `ui.css`
- optional `ui.ts`

Manifest expectations:
- Figma plugin manifest, not widget manifest
- editor type should target Figma
- no external network access required
- use UI iframe entrypoint

Please generate:
1. complete `manifest.json`
2. complete `code.ts`
3. complete `ui.html`
4. any inline CSS/JS or separate files needed
5. a small README section explaining:
   - how to run locally in Figma
   - how the architecture works
   - current limitations
   - where to tweak threshold, dynamic range mapping, transition softness, and glow strength

Code quality requirements:
- no pseudocode
- produce working, coherent starter code
- prefer simple, robust implementation over overengineering
- include comments only where they add clarity
- make the UI look polished per the spec (no screenshot reference)
- ensure all message passing between main thread and UI is wired correctly
- ensure PNG byte conversion works correctly in both directions
- make the output layer align precisely with the selected node bounds

Important implementation notes:
- Treat export/process/reinsert as a hard architectural constraint for v1
- Do not attempt to fake a true live effect system
- Keep document access in `code.ts` and image processing in the UI iframe
- Build preview rendering at reduced resolution first
- Only run full-resolution processing on Apply
- Keep the first pass narrow and reliable: one selected node, local processing, polished UI

Reference documentation and source material used for this build:
- Figma plugin UI / `figma.showUI()`:
  https://developers.figma.com/docs/plugins/api/properties/figma-showui/

- Figma guide for creating a plugin UI:
  https://developers.figma.com/docs/plugins/creating-ui/

- Figma explanation of how plugins run and why browser APIs belong in the iframe:
  https://developers.figma.com/docs/plugins/how-plugins-run/

- Figma `figma.ui` messaging docs:
  https://developers.figma.com/docs/plugins/api/figma-ui/

- Figma `exportAsync()` docs:
  https://developers.figma.com/docs/plugins/api/properties/nodes-exportasync/

- Figma export settings reference:
  https://developers.figma.com/docs/plugins/api/ExportSettings/

- Figma plugin manifest docs:
  https://developers.figma.com/docs/plugins/manifest/

- Figma plugin quickstart guide:
  https://developers.figma.com/docs/plugins/plugin-quickstart-guide/

- Figma plugin samples:
  https://developers.figma.com/docs/plugins/samples/

- Oniric documentation, especially Input Image / Threshold / Dynamic Range / Transition:
  https://compositenation.com/plugins/oniric/documentation

After generating the files, briefly explain any assumptions you made and point out the likely next improvements for v2.
