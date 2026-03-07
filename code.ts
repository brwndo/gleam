// Gleam: Figma plugin that extracts a glow effect from a selected layer and
// reinserts it as a new layer. Flow: export selection -> process in UI -> reinsert.

// --- Message types for plugin <-> UI communication ---

type PluginToUiMessage =
  | { type: "image"; pngBytes: Uint8Array }
  | { type: "no-selection" };

type UiToPluginMessage =
  | { type: "cancel" }
  | { type: "apply"; pngBytes: ArrayBuffer; heatmapPngBytes: ArrayBuffer };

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

figma.ui.onmessage = async (msg: UiToPluginMessage) => {
  // Handle cancel: close plugin without applying
  if (msg.type === "cancel") {
    figma.closePlugin();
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
