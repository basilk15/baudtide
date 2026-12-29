import { describe, expect, it } from 'vitest';
import { hasRecordedCaptureTiming, telemetrySnapshotFromCapture, TelemetryLineParser, TelemetrySessionStore, Utf8LineAssembler } from './telemetry';
import type { SerialDataEvent } from '../serial/serial';

const encoder = new TextEncoder();

function event(sessionId: string, sequence: number, text: string): SerialDataEvent {
  return {
    sessionId,
    port: '/dev/test',
    sequence,
    timestamp: `2026-08-10T10:00:${String(sequence).padStart(2, '0')}.000Z`,
    text,
    bytes: [...encoder.encode(text)],
  };
}

describe('immutable telemetry snapshot reuse', () => {
  it('delivers every reading across many ring wraps while keeping the latest samples in order', () => {
    const store = new TelemetrySessionStore({ maxSamplesPerSession: 128 });
    const observed: number[] = [];
    store.subscribeRecords('fast', (record) => {
      if (record.type === 'sample') observed.push(record.sample.values.tick.value);
    });
    for (let batch = 0; batch < 40; batch++) {
      const text = Array.from({ length: 97 }, (_, i) => `{"tick":${batch * 97 + i}}\n`).join('');
      store.ingestOrderedSerialEvent('fast', { ...event('device', batch, text), bytes: encoder.encode(text) });
      const { samples, acceptedSampleCount } = store.getSnapshot('fast');
      expect(acceptedSampleCount).toBe((batch + 1) * 97);
      expect(samples.map((reading) => reading.values.tick.value)).toEqual(observed.slice(-128));
      expect(Object.isFrozen(samples[0].values.tick)).toBe(true);
    }
    expect(observed).toEqual(Array.from({ length: 3880 }, (_, i) => i));
  });

  it('reuses unchanged readings without changing prior snapshots as the ring advances', () => {
    const store = new TelemetrySessionStore({ maxSamplesPerSession: 2 });
    store.ingestOrderedSerialEvent('display', event('native', 1, 'temperature=19\ntemperature=20\n'));
    const first = store.getSnapshot('display');
    store.ingestOrderedSerialEvent('display', event('native', 2, 'temperature=21\n'));
    const second = store.getSnapshot('display');
    expect(second.samples[0]).toBe(first.samples[1]);
    expect(second.samples[0].values).toBe(first.samples[1].values);
    store.ingestOrderedSerialEvent('display', event('native', 3, 'temperature=22\n'));
    const third = store.getSnapshot('display');
    expect(third.samples[0]).toBe(second.samples[1]);
    expect(first.samples.map((sample) => sample.values.temperature.value)).toEqual([19, 20]);
    expect(second.samples.map((sample) => sample.values.temperature.value)).toEqual([20, 21]);
    expect(third.samples.map((sample) => sample.values.temperature.value)).toEqual([21, 22]);
  });

  it('protects shared readings from mutation by record observers', () => {
    const store = new TelemetrySessionStore();
    const mutations: boolean[] = [];
    store.subscribeRecords('display', (observation) => {
      if (observation.type !== 'sample') return;
      mutations.push(Reflect.set(observation.sample, 'timestamp', 'modified'));
      mutations.push(Reflect.set(observation.sample.values.temperature, 'value', 999));
    });
    store.ingestOrderedSerialEvent('display', event('native', 1, 'temperature=20\ntemperature=21\n'));
    expect(mutations).toEqual([false, false, false, false]);
    const sample = store.getSnapshot('display').samples[0];
    expect(sample.timestamp).toBe('2026-08-10T10:00:01.000Z');
    expect(sample.values.temperature.value).toBe(20);
    expect(Object.isFrozen(sample)).toBe(true);
    expect(Object.isFrozen(sample.values)).toBe(true);
  });
});

