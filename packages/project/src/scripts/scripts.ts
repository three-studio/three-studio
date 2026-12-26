import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';
import {
  ASSETS_DIR,
  CACHE_DIR,
  SCRIPT_API_VERSION,
  isRecord,
  type AssetEntry,
} from '@three-studio/core';
import type { ScriptBuildResult } from '@three-studio/host-api';
import { atomicWrite } from '../atomicWrite';
import { inPathOrder, resolveInside } from '../paths';
import type { Plugin } from 'esbuild';

// The shape is defined once, in @three-studio/core, because it crosses the bridge:
// two copies drifting apart is how the build cache field went missing on one
// side and broke the typecheck.
export type { ScriptBuildResult };

/**
 * `@three-studio/runtime` as seen from a user script.
 *
 * The bundle cannot import the real runtime — that would pull a second copy of
 * three.js into it. Instead the host publishes a tiny surface on a global, and
 * this shim re-exports it. One mechanism, identical in the editor and in an
 * exported build; no import map to keep in sync.
 */
const SHIM_SOURCE = `const api = globalThis.__STUDIO_SCRIPT_API__;
if (!api) throw new Error('The studio script API is not available on this page.');
// Baked in when the bundle was compiled, compared against what is running.
if (api.version !== ${SCRIPT_API_VERSION}) {
  throw new Error(
    'These scripts were compiled against version ${SCRIPT_API_VERSION} of the studio API, but version ' +
      api.version +
      ' is running. Rebuild the project\\'s scripts.',
  );
}
export const Behaviour = api.Behaviour;
export default api;
`;

/**
 * What the compiled scripts stand between: one classic script, whose page frees
 * it with the last game that runs it, where a page keeps every module it has
 * imported for good (`loadScriptBundle`, which runs it).
 *
 * In a function, so that a script's own names stay its own; `async`, since a
 * script may await as it loads, and so that one that throws refuses the bundle
 * rather than the page; strict, as the code of a module is. The entry reads
 * `bundle` as it would a global of the page's, so esbuild renames whatever a
 * script itself calls so.
 */
const BUNDLE_OPENS = `globalThis.__STUDIO_SCRIPT_API__.bundle = (async (bundle) => {
"use strict";`;
const BUNDLE_CLOSES = `return bundle;
})({});`;

/** The bundle of a project without scripts. */
const EMPTY_BUNDLE = `${BUNDLE_OPENS}\n${BUNDLE_CLOSES}\n`;

/**
 * Serves `@three-studio/runtime` to the bundle as {@link SHIM_SOURCE}, from
 * memory, as the entry is. Both were files under the project's `.studio/`, and
 * now that every build compiles, every build would rewrite them: two builds of
 * one project at once — Play and a device launch — could each read the other's
 * half-written copy.
 */
const shimPlugin: Plugin = {
  name: 'studio-runtime-shim',
  setup(builder) {
    builder.onResolve({ filter: /^@three-studio\/runtime$/ }, (args) => ({
      path: args.path,
      namespace: 'studio',
    }));
    builder.onLoad({ filter: /.*/, namespace: 'studio' }, () => ({
      contents: SHIM_SOURCE,
      loader: 'js',
    }));
  },
};

/**
 * Refuses, on its line, a static import from a web address. esbuild leaves one
 * in the bundle for the page to follow, which only a module can; `import()`,
 * which asks as the game runs, any script can.
 */
const webAddressPlugin: Plugin = {
  name: 'studio-web-address',
  setup(builder) {
    builder.onResolve({ filter: /^(https?:)?\/\// }, ({ kind }) => {
      if (kind !== 'import-statement') return null;
      const text =
        'A script cannot be built from a web address: put the file in the project, or load it as the game runs, by await import(…).';
      return { errors: [{ text }] };
    });
  },
};

/**
 * Where esbuild's install puts its native binary under a `node_modules`: in the
 * package for this platform and architecture, as `esbuild.exe` on Windows.
 *
 * A packaged app has to say so. esbuild finds the binary with `require.resolve`,
 * which answers a path inside `app.asar`, and spawns it from there:
 * electron-builder unpacks the binary to `app.asar.unpacked`, but Electron
 * redirects only `execFile` into it, never `spawn`, so every build failed with
 * `spawn ENOTDIR` and an installed editor compiled no script at all.
 */
