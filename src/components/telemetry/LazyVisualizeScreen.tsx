import { lazyScreen } from '../app/lazyScreen';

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

export const LazyVisualizeScreen = lazyScreen('Visualize', async () => (await import('./VisualizeScreen')).VisualizeScreen);
