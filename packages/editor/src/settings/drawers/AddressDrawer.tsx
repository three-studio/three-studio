import { Field } from '@three-studio/ui';
import { useStore } from 'zustand';
import { devices } from '../../services/devices';
import { useServices } from '../../servicesContext';
import { addressOptions } from '../../shell/deviceView';
import type { DrawerProps } from '../drawer';
import { INPUT } from '../DerivedRow';

/**
 * `devices.address`: the popover's picker, on the Devices page. A drawer
 * because its choices are the addresses the running server lists, read live,
 * which no field knows; `''` is the server's own choice.
 */
export function AddressDrawer({ value, onChange, problem }: DrawerProps<string>) {
  const status = useStore(devices.of(useServices()).store, (s) => s.status);
  return (
    <Field label="Address" hint="What the link and its code are made of. Automatic puts the Wi-Fi first.">
      <select value={value} onChange={(event) => onChange(event.target.value)} className={INPUT}>
        {addressOptions(status, value === '' ? null : value).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {problem !== null && <p className="mt-1 text-2xs text-error">{problem}</p>}
    </Field>
  );
}
