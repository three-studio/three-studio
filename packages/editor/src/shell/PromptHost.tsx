import { ConfirmPrompt, TextPrompt } from '@three-studio/ui';
import { useStore } from 'zustand';
import { useServices } from '../servicesContext';

/** The window's one text prompt and one confirmation, asked through its dialogs service. */
export function PromptHost() {
  const { dialogs } = useServices();
  const prompt = useStore(dialogs.store, (s) => s.prompt);
  const confirm = useStore(dialogs.store, (s) => s.confirm);
  return (
    <>
      <TextPrompt prompt={prompt} onSubmit={dialogs.submit} onCancel={dialogs.cancel} />
      <ConfirmPrompt
        confirm={confirm}
        onAccept={dialogs.accept}
        onAlternative={dialogs.alternate}
        onCancel={dialogs.cancel}
      />
    </>
  );
}
