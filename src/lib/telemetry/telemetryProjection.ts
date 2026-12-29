import type { TelemetrySample } from './telemetry';

type Projection = {
  sourceId: string;
  fieldKeys: ReadonlyMap<string, string>;
  alignment: 'elapsed' | 'clock';
  startMs: number;
  epochMs: number;
  endMs?: number;
};

type ProjectedSample = TelemetrySample & { readonly timestampMs: number };

type CachedReading = {
  timestampMs: number;
  mapping: string;
  projected: ProjectedSample;
};

/** Reuse plotting metadata for immutable readings; retain every reading/value. */
export class TelemetryProjectionCache {
  private readonly readings = new WeakMap<TelemetrySample, CachedReading>();

  project(samples: readonly TelemetrySample[], options: Projection): TelemetrySample[] {
    const mapping = JSON.stringify([options.sourceId, [...options.fieldKeys]]);
    const output: ProjectedSample[] = [];
    let ordered = true;
    let lastTime = -Infinity;
    let lastTimestamp = '';
    for (const sample of samples) {
      const previous = this.readings.get(sample);
      const timestampMs = previous?.timestampMs ?? Date.parse(sample.timestamp);
      if (timestampMs > (options.endMs ?? Infinity)) continue;
      const alignedMs = options.alignment === 'elapsed'
        ? options.epochMs + Math.max(0, timestampMs - options.startMs) : timestampMs;
      // Native reads often contain hundreds of records sharing one timestamp.
      if (alignedMs < lastTime) ordered = false;
      const reusable = previous?.mapping === mapping ? previous.projected : undefined;
      if (alignedMs !== lastTime) {
        lastTime = alignedMs;
        lastTimestamp = reusable?.timestampMs === alignedMs ? reusable.timestamp : new Date(alignedMs).toISOString();
      }
      if (reusable?.timestampMs === alignedMs) {
        output.push(reusable);
        continue;
      }
      const values = reusable?.values ?? Object.freeze(Object.fromEntries(
        Object.entries(sample.values).flatMap(([key, value]) => {
          const chartKey = options.fieldKeys.get(key);
          return chartKey ? [[chartKey, value]] : [];
        }),
      ));
      const projected = Object.freeze({
        ...sample, id: reusable?.id ?? `${options.sourceId}:${sample.id}`,
        timestamp: lastTimestamp, timestampMs: alignedMs, values,
      });
      if (previous && reusable) previous.projected = projected;
      else this.readings.set(sample, { timestampMs, mapping, projected });
      output.push(projected);
    }
    // Stable sort only when a source clock actually moves backwards.
    if (!ordered) output.sort((a, b) => a.timestampMs - b.timestampMs);
    return output;
  }
}
