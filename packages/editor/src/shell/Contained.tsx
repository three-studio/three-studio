import { Component, type ReactNode } from 'react';
import type { ConsoleService, Contribution } from '../services/console';
import { useServices } from '../servicesContext';

interface BoundaryProps {
  readonly console: ConsoleService;
  readonly contribution: Contribution;
  readonly fallback: ReactNode;
  readonly children: ReactNode;
}

/** React catches a render's throw in a class only. */
class Boundary extends Component<BoundaryProps, { readonly failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    this.props.console.fault(this.props.contribution, error);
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
 */
export function Contained({
  contribution,
  fallback = null,
  children,
}: {
  contribution: Contribution;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const { console } = useServices();
  return (
    <Boundary console={console} contribution={contribution} fallback={fallback}>
      {children}
    </Boundary>
  );
}
