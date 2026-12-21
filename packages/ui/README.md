# @three-studio/ui

The kit the windows of [Three Studio](https://github.com/three-studio/three-studio) are drawn with:
dialogs, menus, popovers, tooltips, toasts, prompts and tool buttons, the overlay stack every surface
joins, and the design tokens.

It knows no editor state: what a surface shows comes in as props, and the overlay stack is the
window's, made once by its root and handed to React by `OverlayProvider`. It imports no other
`@three-studio` package.

```bash
npm install @three-studio/ui react react-dom
```

## Use

```tsx
import { OverlayProvider, TooltipHost, createOverlayStack } from '@three-studio/ui';
import '@three-studio/ui/styles.css';

createRoot(container).render(
  <OverlayProvider stack={createOverlayStack()}>
    <App />
    <TooltipHost />
  </OverlayProvider>,
);
```

`styles.css` ships as **Tailwind 4 source**, not compiled: the tokens (`bg-surface-2`, `text-ink-muted`,
the `z-dialog`… layers), the base layer and the kit's own classes. Import it from a stylesheet Tailwind
compiles, with an `@source` for your own markup.

## License

[MIT](LICENSE)
