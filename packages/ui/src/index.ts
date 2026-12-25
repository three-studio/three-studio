/*
 * The kit Three Studio's windows are drawn with: dialogs, menus, popovers,
 * tooltips, toasts and prompts, and the overlay stack they all join. It knows
 * no editor state — what a surface shows comes in as props, and the stack is
 * the window's, made by its root. The tokens and the styles are
 * `@three-studio/ui/styles.css`, Tailwind source the window's stylesheet imports.
 */
export { Alert, type AlertAction, type AlertKind, type AlertProps } from './Alert';
export { DialogFrame, Field } from './DialogFrame';
export { ErrorBoundary } from './ErrorBoundary';
export type { Icon } from './icon';
export { Floating, floatElement, useAnchorRect, type FloatingLayer } from './Floating';
export { focusAndSelect } from './focusAndSelect';
export { ContextMenu, DropdownMenu, MenuTrigger, type MenuEntry, type MenuItem } from './Menu';
export { Modal, type ModalSection } from './Modal';
export {
  OverlayProvider,
  createOverlayStack,
  useCovered,
  useOverlay,
  useOverlayStack,
  type Overlay,
  type OverlayKind,
  type OverlayStack,
} from './overlays';
export { Popover } from './Popover';
export { ConfirmPrompt, TextPrompt, type ConfirmOptions, type TextPromptOptions } from './Prompts';
export { QrCode } from './QrCode';
export { Toasts, defaultDuration, type Toast, type ToastInput } from './Toasts';
export { ToolButton, ToolSplitToggle, ToolToggle, ToolbarSeparator, toolTone } from './ToolButton';
export { TooltipHost, tooltip, type TooltipAttributes } from './Tooltip';