export function esbuildBinaryPath(nodeModules: string): string {
  const binary = process.platform === 'win32' ? 'esbuild.exe' : join('bin', 'esbuild');
  return join(nodeModules, '@esbuild', `${process.platform}-${process.arch}`, binary);
}

/**
 * What a bundle is compiled for, which decides what it carries besides the code.
 *
 * - `play`: Play and a device launch, on the author's machine. An inline source
 *   map, so a stack trace and a breakpoint land in the author's TypeScript.
 * - `export`: a build that strangers download. No source map: an inline one
 *   carried every script's source, comments and all, into the published bundle.
 */
export type ScriptBuildPurpose = 'play' | 'export';

/**
 * Compiles a project's scripts into one file, from what is on disk, on every
 * call.
 *
 * A generated entry imports each script and leaves it beside its asset id, as
 * the bundle's `scripts`, so the host resolves a `script` component without
 * knowing anything about how the code was built.
 *
 * There is no cache. The one this replaced was keyed on the script assets'
 * paths, sizes and times, while esbuild also bundles whatever a script imports:
 * after an edit to a `.json` data asset or to a helper outside `assets/`, Play
 * kept running the old code, and since the cache lived in the main process,
 * closing the window did not clear it — only relaunching the app did. All it
 * saved was esbuild's run, measured at 13 ms for 100 files and 50 ms for 350 on
 * an M1 Pro. The window still loads nothing when the code is the code it
 * already holds, so an unchanged project keeps its scripts' state — which rests
 * on the same input compiling to the same text, as esbuild's does.
 *
 * Which is why they are compiled in the order of their paths, whatever order
 * they are listed in. An open project lists a script made in its session after
 * every other, and the next opening lists it by its name: the bundle differed
 * between the two, and its name in the build with it.
 */
export async function compileScripts(
  projectPath: string,
  scripts: readonly AssetEntry[],
  purpose: ScriptBuildPurpose,
): Promise<ScriptBuildResult> {
  if (scripts.length === 0) {
    return { code: EMPTY_BUNDLE, errors: [], warnings: [], scriptCount: 0 };
  }

  try {
    // Loaded here rather than at the top of the file: esbuild reads
    // `ESBUILD_BINARY_PATH` once, as it loads, and the main bundle requires its
    // imports before any line of `index.ts` runs — before a packaged app has set
    // it (`esbuildBinaryPath`).
    const { build } = await import('esbuild');
    const result = await build({
      // Left unnamed, so the bundle calls it `<stdin>`. Given a `sourcefile`,
      // esbuild writes it relative to the working directory resolved through
      // symlinks — and a project behind one, as every temp folder on macOS is
      // (`/var` is `/private/var`), put the author's own path into the bundle.
      stdin: {
        contents: generateEntry(projectPath, [...scripts].sort(inPathOrder)),
        resolveDir: projectPath,
        loader: 'js',
      },
      bundle: true,
      write: false,
      // A module's text, which `BUNDLE_OPENS` and `BUNDLE_CLOSES` make a classic
      // script: esbuild's own format for one, `iife`, refuses an `await` at the
      // top of a script. What only a module may hold is then left with nothing to
      // stand for it, and said: `import.meta` by a warning, a web address by an
      // error.
      format: 'esm',
      banner: { js: BUNDLE_OPENS },
      footer: { js: BUNDLE_CLOSES },
      supported: { 'import-meta': false },
      target: 'es2022',
      platform: 'browser',
      sourcemap: purpose === 'play' ? 'inline' : false,
      // Paths in the bundle's comments are written relative to this. It was
      // the editor's own working directory, so a published bundle opened with
      // `// ../../Users/<the author>/Documents/<the game>/assets/scripts/…`.
      absWorkingDir: projectPath,
      logLevel: 'silent',
      // Scripts are authored in TypeScript; types are stripped, not checked.
      // Type errors surface in the editor's own typecheck, not at play time.
      loader: { '.ts': 'ts', '.js': 'js' },
      plugins: [shimPlugin, webAddressPlugin],
    });

    return {
      code: result.outputFiles[0]?.text ?? EMPTY_BUNDLE,
      errors: [],
      warnings: result.warnings.map(formatMessage),
      scriptCount: scripts.length,
    };
  } catch (cause) {
    return {
      code: EMPTY_BUNDLE,
      errors: buildErrorsOf(cause),
      warnings: [],
      scriptCount: scripts.length,
    };
  }
}

