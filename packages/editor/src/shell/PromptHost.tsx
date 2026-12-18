import { useDialogStore } from '../state/dialogStore';
import { ConfirmPrompt, TextPrompt } from '@three-studio/ui';

/** The editor's one text prompt and one confirmation, asked through `askForText` and `askToConfirm`. */
export function PromptHost() {
  const prompt = useDialogStore((s) => s.prompt);
  const confirm = useDialogStore((s) => s.confirm);
  const submit = useDialogStore((s) => s.submit);
  const accept = useDialogStore((s) => s.accept);
  const cancel = useDialogStore((s) => s.cancel);
  return (
    <>
      <TextPrompt prompt={prompt} onSubmit={submit} onCancel={cancel} />
      <ConfirmPrompt confirm={confirm} onAccept={accept} onCancel={cancel} />
    </>
  );
}
