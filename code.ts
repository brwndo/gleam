// Gleam: Figma plugin that extracts a glow effect from a selected layer and
// reinserts it as a new layer. Flow: export selection -> process in UI -> reinsert.

// --- Message types for plugin <-> UI communication ---

type PresetPayload = {
  threshold: number;
  dynamicRange: number;
  curveNodes: { center: number; middle: number; outer: number };
};

type StoredPreset = { id: string; name: string; data: PresetPayload };

const PRESETS_KEY = "gleam-presets";
const MAX_PRESETS = 5;

type PluginToUiMessage =
  | { type: "image"; pngBytes: Uint8Array }
  | { type: "no-selection" }
  | { type: "presets-list"; presets: { id: string; name: string }[] }
  | { type: "preset-data"; data: PresetPayload }
  | { type: "preset-saved" }
  | { type: "preset-error"; message: string };

type UiToPluginMessage =
  | { type: "cancel" }
  | { type: "apply"; pngBytes: ArrayBuffer; heatmapPngBytes: ArrayBuffer }
  | { type: "save-preset"; name: string; data: PresetPayload }
  | { type: "load-presets" }
  | { type: "get-preset"; id: string }
  | { type: "delete-preset"; id: string };

figma.showUI(__html__, { width: 320, height: 520 });

function postToUi(message: PluginToUiMessage) {
  figma.ui.postMessage(message);
}

/** Export the selected layer as PNG and send to UI for processing. */
async function runPlugin() {
  const selection = figma.currentPage.selection;

  if (selection.length !== 1) {
    figma.notify(selection.length === 0 ? "Select a layer" : "Select exactly one layer");
    postToUi({ type: "no-selection" });
    return;
  }

  const node = selection[0];
  // Need bounds to position the glow layer later
  if (!("absoluteBoundingBox" in node) || node.absoluteBoundingBox === null) {
    figma.notify("Selected layer has no bounds");
    postToUi({ type: "no-selection" });
    return;
  }

  try {
    const pngBytes = await node.exportAsync({ format: "PNG" });

    postToUi({ type: "image", pngBytes });
  } catch {
    figma.notify("Export failed. Try a different layer.");
    postToUi({ type: "no-selection" });
  }
}

runPlugin();
figma.on("selectionchange", runPlugin);

