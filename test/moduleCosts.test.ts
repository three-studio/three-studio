import { fixedId, type EntityId } from '@three-studio/core';
import type { RuntimeRegistries, SubsystemDefinition } from '@three-studio/runtime';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { standInForTheBrowser, takeTheBrowserBack } from '../packages/runtime/test/worldRig';
import { base } from './bench/features/base';
import { everythingMeasured, registriesAlone } from './bench/measured';
import type { ModuleBench } from './bench/moduleBench';
import { costOf, LINEAR, NOTHING, removalGrowth, type ModuleCost } from './bench/moduleCost';
import { bench as probe } from './probe/bench';
import { activate as activateProbeCore } from './probe/core';
import { activate as activateProbeRuntime } from './probe/runtime';
import * as samples from './samples/core';

/*
 * What each module costs a game, measured alone: the kernel, the module and
 * those it declares, on one base scene (`bench/`). At rest it costs nothing;
 * at work, no more than its bench says; once its entities are destroyed, it has
 * given everything back, in a time that grows as they do. What the machine
 * changes — time, weight, GPU memory — is the performance harness's to read.
 */

// A second or two each here, and several times that on a busy machine.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

beforeAll(standInForTheBrowser);
afterAll(takeTheBrowserBack);

/**
 * Bytes of heap a round may leave: twice what tables growing and code compiling
 * made the readings move. One small object left by each of its units is more.
 */
const FLAT = 20_000;

const measured = await everythingMeasured();

describe('the measure', () => {
  const boxes: ModuleBench = {
    unit: () => samples.boxEntity(),
    count: { node: 100, app: 0 },
    settleFrames: 1,
    bytesPerFrame: 0,
  };
  /** A module made of a box and of this subsystem, which is handed every one. */
  const registriesWith = (create: SubsystemDefinition['create']): RuntimeRegistries => {
    const registries = registriesAlone(base.id, measured);
    registries.components.register(samples.boxType);
    registries.subsystems.register({ id: fixedId('subsystem', 'test.made-up'), order: 100, mounts: ['sample.box'], create });
    return registries;
  };
  const costOfSubsystem = (create: SubsystemDefinition['create'], held?: () => number): Promise<ModuleCost> =>
    costOf(registriesWith(create), { ...boxes, ...(held && { held }) });

  it('finds nothing in a quiet module', async () => {
    const kept = new Set<object>();
    const cost = await costOfSubsystem(
      () => ({
        mount: (_, component) => void kept.add(component),
        unmount: (_, component) => void kept.delete(component),
        update() {},
        dispose() {},
      }),
      () => kept.size,
    );
    expect(cost.atRest).toBeLessThan(NOTHING);
    expect(cost.keptByRound).toBeLessThan(FLAT);
    expect(cost.held.after).toBe(cost.held.before);
  });

  it('finds an object made every frame', async () => {
    let last: object | null = null;
    const cost = await costOfSubsystem(() => ({
      update: (delta) => void (last = { delta }),
      dispose: () => void (last = null),
    }));
    expect(last).toBeNull();
    expect(cost.atRest).toBeGreaterThan(NOTHING);
  });

  it('finds what a module keeps of what it is asked to give back', async () => {
    const kept: object[] = [];
    const cost = await costOfSubsystem(
      () => ({ mount: (_, component) => void kept.push(component), dispose() {} }),
      () => kept.length,
    );
    expect(cost.keptByRound).toBeGreaterThan(FLAT);
    expect(cost.held.after).toBeGreaterThan(cost.held.before);
  });

  it('finds a removal that walks all the others', async () => {
    let kept: EntityId[] = [];
    const registries = registriesWith(() => ({
      mount: (entityId) => void kept.push(entityId),
      unmount: (entityId) => void (kept = kept.filter((other) => other !== entityId)),
      dispose() {},
    }));
    expect(await removalGrowth(registries, boxes)).toBeGreaterThan(LINEAR);
  });
});

describe('alone', () => {
  /** The base scene's own cost, the kernel's: what every other is compared with. */
  let kernel: ModuleCost;
  beforeAll(async () => {
    kernel = await costOf(registriesAlone(base.id, measured), base.bench);
  });

  for (const { id, bench } of measured) {
    if (bench === undefined) continue;

    describe(id, () => {
      let cost: ModuleCost;
      beforeAll(async () => {
        cost = await costOf(registriesAlone(id, measured), bench);
      });

      it('costs nothing at rest', () => {
        expect(cost.atRest - kernel.atRest).toBeLessThan(NOTHING);
        expect(cost.held.atRest).toBe(0);
      });

      it('allocates at work what its bench allows', () => {
        expect(cost.atWork - kernel.atRest).toBeLessThanOrEqual(bench.bytesPerFrame);
      });

      it('gives back all it was spawned with', () => {
        expect(cost.held.after).toBe(cost.held.before);
        expect(cost.keptByRound).toBeLessThan(FLAT);
      });

      it('is destroyed in linear time', async () => {
        expect(await removalGrowth(registriesAlone(id, measured), bench)).toBeLessThan(LINEAR);
      });
    });
  }

  // A module in all but its folder: what its measure file says is read as theirs are.
  it('the probe costs nothing at rest, what its bench says at work, and gives all of it back', async () => {
    const registries = registriesAlone(base.id, measured);
    activateProbeCore(registries);
    activateProbeRuntime(registries);
    const cost = await costOf(registries, probe);
    expect(cost.atRest - kernel.atRest).toBeLessThan(NOTHING);
    expect(cost.atWork - kernel.atRest).toBeLessThanOrEqual(probe.bytesPerFrame);
    expect(cost.held).toEqual({ atRest: 0, before: 0, after: 0 });
    expect(cost.keptByRound).toBeLessThan(FLAT);
  });
});