/** What a message to the author needs of an esbuild message. esbuild's `Message` is one. */
interface BuildMessage {
  readonly id: string;
  readonly text: string;
  readonly location: { readonly file: string; readonly line: number; readonly column: number } | null;
}

function isBuildMessage(value: unknown): value is BuildMessage {
  if (!isRecord(value) || typeof value['id'] !== 'string' || typeof value['text'] !== 'string') return false;
  const location = value['location'];
  return (
    location === null ||
    (isRecord(location) &&
      typeof location['file'] === 'string' &&
      typeof location['line'] === 'number' &&
      typeof location['column'] === 'number')
  );
}

/**
 * The errors a failed build gives the author. esbuild rejects with an error
 * whose `errors` are its messages; whatever else throws — the service failing to
 * start, a file it could not read — is reported in its own words.
 */
function buildErrorsOf(cause: unknown): string[] {
  const reported = isRecord(cause) ? cause['errors'] : undefined;
  const messages = Array.isArray(reported) ? reported.filter(isBuildMessage) : [];
  if (messages.length > 0) return messages.map(formatMessage);
  return [cause instanceof Error ? cause.message : String(cause)];
}

function generateEntry(projectPath: string, scripts: readonly AssetEntry[]): string {
  const lines: string[] = [];

  scripts.forEach((script, index) => {
    // Paths come from the manifest, but they still go through the guard: a
    // crafted asset path must not pull a file from outside the project into the
    // bundle that then runs in the renderer.
    const absolute = resolveInside(projectPath, script.path);
    // A namespace import rather than a default import, because not every .ts
    // file under assets/scripts is a behaviour. Shared helpers, constants and
    // type-only modules are perfectly ordinary things to write, and a default
    // import of one of those failed the build for *every* script in the
    // project — one helper file and nothing ran.
    lines.push(`import * as module${index} from ${JSON.stringify(absolute)};`);
  });

  // Left as data, and nothing called: the host decodes the pairs and hands the
  // classes to the world that runs them. A helper's default export, or
  // none, is in the list too, and the decoding drops it. Read at run time,
  // because esbuild resolves `module.default` statically and warns that it
  // "will always be undefined" for each helper with no default export: at
  // every build, and the editor printed each warning to its Console.
  const pairs = scripts.map((script, index) => `[${JSON.stringify(script.id)}, Reflect.get(module${index}, 'default')]`);
  lines.push(`bundle.scripts = [${pairs.join(', ')}];`);

  return `${lines.join('\n')}\n`;
}

/**
 * The declaration of `@three-studio/runtime` its scripts see, which the editor
 * window generates from the registries it runs (`scriptTypings`): what each
 * module gives scripts is known there, and this process activates no runtime part.
 *
 * Whole or not at all, as each window of a project writes it as it opens.
 */
export async function writeScriptTypings(projectPath: string, text: string): Promise<void> {
  const cacheDir = join(projectPath, CACHE_DIR);
  await mkdir(cacheDir, { recursive: true });
  await atomicWrite(join(cacheDir, 'studio-runtime.d.ts'), text);
}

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

/** Writes a new script in `folder`, `''` being Automatic as an import's is, and answers its asset path. */
export async function createScript(projectPath: string, name: string, folder = ''): Promise<string> {
  // Stricter than `safeFileName`, and for a different reason: the name is also
  // the class name in the template below, so it has to be a TypeScript
  // identifier and not merely something a file system will keep.
  const safeName = name.replace(/[^A-Za-z0-9_]/g, '') || 'NewScript';
  const relative = posix.join(ASSETS_DIR, folder === '' ? 'scripts' : folder, `${safeName}.ts`);
  const target = resolveInside(projectPath, relative);

  await mkdir(dirname(target), { recursive: true });
  // `wx` fails rather than overwriting: a script is the user's own code.
  await writeFile(target, TEMPLATE.replaceAll('__NAME__', safeName), { encoding: 'utf8', flag: 'wx' });
  return relative;
}

function formatMessage(message: BuildMessage): string {
  const where = message.location
    ? `${message.location.file}:${message.location.line}:${message.location.column}`
    : '';
  // esbuild's own words name the option this compiler sets, not what an author did.
  const text =
    message.id === 'empty-import-meta'
      ? 'import.meta is empty here: a game loads its scripts as one classic script, not as modules.'
      : message.text;
  return where ? `${where} — ${text}` : text;
}
