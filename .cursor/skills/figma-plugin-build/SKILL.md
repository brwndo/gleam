---
name: figma-plugin-build
description: Sets up automatic TypeScript compilation for Figma plugins (code.ts → code.js). Use when developing Figma plugins, setting up watch mode, or when the user asks about rebuilding code.js on save.
---

# Figma Plugin Build

## Automatic rebuild on save

For continuous development, run the TypeScript compiler in watch mode so `code.js` is rebuilt whenever `code.ts` is saved.

### In VS Code / Cursor

1. **Terminal > Run Build Task...** (or `Cmd+Shift+B`)
2. Select **npm: watch**

The watch task must be started again each time the editor is reopened.

### From terminal

```bash
npm run watch
```

### One-time build

```bash
npm run build
```

## Notes

- `watch` runs `tsc -p tsconfig.json --watch`
- Figma plugins require compiled JavaScript (`code.js`); the browser cannot run TypeScript directly
