import type { Decoded } from '@three-studio/core';
import { expect, it } from 'vitest';
import type { Visit } from './samples';

/** What a decoder refused, each fault at its place. */
export function faults<T>(decoded: Decoded<T>): string[] {
  return decoded.ok ? [] : decoded.diagnostics.map((fault) => `${fault.path.join('.')}: ${fault.message}`);
}

const WRONG = Symbol('wrong');

/**
 * What holds of any channel's decoders, the kernel's or a feature's, on one
 * call of each, which `each` hands over: what the window sends and what the host
 * answers decode to themselves, and a value that is not one is refused where it
 * sits.
 */
export function testChannels(each: (visit: Visit) => void): void {
  it('decodes its sample\'s arguments and reply to themselves, as they cross', () => {
    each((channel, sample) => {
      expect(channel.args(structuredClone(sample.args)), channel.name).toEqual({ ok: true, value: sample.args });
      expect(channel.reply(structuredClone(sample.reply), []), channel.name).toEqual({ ok: true, value: sample.reply });
    });
  });

  it('refuses arguments of another count, and a first argument that is none, at its index', () => {
    each((channel, sample) => {
      const count = sample.args.length;
      expect(faults(channel.args([...sample.args, 'extra'])), channel.name).toContain(
        `: expected ${count} argument${count === 1 ? '' : 's'}, found ${count + 1}`,
      );
      if (count === 0) return;
      const [, ...rest] = sample.args;
      const refused = faults(channel.args([WRONG, ...rest]));
      expect(refused.length, channel.name).toBeGreaterThan(0);
      expect(refused.every((fault) => fault.startsWith('[0]')), `${channel.name}: ${refused.join('; ')}`).toBe(true);
    });
  });

  it('refuses a reply that is none', () => {
    each((channel) => {
      expect(faults(channel.reply(WRONG, [])).length, channel.name).toBe(1);
    });
  });
}