describe('Utf8LineAssembler', () => {
  it('preserves split UTF-8 characters and recognizes CR, LF, and split CRLF', () => {
    const assembler = new Utf8LineAssembler();
    const source = encoder.encode('µ=1\r\n温度=2\nthird=3\rfourth');
    const lines = [
      ...assembler.push(source.slice(0, 1)),
      ...assembler.push(source.slice(1, 5)),
      ...assembler.push(source.slice(5, 12)),
      ...assembler.push(source.slice(12)),
    ];

    expect(lines).toEqual(['µ=1', '温度=2', 'third=3']);
    expect(assembler.flushDecoder()).toEqual([]);
  });

  it('never retains an unbounded unterminated line', () => {
    const assembler = new Utf8LineAssembler({ maxLineLength: 5 });

    expect(assembler.push(encoder.encode('123456\nok\n'))).toEqual(['ok']);
    expect(assembler.takeDroppedLineCount()).toBe(1);
  });
});

describe('TelemetryLineParser', () => {
  const metadata = (sequence: number) => ({
    timestamp: `2026-08-10T10:00:${String(sequence).padStart(2, '0')}.000Z`,
    nativeSessionId: 'native-a',
    sequence,
  });

  it('requires repeated JSON evidence and flattens nested finite numeric leaves', () => {
    const parser = new TelemetryLineParser();
    const json = '{"sensor":{"voltage":3.3,"current":0.12},"label":"ESP32","valid":true}';

    expect(parser.pushLine(json, metadata(1))).toEqual([]);
    const accepted = parser.pushLine(json, metadata(2));

    expect(accepted).toHaveLength(2);
    expect(accepted[0].values).toEqual({
      'sensor.voltage': { value: 3.3 },
      'sensor.current': { value: 0.12 },
    });
    expect(parser.pushLine('{"sensor":{"voltage":"3.3"}}', metadata(3))).toEqual([]);
    expect(parser.pushLine('{not valid JSON}', metadata(4))).toEqual([]);
  });

  it('accepts prefixed JSON, numeric strings, typed units, and JSON batches', () => {
    const prefixedParser = new TelemetryLineParser();
    const prefixed = '11:25:59.085 RX {"temperature":"20.94 C","humidity":"43.05","voltage":3.315}';

    expect(prefixedParser.pushLine(prefixed, metadata(1))).toEqual([]);
    const prefixedAccepted = prefixedParser.pushLine(prefixed, metadata(2));
    expect(prefixedAccepted).toHaveLength(2);
    expect(prefixedAccepted[0].values).toEqual({
      temperature: { value: 20.94, unit: 'C' },
      humidity: { value: 43.05 },
      voltage: { value: 3.315 },
    });

    const typedParser = new TelemetryLineParser();
    const typed = '{"temperature":{"value":"20.94","unit":"°C"},"voltage":{"value":3.315,"units":"V"}}';
    typedParser.pushLine(typed, metadata(1));
    expect(typedParser.pushLine(typed, metadata(2))[0].values).toEqual({
      temperature: { value: 20.94, unit: '°C' },
      voltage: { value: 3.315, unit: 'V' },
    });

    const batchParser = new TelemetryLineParser();
    const batch = '{"data":[{"rpm":995},{"rpm":1004}]}';
    const firstBatchAccepted = batchParser.pushLine(batch, metadata(1));
    expect(firstBatchAccepted.map((record) => record.values.rpm.value)).toEqual([995, 1004]);
    const batchAccepted = batchParser.pushLine(batch, metadata(2));
    expect(batchAccepted.map((record) => record.values.rpm.value)).toEqual([995, 1004]);
  });

  it('parses named pairs with units but ignores solitary or non-finite values', () => {
    const parser = new TelemetryLineParser();
    const line = 'temperature=24.5 C humidity: 60 %';

    expect(parser.pushLine(line, metadata(1))).toEqual([]);
    expect(parser.pushLine('unrelated diagnostic 42', metadata(2))).toEqual([]);
    const accepted = parser.pushLine(line, metadata(3));

    expect(accepted).toHaveLength(2);
    expect(accepted[0].values).toEqual({
      temperature: { value: 24.5, unit: 'C' },
      humidity: { value: 60, unit: '%' },
    });
    expect(parser.pushLine('temperature=Infinity', metadata(4))).toEqual([]);
    expect(parser.pushLine('temperature=NaN', metadata(5))).toEqual([]);
  });

  it('requires a header and repeated numeric rows for CSV/TSV, including schema changes', () => {
    const parser = new TelemetryLineParser();

    expect(parser.pushLine('time,temp [C],humidity (%)', metadata(1))).toEqual([]);
    expect(parser.pushLine('1,20.5,"unterminated', metadata(2))).toEqual([]);
    expect(parser.pushLine('1,20.5,40', metadata(2))).toEqual([]);
    const csv = parser.pushLine('2,21.0,41', metadata(3));
    expect(csv).toHaveLength(2);
    expect(csv[0].format).toBe('csv');
    expect(csv[0].values).toEqual({
      time: { value: 1 },
      temp: { value: 20.5, unit: 'C' },
      humidity: { value: 40, unit: '%' },
    });

    expect(parser.pushLine('time\tpressure [hPa]\ttext', metadata(4))).toEqual([]);
    expect(parser.pushLine('3\t1013.2\tok', metadata(5))).toEqual([]);
    const tsv = parser.pushLine('4\t1013.4\tok', metadata(6));
    expect(tsv).toHaveLength(2);
    expect(tsv[0].format).toBe('tsv');
    expect(tsv[0].values).toEqual({ time: { value: 3 }, pressure: { value: 1013.2, unit: 'hPa' } });
  });

  it.each([['csv', ','], ['tsv', '\t']])('keeps scientific-notation readings under their %s channel names', (format, delimiter) => {
    const parser = new TelemetryLineParser();
    const rows = [
      ['ADC1 [V]', 'e3 (A)', '3.3V'],
      ['1e-3', '+2E-3', '-3.2e+1'],
      ['0.004', '0.005', '-12'],
      ['"5E-3"', '6e-3', '-1e1'],
    ];
    const readings = rows.flatMap((cells, index) => parser.pushLine(cells.join(delimiter), metadata(index + 1)));

    expect(readings.map((record) => record.format)).toEqual([format, format, format]);
    expect(readings.map((record) => record.values)).toEqual([
      { ADC1: { value: 0.001, unit: 'V' }, e3: { value: 0.002, unit: 'A' }, '3.3V': { value: -32 } },
      { ADC1: { value: 0.004, unit: 'V' }, e3: { value: 0.005, unit: 'A' }, '3.3V': { value: -12 } },
      { ADC1: { value: 0.005, unit: 'V' }, e3: { value: 0.006, unit: 'A' }, '3.3V': { value: -10 } },
    ]);
  });
});

