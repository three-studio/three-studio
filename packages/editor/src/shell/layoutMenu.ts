import type { LayoutTemplateRecord } from '@three-studio/core';
import type { MenuEntry } from '@three-studio/ui';
import type { EditorContext } from '../commands/command';
import type { LayoutService } from '../services/layout';

/**
 * The Layouts menu's middle: whatever the person has saved, each applied by a
 * click and deleted by its row's button. Read from the layout service's store,
 * which a delete changes while the menu stays open: the open menu follows it.
 */
export function layoutRows(context: EditorContext): MenuEntry[] {
  const { layout } = context.services;
  return layout.templates().map((template) => ({
    label: template.name,
    onSelect: () => applyTemplate(layout, template),
    onDelete: () => layout.deleteTemplate(template.id),
  }));
}

function applyTemplate(layout: LayoutService, template: LayoutTemplateRecord): void {
  // A template saved by an older build can name panels this one no longer has.
  // Falling back to the default beats leaving an empty window.
  if (!layout.applyLayout(template.layout)) {
    console.error(`[layout] "${template.name}" could not be applied; restoring the default.`);
    layout.resetToDefault();
  }
}
