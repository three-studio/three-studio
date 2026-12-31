import { Component, type ReactNode } from 'react';
import type { ConsoleService, Contribution } from '../services/console';
import { useServices } from '../servicesContext';

interface BoundaryProps {
  readonly console: ConsoleService;
  readonly contribution: Contribution;
  readonly fallback: ReactNode;
  readonly onFault?: (() => void) | undefined;
  readonly children: ReactNode;
}

/** React catches a render's throw in a class only. Used through `Contained`; exported for its test, which has no DOM to throw in. */
export class Boundary extends Component<BoundaryProps, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    this.props.console.fault(this.props.contribution, error);
    this.props.onFault?.();
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * A contribution's component, contained: what it renders, or `fallback` — by
 * default nothing — once it threw, which is said once in the Console.
 *
 * Around each item rather than each bar: React unmounts everything up to the
 * nearest boundary, and the nearest one used to be the whole toolbar's.
 *
 * @param onFault What else a throw asks for, once it is said.
 */
export function Contained({
  contribution,
  fallback = null,
  onFault,
  children,
}: {
  contribution: Contribution;
  fallback?: ReactNode;
  onFault?: () => void;
  children: ReactNode;
}) {
  const { console } = useServices();
  return (
    <Boundary console={console} contribution={contribution} fallback={fallback} onFault={onFault}>
      {children}
    </Boundary>
  );
}