figma.ui.onmessage = async (msg: UiToPluginMessage) => {
  // Handle cancel: close plugin without applying
  if (msg.type === "cancel") {
    figma.closePlugin();
    return;
  }

  // Preset: save
  if (msg.type === "save-preset") {
    try {
      const presets: StoredPreset[] =
        (await figma.clientStorage.getAsync(PRESETS_KEY)) ?? [];
      if (presets.length >= MAX_PRESETS) {
        postToUi({ type: "preset-error", message: "Maximum 5 presets" });
        return;
      }
      const name = (msg.name || "").trim() || "Preset " + (presets.length + 1);
      const data = msg.data;
      const preset: StoredPreset = {
        id: Date.now().toString(),
        name,
        data: data && typeof data === "object" && "curveNodes" in data
          ? {
              threshold: typeof data.threshold === "number" ? data.threshold : 0.35,
              dynamicRange: typeof data.dynamicRange === "number" ? data.dynamicRange : 60,
              curveNodes: {
                center: typeof data.curveNodes?.center === "number" ? data.curveNodes.center : 0.05,
                middle: typeof data.curveNodes?.middle === "number" ? data.curveNodes.middle : 0.35,
                outer: typeof data.curveNodes?.outer === "number" ? data.curveNodes.outer : 0.7,
              },
            }
          : {
              threshold: 0.35,
              dynamicRange: 60,
              curveNodes: { center: 0.05, middle: 0.35, outer: 0.7 },
            },
      };
      presets.push(preset);
      await figma.clientStorage.setAsync(PRESETS_KEY, presets);
      figma.notify("Preset saved");
      postToUi({ type: "preset-saved" });
    } catch {
      postToUi({ type: "preset-error", message: "Failed to save preset" });
    }
    return;
  }

  // Preset: load list
  if (msg.type === "load-presets") {
    try {
      const presets: StoredPreset[] =
        (await figma.clientStorage.getAsync(PRESETS_KEY)) ?? [];
      postToUi({
        type: "presets-list",
        presets: presets.map((p) => ({ id: p.id, name: p.name })),
      });
    } catch {
      postToUi({ type: "presets-list", presets: [] });
    }
    return;
  }

  // Preset: get by id
  if (msg.type === "get-preset") {
    try {
      const presets: StoredPreset[] =
        (await figma.clientStorage.getAsync(PRESETS_KEY)) ?? [];
      const preset = presets.find((p) => p.id === msg.id);
      if (preset) {
        postToUi({ type: "preset-data", data: preset.data });
      } else {
        postToUi({ type: "preset-error", message: "Preset not found" });
      }
    } catch {
      postToUi({ type: "preset-error", message: "Failed to load preset" });
    }
    return;
  }

  // Preset: delete
  if (msg.type === "delete-preset") {
    try {
      const presets: StoredPreset[] =
        (await figma.clientStorage.getAsync(PRESETS_KEY)) ?? [];
      const filtered = presets.filter((p) => p.id !== msg.id);
      await figma.clientStorage.setAsync(PRESETS_KEY, filtered);
      postToUi({
        type: "presets-list",
        presets: filtered.map((p) => ({ id: p.id, name: p.name })),
      });
    } catch {
      postToUi({ type: "preset-error", message: "Failed to delete preset" });
    }
    return;
  }

  if (msg.type !== "apply") return;

  try {
    // Re-validate selection: user may have deselected while tweaking in UI
    const selection = figma.currentPage.selection;
    if (selection.length !== 1) {
      figma.notify("Original layer was deselected");
      figma.closePlugin();
      return;
    }

    const node = selection[0];
    const parent = node.parent;
    if (!parent || !("insertChild" in parent)) {
      figma.notify("Cannot insert glow layer");
      figma.closePlugin();
      return;
    }

    const bounds =
      "absoluteBoundingBox" in node && node.absoluteBoundingBox
        ? node.absoluteBoundingBox
        : null;
    if (!bounds) {
      figma.notify("Layer has no bounds");
      figma.closePlugin();
      return;
    }

    // Create glow layer: rectangle with processed glow PNG, SCREEN blend, subtle blur
    const image = figma.createImage(new Uint8Array(msg.pngBytes));
    const glowRect = figma.createRectangle();
    glowRect.x = bounds.x;
    glowRect.y = bounds.y;
    glowRect.resize(bounds.width, bounds.height);
    glowRect.name = `${node.name} - Glow`;
    glowRect.fills = [{ type: "IMAGE", imageHash: image.hash, scaleMode: "FILL" }];
    glowRect.blendMode = "SCREEN";
    glowRect.opacity = 1;
    glowRect.effects = [
      { type: "LAYER_BLUR", blurType: "NORMAL", radius: 2, visible: true },
    ]; // Small Figma blur for softer final result

    // Create heatmap layer: luminance visualization (blue=dim, red=bright)
    const heatmapImage = figma.createImage(new Uint8Array(msg.heatmapPngBytes));
    const heatmapRect = figma.createRectangle();
    heatmapRect.x = bounds.x;
    heatmapRect.y = bounds.y;
    heatmapRect.resize(bounds.width, bounds.height);
    heatmapRect.name = `${node.name} - Heatmap`;
    heatmapRect.fills = [{ type: "IMAGE", imageHash: heatmapImage.hash, scaleMode: "FILL" }];
    heatmapRect.blendMode = "NORMAL";
    heatmapRect.opacity = 1;

    // Insert glow and heatmap above original, then group all three
    const index = parent.children.indexOf(node as ChildrenMixin["children"][number]);
    parent.insertChild(Math.max(0, index + 1), glowRect);
    parent.insertChild(Math.max(0, index + 2), heatmapRect);
    const group = figma.group([node, glowRect, heatmapRect], parent);
    group.name = `${node.name} - Glow Group`;
    parent.insertChild(index, group);
    figma.currentPage.selection = [group];
    figma.viewport.scrollAndZoomIntoView([group]); // Bring new group into view
    figma.notify("Glow applied");
  } catch {
    figma.notify("Failed to apply glow");
  }

  figma.closePlugin();
};
