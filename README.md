# Gleam

A Figma plugin that extracts a glow effect from a selected layer and places the processed result back as a new layer aligned over the original.

## Gleam Plugin

### How to run locally in Figma

1. Build the plugin: `npm run build` (or `npm run watch` for auto-rebuild on save)
2. In Figma: **Plugins → Development → Import plugin from manifest...**
3. Select this folder (the one containing `manifest.json`)
4. Select exactly one layer, then run **Plugins → Development → Gleam**

### Architecture

The plugin uses a strict export → process → reinsert flow:

- **Plugin main thread (code.ts):** Exports selection at 2x scale, sends PNG to UI. On apply, creates a glow-only layer with SCREEN blend mode and intensity opacity, inserts it above the original, then groups both into `[name] - Glow Group`.
- **UI iframe (ui.html):** Decodes PNG, runs threshold pass (contribution = (L - threshold) / (1 - threshold)), applies dynamic range rolloff (Hard: pow; Soft: smoothstep + pow), blurs via `ctx.filter`, returns glow-only PNG. Preview composites source + glow with SCREEN blend for WYSIWYG.

### Current limitations

- Single selection only
- No live/non-destructive effect; output is a rasterized glow layer
- Export at 2x; rectangle dimensions stay 1x (Figma treats image fills as resolution-independent)

### Where to tweak

- **Threshold:** `ui.html` — `#threshold` (0.0–1.0), `extractGlowSource()` contribution formula
- **Dynamic range:** `ui.html` — `#dynamicRange` (0.5–3.0), rolloff exponent in `extractGlowSource()`
- **Transition:** `ui.html` — Hard uses `Math.pow(contribution, dynamicRange)`; Soft uses smoothstep then pow
- **Spread:** `ui.html` — `#spread` (1–100 px), blur radius in `blurWithFilter()`
- **Intensity:** `ui.html` — `#intensity` (0.0–1.0), passed to plugin for `glowRect.opacity`
- **Multi-pass:** `ui.html` — `#multiPass`, three blur passes at varying radius/opacity in `blurWithFilter()`

---

Below are the steps to get your plugin running. You can also find instructions at:

  https://www.figma.com/plugin-docs/plugin-quickstart-guide/

This plugin template uses Typescript and NPM, two standard tools in creating JavaScript applications.

First, download Node.js which comes with NPM. This will allow you to install TypeScript and other
libraries. You can find the download link here:

  https://nodejs.org/en/download/

Next, install TypeScript using the command:

  npm install -g typescript

Finally, in the directory of your plugin, get the latest type definitions for the plugin API by running:

  npm install --save-dev @figma/plugin-typings

If you are familiar with JavaScript, TypeScript will look very familiar. In fact, valid JavaScript code
is already valid Typescript code.

TypeScript adds type annotations to variables. This allows code editors such as Visual Studio Code
to provide information about the Figma API while you are writing code, as well as help catch bugs
you previously didn't notice.

For more information, visit https://www.typescriptlang.org/

Using TypeScript requires a compiler to convert TypeScript (code.ts) into JavaScript (code.js)
for the browser to run.

We recommend writing TypeScript code using Visual Studio code:

1. Download Visual Studio Code if you haven't already: https://code.visualstudio.com/.
2. Open this directory in Visual Studio Code.
3. Compile TypeScript to JavaScript: Run the "Terminal > Run Build Task..." menu item,
    then select "npm: watch". You will have to do this again every time
    you reopen Visual Studio Code.

That's it! Visual Studio Code will regenerate the JavaScript file every time you save.
