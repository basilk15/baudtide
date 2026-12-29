import { lazy, Suspense, type ComponentType } from 'react';

// Scope loading and failures to this screen. Terminals stay mounted and keep
// receiving data even if a secondary screen cannot be loaded.
export function lazyScreen<Props extends object>(name: string, load: () => Promise<ComponentType<Props>>) {
  const Screen = lazy(async () => {
    try {
      return { default: await load() };
    } catch (error) {
      console.error(`Failed to load ${name}`, error);
      return { default: () => <p role="alert">{name} could not load. Restart BaudTide when your sessions are finished.</p> };
    }
  });
  return function DeferredScreen(props: Props) {
    return <Suspense fallback={<p role="status">Loading {name}…</p>}>
      <Screen {...props} />
    </Suspense>;
  };
}