describe('TelemetrySessionStore', () => {
  it('returns one cached immutable snapshot until a mutation invalidates it', () => {
    const store = new TelemetrySessionStore();
    const emptyBefore = store.getSnapshot('stable-ui-key');
    expect(store.getSnapshot('stable-ui-key')).toBe(emptyBefore);

    store.ingestOrderedSerialEvent('stable-ui-key', event('native-a', 1, 'temp=1\n'));
    const afterIngest = store.getSnapshot('stable-ui-key');
    expect(afterIngest).not.toBe(emptyBefore);
    expect(store.getSnapshot('stable-ui-key')).toBe(afterIngest);
    expect(Object.isFrozen(afterIngest)).toBe(true);
    expect(Object.isFrozen(afterIngest.samples)).toBe(true);
  });

  it('does not notify subscribers for chunks that have not completed a telemetry line', () => {
    const store = new TelemetrySessionStore();
    let subscriberCalls = 0;
    store.subscribe('stable-ui-key', () => { subscriberCalls += 1; });

    store.ingestOrderedSerialEvent('stable-ui-key', event('native-a', 1, 'temp='));
    expect(subscriberCalls).toBe(0);

    store.ingestOrderedSerialEvent('stable-ui-key', event('native-a', 2, '1\n'));
    expect(subscriberCalls).toBe(1);
  });

  it('contains subscriber failures and safely notifies an evicted session', () => {
    const store = new TelemetrySessionStore({ maxSessions: 1 });
    let healthySubscriberCalls = 0;
    store.subscribe('first', () => { throw new Error('observer failed'); });
    store.subscribe('first', () => { healthySubscriberCalls += 1; });

    expect(() => store.ingestOrderedSerialEvent('first', event('native-a', 1, 'temp=1\n'))).not.toThrow();
    const firstSnapshot = store.getSnapshot('first');
    expect(() => store.ingestOrderedSerialEvent('second', event('native-b', 1, 'temp=2\n'))).not.toThrow();

    expect(healthySubscriberCalls).toBe(2);
    expect(store.getSnapshot('first')).not.toBe(firstSnapshot);
    expect(store.getSnapshot('first').samples).toEqual([]);
  });

  it('uses the stable UI key, bounds samples, and marks a native-session reconnect gap', () => {
    const store = new TelemetrySessionStore({ maxSamplesPerSession: 2, maxGapsPerSession: 1, maxSessions: 2 });

    store.ingestOrderedSerialEvent('stable-ui-key', event('native-a', 1, 'temp=1\n'));
    store.ingestOrderedSerialEvent('stable-ui-key', event('native-a', 2, 'temp=2\n'));
    store.ingestOrderedSerialEvent('stable-ui-key', event('native-a', 3, 'temp=3\n'));
    store.ingestOrderedSerialEvent('stable-ui-key', event('native-b', 1, 'temp=4\n'));

    const snapshot = store.getSnapshot('stable-ui-key');
    expect(snapshot.samples.map((sample) => sample.values.temp.value)).toEqual([3, 4]);
    expect(snapshot.samples.map((sample) => sample.nativeSessionId)).toEqual(['native-a', 'native-b']);
    expect(snapshot.gaps).toEqual([expect.objectContaining({
      type: 'reconnect',
      previousNativeSessionId: 'native-a',
      nextNativeSessionId: 'native-b',
      nextSequence: 1,
    })]);
    expect(snapshot.acceptedSampleCount).toBe(4);
    expect(store.getSnapshot('another-stable-ui-key').samples).toEqual([]);
  });

  it('keeps chunked lines together and drops malformed values before buffering samples', () => {
    const store = new TelemetrySessionStore();

    store.ingestOrderedSerialEvent('ui-key', event('native-a', 1, '{"sensor":{"v":3'));
    store.ingestOrderedSerialEvent('ui-key', event('native-a', 2, '.3}}\n'));
    store.ingestOrderedSerialEvent('ui-key', event('native-a', 3, '{"sensor":{"v":3.4}}\n'));
    store.ingestOrderedSerialEvent('ui-key', event('native-a', 4, '{"sensor":{"v":"offline"}}\n'));

    const snapshot = store.getSnapshot('ui-key');
    expect(snapshot.samples).toHaveLength(2);
    expect(snapshot.samples.map((sample) => sample.values['sensor.v'].value)).toEqual([3.3, 3.4]);
    expect(snapshot.receivedCompleteLineCount).toBe(3);
  });

  it('caps dynamic detected schemas and accumulated field descriptors', () => {
    const store = new TelemetrySessionStore({
      maxDetectedSchemasPerSession: 2,
      maxFieldsPerSession: 3,
      maxSamplesPerSession: 16,
    });

    for (let index = 1; index <= 4; index += 1) {
      store.ingestOrderedSerialEvent('ui-key', event('native-a', index * 2 - 1, `field${index}=1\n`));
      store.ingestOrderedSerialEvent('ui-key', event('native-a', index * 2, `field${index}=2\n`));
    }

    const snapshot = store.getSnapshot('ui-key');
    expect(snapshot.detectedSchemas).toHaveLength(2);
    expect(snapshot.detectedSchemas.map((schema) => schema.schemaId)).toEqual([
      'pairs:field3=',
      'pairs:field4=',
    ]);
    expect(snapshot.fields.map((field) => field.key)).toEqual(['field2', 'field3', 'field4']);
    expect(snapshot.samples).toHaveLength(8);
  });
});

