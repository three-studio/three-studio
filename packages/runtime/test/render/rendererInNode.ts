import { WebGPURenderer } from 'three/webgpu';

/**
 * A renderer never initialised, which is all a host holds until it draws: its
 * constructor makes a canvas, and Node has no document, so one is stood in for
 * the call and taken back.
 */
export function rendererInNode(): WebGPURenderer {
  const { document } = globalThis;
  Reflect.set(globalThis, 'document', { createElementNS: () => ({ setAttribute() {}, style: {} }) });
  try {
    return new WebGPURenderer();
  } finally {
    if (document === undefined) Reflect.deleteProperty(globalThis, 'document');
    else Reflect.set(globalThis, 'document', document);
  }
}
