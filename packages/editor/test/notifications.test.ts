import { describe, expect, it } from 'vitest';
import { createNotificationsService } from '../src/services/notifications';

/*
 * The window's toasts. The stack holds five, the newest last: twenty toasts is
 * a log, and there is a Console for that.
 *
 * One toast at a time for one subject. A failed Play pressed again, or a gesture
 * refused at each try, says the same thing twice: stacked, the copies say
 * nothing more than one and push everything else off the five the stack holds.
 * The second replaces the first where it stands — unless the person has closed
 * it, and then it is a new toast, since updating one nobody can see says
 * nothing at all.
 */

const titles = (service: ReturnType<typeof createNotificationsService>) =>
  service.store.getState().toasts.map((toast) => toast.title);

describe('the toasts', () => {
  it('keeps the newest five', () => {
    const notifications = createNotificationsService();

    for (let i = 1; i <= 7; i += 1) notifications.push({ kind: 'info', title: `${i}` });

    expect(titles(notifications)).toEqual(['3', '4', '5', '6', '7']);
  });

  it('turns a running task into its result in place, its countdown starting then', async () => {
    const notifications = createNotificationsService();
    const id = notifications.push({ kind: 'progress', title: 'Packaging…', progress: 0 });
    const started = notifications.store.getState().toasts[0]?.createdAt ?? Number.NaN;
    await new Promise((resolve) => setTimeout(resolve, 5));

    notifications.update(id, { kind: 'success', title: 'Packaged', progress: undefined });

    const [toast] = notifications.store.getState().toasts;
    expect(toast).toMatchObject({ id, kind: 'success', title: 'Packaged' });
    expect(toast?.createdAt).toBeGreaterThan(started);
  });

  it('belongs to its window: two windows share no toast', () => {
    const one = createNotificationsService();
    const other = createNotificationsService();

    one.push({ kind: 'info', title: 'Saved' });

    expect(titles(one)).toEqual(['Saved']);
    expect(titles(other)).toEqual([]);
  });
});

describe('one toast at a time for one subject', () => {
  it('shows its toast', () => {
    const notifications = createNotificationsService();

    notifications.slot().show({ kind: 'error', title: 'The game could not start' });

    expect(titles(notifications)).toEqual(['The game could not start']);
  });

  it('replaces its toast where it stands while it is up', () => {
    const notifications = createNotificationsService();
    const slot = notifications.slot();
    slot.show({ kind: 'error', title: 'Scripts did not compile' });
    const first = notifications.store.getState().toasts[0]?.id;

    slot.show({ kind: 'error', title: 'The game could not start' });

    expect(notifications.store.getState().toasts.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: first, title: 'The game could not start' },
    ]);
  });

  it('takes its toast away', () => {
    const notifications = createNotificationsService();
    const slot = notifications.slot();
    slot.show({ kind: 'error', title: 'Scripts did not compile' });

    slot.dismiss();

    expect(titles(notifications)).toEqual([]);
  });

  it('shows a new toast once the person has closed it, or Clear all has', () => {
    const notifications = createNotificationsService();
    const slot = notifications.slot();
    slot.show({ kind: 'error', title: 'Scripts did not compile' });
    const closed = notifications.store.getState().toasts[0]?.id ?? '';
    notifications.dismiss(closed);

    slot.show({ kind: 'error', title: 'Scripts did not compile' });

    expect(notifications.store.getState().toasts.map((toast) => toast.id)).not.toContain(closed);
    expect(titles(notifications)).toEqual(['Scripts did not compile']);

    notifications.clear();
    slot.show({ kind: 'error', title: 'Scripts did not compile' });

    expect(titles(notifications)).toEqual(['Scripts did not compile']);
  });

  it('leaves the toasts of another subject alone', () => {
    const notifications = createNotificationsService();
    const play = notifications.slot();
    const lock = notifications.slot();
    play.show({ kind: 'error', title: 'Scripts did not compile' });
    lock.show({ kind: 'warning', title: 'Stop the game to edit the scene' });

    play.show({ kind: 'error', title: 'The game could not start' });
    lock.dismiss();

    expect(titles(notifications)).toEqual(['The game could not start']);
  });
});
