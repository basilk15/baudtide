import { useEffect, useState } from 'react';
import { Activity, FolderOpen, Radio } from 'lucide-react';
import './home-screen.css';
import { useDocumentVisible } from '../../hooks/useDocumentVisible';
import { useReducedMotion } from '../../hooks/useReducedMotion';

type WelcomeScreenProps = { nativeEnabled: boolean; onConnect: () => void; onExplore: () => void; onBrowseExamples?: () => void };

type ChartPoint = { x: number; y: number };

const chartBounds = { left: 24, right: 656, top: 16, bottom: 292 };
const sampleCount = 40;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

/** A deterministic, shifting signal is clearer than a motionless empty-state chart. */
function makeTelemetryPoints(frame: number, channel: 'primary' | 'secondary') {
  return Array.from({ length: sampleCount }, (_, index) => {
    const progress = index / (sampleCount - 1);
    const sample = frame * 0.31 + index * 0.42;
    const primary = .52
      + .155 * Math.sin(sample * 1.16)
      + .11 * Math.sin(sample * .43 + 1.2)
      + .053 * Math.sin(sample * 2.37 - .5)
      + .021 * Math.sin(sample * 4.7);
    const secondary = .46
      + .09 * Math.sin(sample * .67 + .85)
      + .046 * Math.sin(sample * 1.47 - .2)
      + .018 * Math.sin(sample * 3.08 + .5);
    const value = clamp(channel === 'primary' ? primary : secondary, .09, .91);
    return {
      x: chartBounds.left + progress * (chartBounds.right - chartBounds.left),
      y: chartBounds.bottom - value * (chartBounds.bottom - chartBounds.top),
    };
  });
}

function smoothPath(points: ChartPoint[]) {
  if (!points.length) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const previous = points[index - 1] ?? points[index];
    const current = points[index];
    const next = points[index + 1];
    const afterNext = points[index + 2] ?? next;
    const controlOneX = current.x + (next.x - previous.x) / 6;
    const controlOneY = current.y + (next.y - previous.y) / 6;
    const controlTwoX = next.x - (afterNext.x - current.x) / 6;
    const controlTwoY = next.y - (afterNext.y - current.y) / 6;
    path += ` C ${controlOneX} ${controlOneY}, ${controlTwoX} ${controlTwoY}, ${next.x} ${next.y}`;
  }
  return path;
}

/** The first-run surface; connection setup itself stays in the shared dialog. */
export function WelcomeScreen({ nativeEnabled, onConnect, onExplore, onBrowseExamples }: WelcomeScreenProps) {
  const [signalFrame, setSignalFrame] = useState(0);
  const documentVisible = useDocumentVisible();
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!documentVisible || reducedMotion) return;
    const timer = window.setInterval(() => setSignalFrame((frame) => frame + 1), 650);
    return () => window.clearInterval(timer);
  }, [documentVisible, reducedMotion]);

  const primaryPoints = makeTelemetryPoints(signalFrame, 'primary');
  const secondaryPoints = makeTelemetryPoints(signalFrame, 'secondary');
  const primaryPath = smoothPath(primaryPoints);
  const secondaryPath = smoothPath(secondaryPoints);
  const lastPrimaryPoint = primaryPoints[primaryPoints.length - 1];
  return <section className="bt-home" aria-labelledby="welcome-title">
    <div className="bt-home-copy">
      <h1 id="welcome-title" className="bt-home-title">Your serial workbench</h1>
      <p className="bt-home-intro">Read live serial output, plot telemetry, and review local captures from your bench.</p>
      {!nativeEnabled && <p className="bt-home-runtime">Open the desktop app to connect hardware. In this browser preview, you can try the terminal setup.</p>}
      <div className="bt-home-actions">
        <button className="sd-primary-button" type="button" onClick={onConnect}>
          <Radio size={18} aria-hidden="true" /> {nativeEnabled ? 'Connect a device' : 'Try terminal setup'}
        </button>
        <button className="sd-secondary-button" type="button" onClick={onExplore}>Browse available ports</button>
      </div>
      {nativeEnabled && onBrowseExamples && <button className="bt-home-examples" type="button" onClick={onBrowseExamples}>
        <FolderOpen size={16} aria-hidden="true" /> Browse example captures
      </button>}
    </div>

    <figure className="bt-home-console">
      <figcaption className="bt-home-console-header">
        <span><Activity size={18} aria-hidden="true" /> Signal preview</span>
        <small>Simulated data</small>
      </figcaption>
      <div className="bt-home-chart" aria-hidden="true">
        <svg viewBox="0 0 680 314" focusable="false">
          <path className="bt-home-grid" d="M24 38H656M24 100H656M24 162H656M24 224H656M24 286H656M104 16V292M224 16V292M344 16V292M464 16V292M584 16V292" />
          <path className="bt-home-trace-secondary" d={secondaryPath} />
          <path className="bt-home-trace-primary" d={primaryPath} />
          <circle className="bt-home-trace-point" cx={lastPrimaryPoint.x} cy={lastPrimaryPoint.y} r="6" />
        </svg>
      </div>
      <div className="bt-home-console-footer"><span>Channel A</span><span>Channel B</span></div>
    </figure>
  </section>;
}
