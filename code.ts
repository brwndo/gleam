// Gleam: export selection -> process in UI -> reinsert glow overlay.

type PluginToUiMessage =
  | {
      type: "image";
      pngBytes: Uint8Array;
      width: number;
      height: number;
      name: string;
    }
  | { type: "no-selection" };

type UiToPluginMessage =
  | { type: "cancel" }
  | { type: "apply"; pngBytes: ArrayBuffer; heatmapPngBytes: ArrayBuffer; intensity: number };

figma.showUI(__html__, { width: 320, height: 420 });

function postToUi(message: PluginToUiMessage) {
  figma.ui.postMessage(message);
}

async function runPlugin() {
  const selection = figma.currentPage.selection;

  if (selection.length !== 1) {
    figma.notify(selection.length === 0 ? "Select a layer" : "Select exactly one layer");
    postToUi({ type: "no-selection" });
    return;
  }

  const node = selection[0];
  if (!("absoluteBoundingBox" in node) || node.absoluteBoundingBox === null) {
    figma.notify("Selected layer has no bounds");
    postToUi({ type: "no-selection" });
    return;
  }

  try {
    const pngBytes = await node.exportAsync({ format: "PNG" });
    const bounds = node.absoluteBoundingBox;

    postToUi({
      type: "image",
      pngBytes,
      width: bounds.width,
      height: bounds.height,
      name: node.name,
    });
  } catch {
    figma.notify("Export failed. Try a different layer.");
    postToUi({ type: "no-selection" });
  }
}

runPlugin();

figma.ui.onmessage = async (msg: UiToPluginMessage) => {
  // #region agent log
  console.log("[GLEAM-DEBUG a831bb] onmessage received, type:", msg.type);
  // #endregion
  if (msg.type === "cancel") {
    figma.closePlugin();
    return;
  }

  if (msg.type !== "apply") {
    return;
  }

  // #region agent log
  console.log("[GLEAM-DEBUG a831bb] apply msg keys:", Object.keys(msg), "pngBytes byteLength:", msg.pngBytes?.byteLength, "heatmapPngBytes byteLength:", msg.heatmapPngBytes?.byteLength, "intensity:", msg.intensity);
  // #endregion
  try {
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

    const bounds = "absoluteBoundingBox" in node && node.absoluteBoundingBox
      ? node.absoluteBoundingBox
      : null;
    if (!bounds) {
      figma.notify("Layer has no bounds");
      figma.closePlugin();
      return;
    }

    const image = figma.createImage(new Uint8Array(msg.pngBytes));
    const glowRect = figma.createRectangle();
    glowRect.x = bounds.x;
    glowRect.y = bounds.y;
    glowRect.resize(bounds.width, bounds.height);
    glowRect.name = `${node.name} - Glow`;
    glowRect.fills = [{ type: "IMAGE", imageHash: image.hash, scaleMode: "FILL" }];
    glowRect.blendMode = "SCREEN";
    glowRect.opacity = 1;

    const heatmapImage = figma.createImage(new Uint8Array(msg.heatmapPngBytes));
    const heatmapRect = figma.createRectangle();
    heatmapRect.x = bounds.x;
    heatmapRect.y = bounds.y;
    heatmapRect.resize(bounds.width, bounds.height);
    heatmapRect.name = `${node.name} - Heatmap`;
    heatmapRect.fills = [{ type: "IMAGE", imageHash: heatmapImage.hash, scaleMode: "FILL" }];
    heatmapRect.blendMode = "NORMAL";
    heatmapRect.opacity = 1;

    const index = parent.children.indexOf(node as ChildrenMixin["children"][number]);
    parent.insertChild(Math.max(0, index + 1), glowRect);
    parent.insertChild(Math.max(0, index + 2), heatmapRect);
    const group = figma.group([node, glowRect, heatmapRect], parent);
    group.name = `${node.name} - Glow Group`;
    parent.insertChild(index, group);
    figma.currentPage.selection = [group];
    figma.viewport.scrollAndZoomIntoView([group]);
    // #region agent log
    console.log("[GLEAM-DEBUG a831bb] Glow + Heatmap applied successfully");
    // #endregion
    figma.notify("Glow applied");
  } catch (err) {
    // #region agent log
    console.error("[GLEAM-DEBUG a831bb] apply catch:", err);
    // #endregion
    figma.notify("Failed to apply glow");
  }

  figma.closePlugin();
};
