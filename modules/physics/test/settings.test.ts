import { noOverrides } from '@three-studio/core';
import { physicsLayers } from '@three-studio/physics/core';
import { createElement, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RegistriesContext } from '../../../packages/editor/src/registriesContext';
import { ServicesContext } from '../../../packages/editor/src/servicesContext';
import { draftOf } from '../../../packages/editor/src/settings/draft';
import { settingsPages } from '../../../packages/editor/src/settings/pages';
import { Contained } from '../../../packages/editor/src/shell/Contained';
import { SettingsPageBody, settingRow } from '../../../packages/editor/src/shell/SettingsDialog';
import { testServices } from '../../../packages/editor/test/services';
import { windowRegistries } from './windowRegistries';

const registries = windowRegistries();
const services = testServices({ registries });
const fresh = () => draftOf({ project: noOverrides(), application: noOverrides() });
const nothing = () => undefined;

function physicsPage() {
  const page = settingsPages(registries).find(({ label }) => label === 'Physics');
  if (page === undefined) throw new Error('no Physics page');
  return page;
}

describe('the Physics page of Project Settings', () => {
  it('is the gravity, then the collision layers and their drawer', () => {
    expect(physicsPage().rows.map((row) => (row.kind === 'section' ? `§ ${row.title}` : `${row.setting.id}${row.drawer ? ' (drawer)' : ''}`))).toEqual([
      '§ Simulation',
      'physics.gravity',
      '§ Collision',
      'physics.layers (drawer)',
    ]);
  });

  it('draws the gravity as a row, and the layers as the matrix of who meets whom', () => {
    const body = createElement(SettingsPageBody, { page: physicsPage(), draft: fresh(), put: nothing });
    const drawn = renderToStaticMarkup(
      createElement(RegistriesContext.Provider, { value: registries }, createElement(ServicesContext.Provider, { value: services }, body)),
    );

    for (const text of ['Gravity', 'Simulation', 'Collision matrix', 'Default']) expect(drawn).toContain(text);
  });

  it('contains the layers’ drawer, with nothing to fall back on: a list has no row of its own', () => {
    const row = physicsPage().rows.find((candidate) => candidate.kind === 'setting' && candidate.setting === physicsLayers);
    const element = row && settingRow(row, fresh(), nothing);

    if (!isValidElement(element)) throw new Error('no element');
    expect(element.type).toBe(Contained);
    expect(element.props).toMatchObject({ contribution: { kind: 'setting drawer', id: 'physics.layers' }, fallback: null });
  });

  it('names the layer, and what of it, a refusal is about', () => {
    const draft = fresh().put(physicsLayers, [{ id: 'default', name: 'Default', ignores: [] }, { id: 'x', name: 3, ignores: [] }]);
    expect(draft.problem(physicsLayers)).toMatch(/^\[1\]\.name: /);
  });
});