describe('telemetrySnapshotFromCapture', () => {
  it('uses the live parser and reconstructs a stable capture timeline', () => {
    const snapshot = telemetrySnapshotFromCapture(
      'recorded:bench-a',
      'temperature=20 C\ntemperature=21 C\ntemperature=22 C\n',
      {
        startedAt: '2026-08-10T10:00:00.000Z',
        endedAt: '2026-08-10T10:00:30.000Z',
        nativeSessionId: 'saved-native-a',
      },
    );

    expect(snapshot.samples.map((sample) => sample.values.temperature.value)).toEqual([20, 21, 22]);
    expect(snapshot.fields).toEqual([expect.objectContaining({ key: 'temperature', unit: 'C' })]);
    expect(snapshot.samples[0].timestamp).toBe('2026-08-10T10:00:00.000Z');
    expect(Date.parse(snapshot.samples[2].timestamp)).toBeGreaterThan(Date.parse(snapshot.samples[0].timestamp));
    expect(snapshot.samples.every((sample) => sample.nativeSessionId === 'saved-native-a')).toBe(true);
  });
});

describe('recorded receive timing', () => {
  it('preserves actual pauses and burst spacing rather than distributing lines evenly', () => {
    const chunks = ['{"temperature":20}\n', '{"temperature":21}\n', '{"temperature":22}\n'];
    const captureBytes = encoder.encode(chunks.join(''));
    let endOffset = 0;
    const receiveTiming = chunks.map((chunk, index) => ({ endOffset: endOffset += encoder.encode(chunk).length, timestampMs: [1000, 1010, 9000][index] }));
    const snapshot = telemetrySnapshotFromCapture('timed', chunks.join(''), { captureBytes, receiveTiming, startedAt: '2020-01-01T00:00:00Z', endedAt: '2020-01-01T01:00:00Z' });
    expect(snapshot.samples.map((sample) => Date.parse(sample.timestamp))).toEqual([1000, 1010, 9000]);
    expect(snapshot.samples.map((sample) => sample.values.temperature.value)).toEqual([20, 21, 22]);
  });

  it('reassembles UTF-8 and CRLF split across timed chunks using their original byte offsets', () => {
    const captureBytes = encoder.encode('temp=20°C\r\ntemp=21°C\r\n');
    const degreeStart = captureBytes.indexOf(0xc2);
    const firstLf = captureBytes.indexOf(10);
    const receiveTiming = [degreeStart + 1, firstLf, firstLf + 1, captureBytes.length].map((endOffset, index) => ({ endOffset, timestampMs: 1000 + index * 1000 }));
    const snapshot = telemetrySnapshotFromCapture('split', '', { captureBytes, receiveTiming });
    expect(snapshot.samples.map((sample) => sample.values.temp)).toEqual([{ value: 20, unit: '°C' }, { value: 21, unit: '°C' }]);
    expect(snapshot.samples.map((sample) => Date.parse(sample.timestamp))).toEqual([2000, 4000]);
  });

  it('retains decoder behavior and never invents a terminator for an unfinished timed line', () => {
    const text = '20,40\n21,41\n22,42';
    const captureBytes = encoder.encode(text);
    const snapshot = telemetrySnapshotFromCapture('custom-timed', text, {
      captureBytes, receiveTiming: [{ endOffset: captureBytes.length, timestampMs: 1234 }],
      decoderProfile: { id: 'timed-csv', name: 'Sensor', version: 1, separator: 'comma', prefix: '', fields: [{ column: 1, name: 'temperature', unit: 'C' }, { column: 2, name: 'humidity', unit: '%' }], createdAt: 1, updatedAt: 1 },
    });
    expect(snapshot.samples).toHaveLength(2);
    expect(snapshot.samples.every((sample) => Date.parse(sample.timestamp) === 1234)).toBe(true);
  });

  it('rejects incomplete or malformed timing and keeps old captures readable', () => {
    const text = '{"value":1}\n{"value":2}\n';
    const captureBytes = encoder.encode(text);
    for (const receiveTiming of [[], [{ endOffset: 0, timestampMs: 0 }], [{ endOffset: captureBytes.length - 1, timestampMs: 0 }], [{ endOffset: captureBytes.length, timestampMs: Number.NaN }]]) {
      expect(hasRecordedCaptureTiming({ captureBytes, receiveTiming })).toBe(false);
      const snapshot = telemetrySnapshotFromCapture('legacy', text, { captureBytes, receiveTiming, startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:00:02Z' });
      expect(snapshot.samples).toHaveLength(2);
      expect(Date.parse(snapshot.samples[0].timestamp)).toBe(Date.parse('2026-01-01T00:00:00Z'));
    }
  });
});
