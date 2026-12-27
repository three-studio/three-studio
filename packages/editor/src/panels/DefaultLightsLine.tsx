import { prefabKind } from '@three-studio/core';
import { useStore } from 'zustand';
import { libraryIn } from '../services/assets';
import { selectStructureRevision } from '../services/documents';
import { useServices } from '../servicesContext';
import { holdsNoLight } from '../viewport/defaultLights';
import { StatsLine } from './StatsLine';

/**
 * Says that the edit view lights the scene itself: what looks lit here is black
 * in Play and in a build, and a difference that is said is no surprise.
 *
 * A note about this scene rather than one more counter, so it is there only
 * while it is true.
 */
export function DefaultLightsLine() {
  const { documents, assets } = useServices();
  // Followed, not read: what gives a scene its first light or takes its last
  // one away is its structure, or a prefab its instances expand from. Never a
  // value, which a drag writes sixty times a second.
  useStore(documents.store, selectStructureRevision);
  useStore(assets.store, (s) => libraryIn(s, prefabKind).documents);
  if (!holdsNoLight(documents.expanded().scene)) return null;
  return <StatsLine label="Lighting" value="Editor default" tone="warn" />;
}
