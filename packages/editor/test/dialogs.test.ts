import { describe, expect, it } from 'vitest';
import { createDialogsService } from '../src/services/dialogs';

/*
 * The window's one text prompt and one confirmation. A second request replaces
 * the first rather than stacking dialogs, and the first is answered as if
 * cancelled: whoever asked it is not left waiting on a dialog nobody can see.
 */

describe('the dialogs', () => {
  it('answers a prompt with what was submitted, and a confirmation with yes', async () => {
    const dialogs = createDialogsService();

    const name = dialogs.askForText({ title: 'New Folder' });
    dialogs.submit('Props');
    const sure = dialogs.askToConfirm({ title: 'Delete "Props"?', message: 'It is empty.' });
    dialogs.accept();

    expect(await name).toBe('Props');
    expect(await sure).toBe(true);
    expect(dialogs.store.getState()).toEqual({ prompt: null, confirm: null });
  });

  it('answers both with nothing when cancelled', async () => {
    const dialogs = createDialogsService();

    const name = dialogs.askForText({ title: 'New Folder' });
    const sure = dialogs.askToConfirm({ title: 'Delete "Props"?', message: 'It is empty.' });
    dialogs.cancel();

    expect(await name).toBeNull();
    expect(await sure).toBe(false);
  });

  it('resolves a first prompt with null when a second replaces it', async () => {
    const dialogs = createDialogsService();

    const first = dialogs.askForText({ title: 'Save Layout' });
    const second = dialogs.askForText({ title: 'New Script' });

    expect(await first).toBeNull();
    expect(dialogs.store.getState().prompt?.title).toBe('New Script');
    dialogs.submit('Player');
    expect(await second).toBe('Player');
  });

  it('answers a first confirmation no when a second replaces it', async () => {
    const dialogs = createDialogsService();

    const first = dialogs.askToConfirm({ title: 'Delete "A"?', message: '' });
    void dialogs.askToConfirm({ title: 'Delete "B"?', message: '' });

    expect(await first).toBe(false);
    expect(dialogs.store.getState().confirm?.title).toBe('Delete "B"?');
  });

  it('asks to save with Save, Don\'t Save and Cancel, and hears each', async () => {
    const dialogs = createDialogsService();
    const question = { title: 'Save changes to "Main"?', message: 'Opening "Boss" discards them otherwise.' };

    const saved = dialogs.askToSave(question);
    expect(dialogs.store.getState().confirm).toMatchObject({
      ...question,
      confirmLabel: 'Save',
      alternative: { label: "Don't Save" },
    });
    dialogs.accept();
    const discarded = dialogs.askToSave(question);
    dialogs.alternate();
    const cancelled = dialogs.askToSave(question);
    dialogs.cancel();

    expect([await saved, await discarded, await cancelled]).toEqual(['save', 'discard', 'cancel']);
    expect(dialogs.store.getState().confirm).toBeNull();
  });

  it('answers a question about saving with Cancel when a second replaces it', async () => {
    const dialogs = createDialogsService();

    const first = dialogs.askToSave({ title: 'Save changes to "A"?', message: '' });
    void dialogs.askToConfirm({ title: 'Delete "B"?', message: '' });

    expect(await first).toBe('cancel');
    expect(dialogs.store.getState().confirm?.title).toBe('Delete "B"?');
  });
});
