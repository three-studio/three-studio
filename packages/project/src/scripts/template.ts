import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
import { ASSETS_DIR } from '@three-studio/core';
import { resolveInside } from '../paths';
import type { Project } from '../project';

/** New scripts start from a template so the shape is obvious from the first one. */
const TEMPLATE = `import { Behaviour } from '@three-studio/runtime';

export default class __NAME__ extends Behaviour {
  /** Shown in the Inspector, and saved per instance with the scene. */
  static properties = {
    speed: { type: 'number', default: 1, min: 0, max: 20, label: 'Speed' },
  };

  speed = 1;

  onStart() {
    this.log('ready');
  }

  /** Once per displayed frame. \`delta\` is in seconds. */
  onUpdate(delta) {
    this.transform.rotation.y += this.speed * delta;
  }
}
`;

/**
 * Writes a new script in `folder`, `''` being Automatic as an import's is, in
 * the turn of whatever writes in `assets/`, and answers its asset path.
 */
export async function createScript(project: Pick<Project, 'path' | 'writeAssets'>, name: string, folder: string): Promise<string> {
  // Stricter than `safeFileName`, and for a different reason: the name is also
  // the class name in the template below, so it has to be a TypeScript
  // identifier and not merely something a file system will keep.
  const safeName = name.replace(/[^A-Za-z0-9_]/g, '') || 'NewScript';
  const relative = posix.join(ASSETS_DIR, folder === '' ? 'scripts' : folder, `${safeName}.ts`);
  const target = resolveInside(project.path, relative);

  await project.writeAssets(async () => {
    await mkdir(dirname(target), { recursive: true });
    // `wx` fails rather than overwriting: a script is the user's own code.
    await writeFile(target, TEMPLATE.replaceAll('__NAME__', safeName), { encoding: 'utf8', flag: 'wx' });
  });
  return relative;
}
