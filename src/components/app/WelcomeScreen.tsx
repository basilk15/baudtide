import { useEffect, useId, useState } from 'react';
import { Activity, ChevronRight, FolderOpen, Pause, Play, Radio, Usb } from 'lucide-react';
import './home-screen.css';
import { useDocumentVisible } from '../../hooks/useDocumentVisible';
import { useReducedMotion } from '../../hooks/useReducedMotion';

type WelcomeScreenProps = { nativeEnabled: boolean; onConnect: () => void; onExplore: () => void; onBrowseExamples?: () => void };

type ChartPoint = { x: number; y: number };

const chartWidth = 800;
const chartHeight = 240;
const sampleCount = 81;
const frameMs = 100;
const durationSeconds = 20;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

/** A deterministic, shifting signal is clearer than a motionless empty-state chart. */
function makeTelemetryPoints(frame: number, channel: 'primary' | 'secondary') {
  return Array.from({ length: sampleCount }, (_, index) => {
    const progress = index / (sampleCount - 1);
    const sample = frame * frameMs / 1000 + progress * durationSeconds;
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
      x: progress * chartWidth,
      y: (1 - value) * chartHeight,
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

function voltage(point: ChartPoint) {
  return `${((1 - point.y / chartHeight) * 3).toFixed(2)} V`;
}

function SignalPreview() {
  const [signalFrame, setSignalFrame] = useState(0);
  const fillId = useId();
  const [paused, setPaused] = useState(false);
  const documentVisible = useDocumentVisible();
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!documentVisible || reducedMotion || paused) return;
    const timer = window.setInterval(() => setSignalFrame((frame) => frame + 1), frameMs);
    return () => window.clearInterval(timer);
  }, [documentVisible, reducedMotion, paused]);

  const primaryPoints = makeTelemetryPoints(signalFrame, 'primary');
  const secondaryPoints = makeTelemetryPoints(signalFrame, 'secondary');
  const primaryPath = smoothPath(primaryPoints);
  const secondaryPath = smoothPath(secondaryPoints);
  const playbackLabel = paused ? 'Resume signal preview' : 'Pause signal preview';

  return <figure className="bt-home-console">
    <figcaption className="bt-home-console-header">
      <Activity size={20} aria-hidden="true" /> Signal preview
      <small>Simulated data</small>
      {!reducedMotion && <button type="button" className="sd-icon-control" onClick={() => setPaused(!paused)}
        aria-label={playbackLabel} title={playbackLabel}>
        {paused ? <Play size={17} /> : <Pause size={17} />}
      </button>}
    </figcaption>
    <div className="bt-home-chart" aria-hidden="true">
      <div className="bt-home-volts">{[3, 2, 1, 0].map(value => <span key={value}>{value} V</span>)}</div>
      <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="none" focusable="false">
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="var(--color-accent)" stopOpacity=".18" />
            <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path className="bt-home-grid" d="M0 0H800M0 80H800M0 160H800M0 240H800M0 0V240M100 0V240M200 0V240M300 0V240M400 0V240M500 0V240M600 0V240M700 0V240M800 0V240" />
        <path fill={`url(#${fillId})`} d={`${primaryPath} L${chartWidth} ${chartHeight} H0 Z`} />
        <path className="bt-home-trace-secondary" d={secondaryPath} />
        <path className="bt-home-trace-primary" d={primaryPath} />
      </svg>
      <div className="bt-home-time">{[-20, -15, -10, -5, 0].map(time => <span key={time}>{time} s</span>)}</div>
    </div>
    <div className="bt-home-console-footer">
      <span>Channel A <b>{voltage(primaryPoints[sampleCount - 1])}</b></span>
      <span>Channel B <b>{voltage(secondaryPoints[sampleCount - 1])}</b></span>
    </div>
  </figure>;
}

/** The first-run surface; connection setup itself stays in the shared dialog. */
export function WelcomeScreen({ nativeEnabled, onConnect, onExplore, onBrowseExamples }: WelcomeScreenProps) {
  return <section className="bt-home" aria-labelledby="welcome-title">
    <header className="bt-home-heading">
      <div>
        <h1 id="welcome-title" className="bt-home-title">Serial workbench</h1>
        <p>{nativeEnabled
          ? 'Monitor live output, plot telemetry, and review captures.'
          : 'Try the terminal here. Connect hardware in the desktop app.'}</p>
      </div>
      <button className="sd-primary-button" type="button" onClick={onConnect}>
        <Radio size={18} aria-hidden="true" /> {nativeEnabled ? 'Connect a device' : 'Try terminal setup'}
      </button>
    </header>

    <SignalPreview />

    <div className="bt-home-actions">
      <button type="button" onClick={onExplore}>
        <Usb size={20} aria-hidden="true" /> Browse available ports <ChevronRight size={18} aria-hidden="true" />
      </button>
      {nativeEnabled && onBrowseExamples && <button type="button" onClick={onBrowseExamples}>
        <FolderOpen size={20} aria-hidden="true" /> Browse example captures <ChevronRight size={18} aria-hidden="true" />
      </button>}
    </div>
  </section>;
}
