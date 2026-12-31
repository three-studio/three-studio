# @three-studio/ui

The kit the windows of [Three Studio](https://github.com/three-studio/three-studio) are drawn with:
dialogs, menus, popovers, tooltips, toasts, prompts and tool buttons, the overlay stack every surface
joins, and the design tokens.

It knows no editor state: what a surface shows comes in as props, and the overlay stack is the
window's, made once by its root and handed to React by `OverlayProvider`. It imports no other
`@three-studio` package.

```bash
npm install @three-studio/ui react react-dom tailwindcss
```

## Use

```tsx
import { DialogFrame, OverlayProvider, TooltipHost, createOverlayStack } from '@three-studio/ui';
import { createRoot } from 'react-dom/client';
import './styles.css';

const container = document.getElementById('root');
if (container === null) throw new Error('No #root in this page.');

const root = createRoot(container);
root.render(
  <OverlayProvider stack={createOverlayStack()}>
    <DialogFrame title="Hello" onClose={() => root.unmount()}>
      <p className="p-4 text-ink-muted">Escape closes what is on top.</p>
    </DialogFrame>
    <TooltipHost />
  </OverlayProvider>,
);
```

The kit's `styles.css` ships as **Tailwind 4 source**, not compiled: the tokens (`bg-surface-2`,
`text-ink-muted`, the `z-dialog`… layers), the base layer and the kit's own classes. Import it from the
stylesheet Tailwind compiles for your page, which finds the classes of your own markup:

```css
/* styles.css */
@import '@three-studio/ui/styles.css';
```

## License

[MIT](LICENSE)
