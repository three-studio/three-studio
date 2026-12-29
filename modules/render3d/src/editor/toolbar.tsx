import { fixedId, prefabKind } from '@three-studio/core';
import { StatsLine, selectStructureRevision, useServices, type ToolbarItem } from '@three-studio/editor';
import { useStore } from 'zustand';
import { holdsNoLight } from './drawing';

/**
 * Says that the edit view lights the scene itself: what looks lit here is black
 * in Play and in a build, and a difference that is said is no surprise.
 *
 * A note about this scene rather than one more counter, so it is there only
 * while it is true.
 */
function DefaultLightsLine() {
  const { documents, assets } = useServices();
  // Followed, not read: what gives a scene its first light or takes its last
  // one away is its structure, or a prefab its instances expand from. Never a
  // value, which a drag writes sixty times a second.
  useStore(documents.store, selectStructureRevision);
  useStore(assets.store, () => assets.library(prefabKind).documents);
  if (!holdsNoLight(documents.expanded().scene)) return null;
  return <StatsLine label="Lighting" value="Editor default" tone="warn" />;
}

/** In the stats box over the stage. */
export const toolbarItem: ToolbarItem = {
  id: fixedId('toolbarItem', 'render3d.defaultLights'),
  place: 'stage.stats',
  order: 10,
  show: { component: DefaultLightsLine },
};
