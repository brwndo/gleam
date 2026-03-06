# Glow Effect — Figma Plugin Implementation Spec

## Overview

Add a glow effect feature to the existing Figma plugin. The effect composites a processed glow layer above the original selected layer, leaving the original untouched. All processing happens in an OffscreenCanvas before being imported back into Figma.

---

## User-Facing Settings

| Setting | Type | Range | Description |
|---|---|---|---|
| `threshold` | float | 0.0–1.0 | Luminance cutoff — pixels below this do not contribute to the glow |
| `dynamicRange` | float | 0.5–3.0 | Exponent for the brightness rolloff curve above threshold |
| `transition` | enum | `'soft'` \| `'hard'` | Curve type: smoothstep vs linear/power |
| `spread` | float | 1–100 (px) | Gaussian blur radius applied to the thresholded image |
| `intensity` | float | 0.0–1.0 | Master opacity of the final glow layer in Figma |
| `multiPass` | boolean | — | If true, render 3 blur passes at varying radius/opacity for organic bloom |

---

## Plugin Flow

### 1. Capture selection
- Read `figma.currentPage.selection[0]`
- Validate: node must exist, be visible, and have non-zero dimensions
- Store `node.x`, `node.y`, `node.width`, `node.height`, `node.parent`

### 2. Export layer as pixel data
```ts
const bytes = await node.exportAsync({
  format: 'PNG',
  constraint: { type: 'SCALE', value: 2 }
})
```
- Decode PNG bytes into `ImageData` using an `OffscreenCanvas`
- Work at 2x scale for quality; scale layer dimensions accordingly

### 3. Process pixels — threshold pass
For each pixel in `ImageData`:
```js
const r = pixel[0] / 255
const g = pixel[1] / 255
const b = pixel[2] / 255

// Perceptual luminance — ITU-R BT.709
const L = 0.2126 * r + 0.7152 * g + 0.0722 * b

// Isolate above-threshold brightness, normalized to 0–1
const contribution = L < threshold ? 0 : (L - threshold) / (1 - threshold)
```

### 4. Apply dynamic range rolloff
Apply based on `transition` setting:

**Hard (linear or power curve):**
```js
const rolled = Math.pow(contribution, dynamicRange)
```

**Soft (smoothstep):**
```js
const rolled = contribution * contribution * (3 - 2 * contribution)
// Then optionally apply dynamicRange as a secondary exponent
```

Scale pixel output by rolled value:
```js
pixel[0] = r * rolled * 255
pixel[1] = g * rolled * 255
pixel[2] = b * rolled * 255
pixel[3] = originalAlpha * rolled
```

Write result to a secondary `OffscreenCanvas` (`glowCanvas`).

### 5. Apply Gaussian blur
**Single pass:**
```js
ctx.filter = `blur(${spread}px)`
ctx.drawImage(glowCanvas, 0, 0)
```

**Multi-pass (if `multiPass === true`):**
```js
[
  { radius: spread * 0.5, opacity: 0.5 },
  { radius: spread,       opacity: 0.4 },
  { radius: spread * 2,   opacity: 0.2 },
].forEach(({ radius, opacity }) => {
  ctx.filter = `blur(${radius}px)`
  ctx.globalAlpha = opacity
  ctx.drawImage(glowCanvas, 0, 0)
})
```

### 6. Encode and import into Figma
```ts
const processedBytes = encodeToPNG(outputCanvas)
const image = figma.createImage(processedBytes)
```

### 7. Create the glow layer node
```ts
const glowRect = figma.createRectangle()
glowRect.x = node.x
glowRect.y = node.y
glowRect.resize(node.width, node.height)
glowRect.fills = [{ type: 'IMAGE', imageHash: image.hash, scaleMode: 'FILL' }]
glowRect.blendMode = 'SCREEN'  // or LINEAR_DODGE
glowRect.opacity = intensity
glowRect.name = `${node.name} — Glow`
```

### 8. Composite and group
- Insert glow layer **above** the original node in `parent.children`
- Group both nodes: `figma.group([node, glowRect], node.parent)`
- Name the group `[original name] — Glow Group`
- Do not modify the original node in any way

---

## Core Processing Function

Expose a single composable function consumed by the plugin's message handler:

```ts
interface GlowSettings {
  threshold: number      // 0.0–1.0
  dynamicRange: number   // 0.5–3.0
  transition: 'soft' | 'hard'
  spread: number         // px
  intensity: number      // 0.0–1.0
  multiPass: boolean
}

async function processGlowLayer(
  imageData: ImageData,
  settings: GlowSettings
): Promise<Uint8Array>
```

Returns PNG bytes ready to pass to `figma.createImage()`.

---

## File / Module Placement

- Pixel processing logic → `src/glow/processGlowLayer.ts`
- Figma node operations → `src/glow/applyGlowToNode.ts`
- UI settings panel → `src/ui/GlowControls` (existing UI pattern)
- Wire into existing plugin message handler in `src/plugin.ts`

---

## Notes for the Agent

- Do not modify the original selected node at any point
- All canvas work runs in the plugin UI context (has DOM access); Figma node operations run in the plugin sandbox — keep them separated across the message bridge
- Export at 2x, set the rectangle dimensions to 1x — Figma treats image fills as resolution-independent
- `ctx.filter` blur is sufficient for single-pass; only use manual kernel if the environment does not support `OffscreenCanvas.filter`
- Test with: a dark layer with bright elements, a fully bright layer, and a layer at threshold boundary
