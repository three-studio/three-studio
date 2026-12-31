import { SCRIPT_CHANNELS } from '@three-studio/scripting/host-api';
import { describe, expect, it } from 'vitest';
import { testChannels } from '../../../packages/host-api/test/everyChannel';
import type { Visit } from '../../../packages/host-api/test/samples';

function eachCall(visit: Visit): void {
  visit(SCRIPT_CHANNELS.build, { args: [], reply: { code: 'var bundle;', errors: [], warnings: ['w'] } });
  visit(SCRIPT_CHANNELS.create, { args: ['Player', ''], reply: 'assets/scripts/Player.ts' });
  visit(SCRIPT_CHANNELS.writeTypings, { args: ['declare module "x" {}'], reply: undefined });
}

describe("each of the scripts' channels", () => {
  it('has a call here', () => {
    const called: string[] = [];
    eachCall((channel) => called.push(channel.name));
    expect(called).toEqual(Object.values(SCRIPT_CHANNELS).map(({ name }) => name));
  });

  testChannels(eachCall);
});
