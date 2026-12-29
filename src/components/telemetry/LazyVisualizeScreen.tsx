import { lazy, Suspense, type ComponentProps } from 'react';

// Keep these styles ahead of the app's theme overrides, even on first visit.
import './telemetry-charts.css';
import './visualize-screen.css';
import './comparison-report.css';
import './comparison-history.css';
import './comparison-presets.css';
import './comparison-checks.css';
import './capture-event-timeline.css';
import './telemetry-decoder-panel.css';
import './telemetry-analysis-workspace.css';

const Screen = lazy<typeof import('./VisualizeScreen').VisualizeScreen>(async () => {
  try {
    const { VisualizeScreen } = await import('./VisualizeScreen');
    return { default: VisualizeScreen };
  } catch (error) {
    // A missing chunk must not unmount live terminals or interrupt recording.
    console.error('Failed to load Visualize', error);
    return { default: () => <p role="alert">Visualize could not load. Restart BaudTide when your sessions are finished.</p> };
  }
});

export function LazyVisualizeScreen(props: ComponentProps<typeof Screen>) {
  return <Suspense fallback={<p role="status">Loading telemetry…</p>}>
    <Screen {...props} />
  </Suspense>;
}
