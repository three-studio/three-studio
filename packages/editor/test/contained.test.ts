import { describe, expect, it } from 'vitest';
import { createConsoleService } from '../src/services/console';
import { contained } from '../src/services/contained';
import { captureConsole } from './services';

/*
 * A contribution's code, contained where the kernel calls it: its answer, or a
 * fallback once it throws, said once in the Console by kind and id.
 */

describe('contained', () => {
  it('answers the call, saying nothing, while it does not throw', () => {
    const service = createConsoleService();
    const lines = captureConsole(service);
    expect(contained(service, { kind: 'command', id: 'probe.ok' }, () => 3, 0)).toBe(3);
    expect(lines()).toEqual([]);
  });

  it('answers its fallback when the call throws, said once in a line naming the contribution', () => {
    const service = createConsoleService();
    const lines = captureConsole(service);
    const probe = { kind: 'menu section', id: 'probe.broken' };
    const broken = (): number => {
      throw new Error('boom');
    };

    expect(contained(service, probe, broken, -1)).toBe(-1);
    expect(contained(service, probe, broken, -2)).toBe(-2);

    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain('The menu section probe.broken threw');
    expect(lines()[0]).toContain('boom');
  });

  it('says each contribution once, apart from the others', () => {
    const service = createConsoleService();
    const lines = captureConsole(service);
    service.fault({ kind: 'helper', id: 'sample.beacon' }, new Error('one'));
    service.fault({ kind: 'helper', id: 'sample.eye' }, new Error('two'));
    service.fault({ kind: 'command', id: 'sample.beacon' }, new Error('three'));
    service.fault({ kind: 'helper', id: 'sample.beacon' }, new Error('again'));

    expect(lines().map((line) => line.split(' threw')[0])).toEqual([
      'The helper sample.beacon',
      'The helper sample.eye',
      'The command sample.beacon',
    ]);
  });
});
