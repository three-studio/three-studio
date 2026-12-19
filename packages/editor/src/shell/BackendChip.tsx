import { tooltip } from '@three-studio/ui';
import { useStore } from 'zustand';
import { useServices } from '../servicesContext';

/**
 * WebGPU is the intended backend; seeing WEBGL here means the device request
 * failed and performance characteristics will differ, so it is called out
 * rather than hidden.
 */
export function BackendChip() {
  const backend = useStore(useServices().viewport.store, (s) => s.backend);
  if (!backend) return null;

  return (
    <span
      {...tooltip(
        backend === 'webgpu'
          ? 'Rendering through the WebGPU backend'
          : 'WebGPU was unavailable — running on the WebGL2 fallback',
      )}
      className={`rounded-sm px-1.5 py-0.5 font-mono text-2xs ${
        backend === 'webgpu' ? 'bg-play/15 text-play' : 'bg-warn/15 text-warn'
      }`}
    >
      {backend.toUpperCase()}
    </span>
  );
}
