import { BUILD_LAYOUT } from '@three-studio/core';
import { Field, tooltip } from '@three-studio/ui';
import { FolderOpen } from 'lucide-react';

/**
 * Which names in the folder are the build's, said where the folder is chosen.
 *
 * The build keeps exactly these in step with the project — what it no longer
 * ships is taken back from them — and never reads, writes or lists anything
 * else there. A repository's `.git`, a README or a CNAME beside a build is the
 * author's, and an author who knows which names are not is an author who does
 * not keep their own files inside them.
 */
const OUTPUT_FOLDER_HINT =
  `The build is ${BUILD_LAYOUT.page}, ${BUILD_LAYOUT.icon}, ${BUILD_LAYOUT.files}, ` +
  `${BUILD_LAYOUT.player}/ and ${BUILD_LAYOUT.game}/, kept in step with the project on every ` +
  'build. Everything else in the folder is yours and is left as it is.';

/** Where the profile is built on this computer, and the button that picks it: `null` until one is chosen. */
export function OutputFolder({ folder, onChoose }: { readonly folder: string | null; onChoose(): void }) {
  return (
    <Field label="Output folder" hint={OUTPUT_FOLDER_HINT}>
      <div className="flex items-center gap-2">
        <p
          className={`min-w-0 flex-1 truncate py-1 text-2xs ${folder === null ? 'text-ink-dim' : 'text-ink'}`}
          {...tooltip(folder)}
        >
          {folder ?? 'No folder chosen'}
        </p>
        <button
          type="button"
          onClick={onChoose}
          className="flex shrink-0 items-center gap-1 rounded-sm bg-surface-3 px-2 py-1 text-2xs text-ink hover:bg-surface-4"
        >
          <FolderOpen size={11} />
          Choose…
        </button>
      </div>
    </Field>
  );
}
