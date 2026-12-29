import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
  AxisPointerComponent,
  DataZoomComponent,
  GridComponent,
  MarkLineComponent,
  TooltipComponent,
} from 'echarts/components';
import type { ECharts, EChartsCoreOption as EChartsOption } from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import type { TelemetryField, TelemetryGap, TelemetrySample } from '../../lib/telemetry/telemetry';
import {
  alignTelemetryChartData,
  formatTelemetryValue,
  prepareTelemetryCharts,
  telemetrySeriesColor,
  telemetryAxisDomain,
} from '../../lib/telemetry/telemetryChart';
import './telemetry-charts.css';
import { frameScheduler } from '../../lib/frameScheduler';
import { formatTelemetryElapsedTime, type TelemetryTimeline } from '../../lib/telemetry/telemetryTime';
import type { ChartEventMarker } from '../../lib/captures/captureEvents';

echarts.use([
  AxisPointerComponent,
  CanvasRenderer,
  DataZoomComponent,
  GridComponent,
  LineChart,
  MarkLineComponent,
  TooltipComponent,
]);

export type TelemetryChartsProps = {
  samples: readonly TelemetrySample[];
  fields: readonly TelemetryField[];
  gaps: readonly TelemetryGap[];
  selectedFieldKeys: readonly string[];
  windowMs: number;
  paused: boolean;
  mode?: ChartMode;
  timeline?: TelemetryTimeline;
  visible?: boolean;
  markers?: readonly ChartEventMarker[];
  absoluteOverlay?: boolean;
};

type TooltipItem = {
  axisValue?: number;
  color?: string;
  dataIndex?: number;
  seriesIndex?: number;
  seriesName?: string;
  value?: unknown;
};

type AxisPointerLabelParams = {
  value: string | number | Date;
};

export type ChartMode = 'lanes' | 'compare';

type NumericRange = {
  min: number;
  max: number;
};

const MAX_RENDERED_POINTS_PER_SERIES = 1_200;
const CHART_DATA_FONT = '"Ubuntu Mono", "Noto Sans Mono", ui-monospace, monospace';

function readableFieldName(key: string) {
  const separator = key.lastIndexOf(' · ');
  if (separator < 0) return key.replace(/[._-]+/gu, ' ');
  // Preserve terminal paths and capture names; prettify only the signal key.
  return `${key.slice(0, separator)} · ${key.slice(separator + 3).replace(/[._-]+/gu, ' ')}`;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>'"]/gu, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character] ?? character);
}

function formatChartTime(timestamp: number, includeMilliseconds = false) {
  const date = new Date(timestamp);
  const base = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
  return includeMilliseconds ? `${base}.${String(date.getMilliseconds()).padStart(3, '0')}` : base;
}

function colorForField(fields: readonly TelemetryField[], fieldKey: string, light: boolean) {
  const index = fields.findIndex((field) => field.key === fieldKey);
  return telemetrySeriesColor(index, light);
}

function formatAxisTime(timestamp: number, startMs?: number, endMs?: number) {
  if (startMs !== undefined && endMs !== undefined && endMs > startMs && endMs - startMs <= 90_000) {
    const seconds = Math.max(0, Math.round((timestamp - startMs) / 1_000));
    return `+${seconds}s`;
  }
  return formatChartTime(timestamp);
}

function numericRange(points: readonly { value: number }[]): NumericRange | undefined {
  if (!points.length) return undefined;
  let min = points[0].value;
  let max = points[0].value;
  for (let index = 1; index < points.length; index += 1) {
    min = Math.min(min, points[index].value);
    max = Math.max(max, points[index].value);
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : undefined;
}

function normalizeValue(value: number, range: NumericRange | undefined) {
  if (!range || range.min === range.max) return 50;
  return Math.max(0, Math.min(100, ((value - range.min) / (range.max - range.min)) * 100));
}

function tupleValue(value: unknown): [number, number] | undefined {
  if (!Array.isArray(value) || typeof value[0] !== 'number' || typeof value[1] !== 'number') return undefined;
  return [value[0], value[1]];
}

function chartOption({
  fields,
  series,
  aligned,
  gaps,
  startMs,
  endMs,
  isLight,
  isSage = false,
  mode,
  timeline,
  markers = [],
  absoluteOverlay = false,
}: {
  fields: readonly TelemetryField[];
  series: readonly ReturnType<typeof prepareTelemetryCharts>['groups'][number]['series'][number][];
  aligned: ReturnType<typeof alignTelemetryChartData>;
  gaps: readonly { timestampMs: number; fieldKeys?: readonly string[] }[];
  startMs?: number;
  endMs?: number;
  isLight: boolean;
  isSage?: boolean;
  mode: ChartMode;
  timeline?: TelemetryTimeline;
  markers?: readonly ChartEventMarker[];
  absoluteOverlay?: boolean;
}): EChartsOption {
  const palette = isSage ? {
    axis: 'rgba(61, 80, 66, 0.3)',
    grid: 'rgba(61, 80, 66, 0.13)',
    muted: '#52654f',
    pointer: '#3d5042',
    pointerLabel: '#f0f3ec',
    navigatorTrack: 'rgba(61, 80, 66, 0.07)',
    navigatorFill: 'rgba(61, 107, 77, 0.16)',
    navigatorLine: 'rgba(61, 80, 66, 0.28)',
    navigatorHandle: '#3d6b4d',
    tooltipBackground: '#f5f7f1',
    tooltipBorder: '#a7b7a0',
    tooltipText: '#25332c',
  } : isLight ? {
    axis: 'rgba(55, 81, 99, 0.3)',
    grid: 'rgba(55, 81, 99, 0.13)',
    muted: '#6c8190',
    pointer: '#234959',
    pointerLabel: '#eff8f8',
    navigatorTrack: 'rgba(55, 81, 99, 0.07)',
    navigatorFill: 'rgba(61, 146, 125, 0.16)',
    navigatorLine: 'rgba(55, 81, 99, 0.28)',
    navigatorHandle: '#3b967f',
    tooltipBackground: '#ffffff',
    tooltipBorder: '#c8d5dc',
    tooltipText: '#193140',
  } : {
    axis: 'rgba(122, 154, 171, 0.32)',
    grid: 'rgba(122, 154, 171, 0.14)',
    muted: '#7f98a7',
    pointer: '#dce8ec',
    pointerLabel: '#edf7f8',
    navigatorTrack: 'rgba(122, 154, 171, 0.08)',
    navigatorFill: 'rgba(112, 216, 189, 0.14)',
    navigatorLine: 'rgba(122, 154, 171, 0.3)',
    navigatorHandle: '#70d8bd',
    tooltipBackground: '#10242d',
    tooltipBorder: '#31515e',
    tooltipText: '#eaf5f6',
  };
  const seriesCount = Math.max(1, series.length);
  const chartStartMs = startMs ?? (aligned.timestamps[0] === undefined ? undefined : aligned.timestamps[0] * 1_000);
  const chartEndMs = Math.max(
    endMs ?? Number.NEGATIVE_INFINITY,
    aligned.timestamps.length ? aligned.timestamps[aligned.timestamps.length - 1] * 1_000 : Number.NEGATIVE_INFINITY,
  );
  const hasZoom = aligned.timestamps.length > 80;
  const axisTime = (timestamp: number) => timeline?.kind === 'elapsed'
    ? formatTelemetryElapsedTime(timestamp, timeline.originMs, chartEndMs - (chartStartMs ?? chartEndMs) < 5_000, timeline.signed)
    : timeline?.kind === 'clock' ? formatChartTime(timestamp) : formatAxisTime(timestamp, chartStartMs, chartEndMs);
  const isLanes = mode === 'lanes';
  const lastSeriesIndex = Math.max(0, series.length - 1);
  const rawRanges = series.map((currentSeries) => numericRange(currentSeries.points));
  // Reconnect sentinels change rendered data indices. Timestamp identity keeps
  // normalized hover values tied to their measurement, even after several gaps.
  const rowByTime = new Map<number, number>();
  if (!isLanes && !absoluteOverlay) {
    aligned.timestamps.forEach((timestamp, index) => rowByTime.set(timestamp * 1_000, index));
  }

  const laneTop = 4;
  const laneBottom = hasZoom ? 16 : 10;
  const laneGap = series.length > 1 ? Math.min(3.5, 14 / series.length) : 0;
  const laneHeight = (100 - laneTop - laneBottom - laneGap * Math.max(0, series.length - 1)) / seriesCount;

  const grid = isLanes
    ? series.map((_currentSeries, index) => ({
      left: 72,
      right: 20,
      top: seriesCount === 1 ? 12 : `${laneTop + index * (laneHeight + laneGap)}%`,
      height: seriesCount === 1 ? undefined : `${laneHeight}%`,
      // Each separate chart has one grid. Reserve fixed space for time labels
      // and the navigator instead of a percentage that collapses in short plots.
      bottom: seriesCount === 1 ? (hasZoom ? 64 : 34) : undefined,
      containLabel: false,
    }))
    : {
      left: 24,
      right: 20,
      top: 18,
      bottom: hasZoom ? 62 : 40,
      outerBoundsMode: 'same' as const,
      outerBoundsContain: 'axisLabel' as const,
    };

  const yAxis = isLanes
    ? series.map((currentSeries, index) => {
      const domain = telemetryAxisDomain(currentSeries.points) ?? { min: 0, max: 1 };
      return {
        type: 'value' as const,
        gridIndex: index,
        min: domain.min,
        max: domain.max,
        interval: 'interval' in domain ? domain.interval : undefined,
        scale: true,
        splitNumber: 3,
        position: 'left' as const,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: palette.muted,
          fontFamily: CHART_DATA_FONT,
          fontSize: 11,
          margin: 9,
          hideOverlap: true,
          formatter: (value: number) => formatTelemetryValue(value),
        },
        splitLine: {
          show: true,
          lineStyle: { color: palette.grid, type: 'solid' as const, width: 1 },
        },
      };
    })
    : {
      type: 'value' as const,
      min: absoluteOverlay ? undefined : 0,
      max: absoluteOverlay ? undefined : 100,
      scale: absoluteOverlay,
      splitNumber: 4,
      axisLine: { show: false },
      axisTick: { show: false },
      axisLabel: {
        color: palette.muted,
        fontFamily: CHART_DATA_FONT,
        fontSize: 10,
        formatter: (value: number) => absoluteOverlay ? formatTelemetryValue(value) : `${Math.round(value)}%`,
      },
      splitLine: {
        show: true,
        lineStyle: { color: palette.grid, type: 'dashed' as const, width: 1 },
      },
    };

  const xAxis = isLanes
    ? series.map((_currentSeries, index) => ({
      type: 'time' as const,
      gridIndex: index,
      min: chartStartMs,
      max: Number.isFinite(chartEndMs) ? chartEndMs : undefined,
      boundaryGap: false,
      axisLine: { show: index === lastSeriesIndex, lineStyle: { color: palette.axis, width: 1 } },
      axisTick: { show: false },
      axisLabel: {
        show: index === lastSeriesIndex,
        color: palette.muted,
        fontFamily: CHART_DATA_FONT,
        fontSize: 10,
        hideOverlap: true,
        margin: 10,
        formatter: axisTime,
      },
      splitLine: { show: false },
      axisPointer: {
        show: true,
        snap: false,
        animation: false,
        lineStyle: { color: palette.pointer, width: 1, type: 'dashed' as const },
        label: {
          show: index === lastSeriesIndex,
          backgroundColor: isSage ? '#3d5042' : isLight ? '#315766' : '#18323d',
          color: palette.pointerLabel,
          padding: [3, 5],
          formatter: (params: AxisPointerLabelParams) => axisTime(Number(params.value)),
        },
      },
    }))
    : {
      type: 'time' as const,
      min: chartStartMs,
      max: Number.isFinite(chartEndMs) ? chartEndMs : undefined,
      boundaryGap: false,
      axisLine: { lineStyle: { color: palette.axis, width: 1 } },
      axisTick: { show: false },
      axisLabel: {
        color: palette.muted,
        fontFamily: CHART_DATA_FONT,
        fontSize: 10,
        hideOverlap: true,
        margin: 10,
        formatter: axisTime,
      },
      splitLine: { show: false },
      axisPointer: {
        show: true,
        snap: false,
        animation: false,
        lineStyle: { color: palette.pointer, width: 1, type: 'dashed' as const },
        label: {
          show: true,
          backgroundColor: isSage ? '#3d5042' : isLight ? '#315766' : '#18323d',
          color: palette.pointerLabel,
          padding: [3, 5],
          formatter: (params: AxisPointerLabelParams) => axisTime(Number(params.value)),
        },
      },
    };

  const lineSeries = series.map((currentSeries, seriesIndex) => {
    const color = colorForField(fields, currentSeries.key, isLight);
    const values = aligned.values[seriesIndex] ?? [];
    const scopedGaps = gaps.filter((gap) => !gap.fieldKeys || gap.fieldKeys.includes(currentSeries.key));
    const markerGaps = isLanes ? scopedGaps : gaps;
    // Separate runs have separate sample identities and clocks. Plot each run's
    // actual points so the other run's timestamps do not introduce false gaps.
    const lineData: Array<[number, number | null]> = absoluteOverlay
      ? currentSeries.points.map((point) => [point.timestampMs, point.value])
      : aligned.timestamps.map((timestamp, index) => {
        const value = values[index] ?? null;
        return [timestamp * 1_000, isLanes || value === null ? value : normalizeValue(value, rawRanges[seriesIndex])];
      });
    scopedGaps.forEach((gap) => lineData.push([gap.timestampMs - 0.001, null]));
    if (scopedGaps.length) lineData.sort((a, b) => a[0] - b[0]);
    return {
      id: currentSeries.key,
      name: currentSeries.key,
      type: 'line' as const,
      xAxisIndex: isLanes ? seriesIndex : 0,
      yAxisIndex: isLanes ? seriesIndex : 0,
      // Straight segments faithfully retain abrupt steps and isolated spikes.
      // Round joins soften the stroke without inventing intermediate extrema.
      smooth: false,
      showSymbol: false,
      showAllSymbol: false,
      symbol: 'circle',
      symbolSize: 6,
      connectNulls: false,
      // Telemetry arrives while dataZoom is also changing the coordinate
      // transform. Animating both at once can leave a line series in a stale
      // intermediate frame, especially when several samples arrive per
      // render tick. A measurement should appear at its actual position.
      animation: false,
      animationDuration: 0,
      animationDurationUpdate: 0,
      animationEasingUpdate: 'linear' as const,
      animationThreshold: 10_000,
      // Keep the full line in one render pass so moving the pointer never
      // restarts progressive drawing underneath the tooltip.
      progressive: 0,
      lineStyle: { color, width: 1.7, cap: 'round', join: 'round' },
      // A restrained fill gives individual lanes depth; overlays stay clear.
      areaStyle: isLanes ? {
        origin: 'start',
        color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color },
          { offset: 1, color: 'transparent' },
        ]),
        opacity: isLight ? 0.12 : 0.17,
      } : undefined,
      itemStyle: { color },
      emphasis: {
        focus: 'series' as const,
        lineStyle: { width: 2.2 },
      },
      data: lineData,
      markLine: (markerGaps.length || markers.length) && (isLanes || seriesIndex === 0) ? {
        silent: false,
        symbol: 'none',
        lineStyle: { color: telemetrySeriesColor(2, isLight), type: 'dashed', width: 1, opacity: 0.62 },
        label: { show: false },
        data: [...markerGaps.map((gap) => ({ xAxis: gap.timestampMs })), ...markers
          .filter((marker) => marker.timestampMs >= (chartStartMs ?? -Infinity) && marker.timestampMs <= chartEndMs)
          .map((marker) => ({
            name: marker.label, xAxis: marker.timestampMs,
            lineStyle: { color: marker.kind === 'breach' ? telemetrySeriesColor(2, isLight) : palette.navigatorHandle,
              type: marker.kind === 'breach' ? 'dashed' : 'solid', width: marker.selected ? 2 : 1, opacity: marker.selected ? 1 : 0.75 },
            label: { show: !!marker.selected, formatter: ({ breach: 'Breach', note: 'Note', log: 'Log event', command: 'Command' })[marker.kind], color: palette.tooltipText,
              backgroundColor: palette.tooltipBackground, padding: [3, 5], fontSize: 11 },
            tooltip: { formatter: escapeHtml(marker.label) },
          }))],
      } : undefined,
    };
  });

  return {
    // Zooming and live data updates both invalidate the whole plot. Keep the
    // canvas in one deterministic frame instead of animating between domains.
    animation: false,
    animationDuration: 0,
    animationDurationUpdate: 0,
    animationEasingUpdate: 'linear',
    stateAnimation: { duration: 0 },
    backgroundColor: 'transparent',
    grid,
    xAxis,
    yAxis,
    axisPointer: {
      link: [{ xAxisIndex: 'all' }],
      triggerOn: 'mousemove|click',
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      renderMode: 'html',
      className: 'bt-telemetry-tooltip',
      backgroundColor: palette.tooltipBackground,
      borderColor: palette.tooltipBorder,
      borderWidth: 1,
      padding: [10, 12],
      transitionDuration: 0,
      textStyle: {
        color: palette.tooltipText,
        fontFamily: CHART_DATA_FONT,
        fontSize: 11,
      },
      axisPointer: {
        // The vertical guide follows the hand. A horizontal guide is
        // misleading when every signal owns an independent Y scale.
        type: 'line',
        snap: false,
        animation: false,
        lineStyle: { color: palette.pointer, width: 1, type: 'dashed' },
        label: {
          show: true,
          backgroundColor: isSage ? '#3d5042' : isLight ? '#315766' : '#18323d',
          color: palette.pointerLabel,
          padding: [3, 5],
        },
      },
      formatter: (params: unknown) => {
        const items = (Array.isArray(params) ? params : [params]) as TooltipItem[];
        const timestamp = Number(items[0]?.axisValue ?? tupleValue(items[0]?.value)?.[0] ?? NaN);
        const rows = items
          .map((item) => {
            const pair = tupleValue(item.value);
            if (!pair) return '';
            const seriesIndex = Number.isInteger(item.seriesIndex)
              ? item.seriesIndex!
              : series.findIndex((currentSeries) => currentSeries.key === item.seriesName);
            const row = rowByTime.get(pair[0]);
            const rawValue = row === undefined ? undefined : aligned.values[seriesIndex]?.[row];
            const value = isLanes || absoluteOverlay ? pair[1] : rawValue;
            if (typeof value !== 'number') return '';
            const currentSeries = series[seriesIndex];
            const name = escapeHtml(readableFieldName(item.seriesName ?? 'signal'));
            const color = item.color ?? '#9fd6c5';
            const unit = currentSeries?.unit ? `<small>${escapeHtml(currentSeries.unit)}</small>` : '';
            const relative = mode === 'compare' && !absoluteOverlay ? `<small>${Math.round(pair[1])}% range</small>` : '';
            return `<div class="bt-telemetry-tooltip-row"><span><i style="background:${color}"></i>${name}</span><strong>${formatTelemetryValue(value)}${unit}${relative}</strong></div>`;
          })
          .filter(Boolean)
          .join('');
        const time = Number.isFinite(timestamp) ? timeline?.kind === 'elapsed'
          ? `${timeline.signed ? 'Relative' : 'Elapsed'} ${formatTelemetryElapsedTime(timestamp, timeline.originMs, true, timeline.signed)}` : formatChartTime(timestamp, true) : 'Telemetry';
        return `<div class="bt-telemetry-tooltip-time">${time}</div>${rows}`;
      },
    },
    dataZoom: [
      {
        id: 'telemetry-inside-zoom',
        type: 'inside',
        xAxisIndex: 'all',
        filterMode: 'none',
        throttle: 16,
        zoomOnMouseWheel: true,
        moveOnMouseWheel: false,
        moveOnMouseMove: true,
      },
      ...(hasZoom ? [{
        id: 'telemetry-range-zoom',
        type: 'slider' as const,
        xAxisIndex: 'all' as const,
        height: 16,
        bottom: 8,
        left: isLanes ? 72 : 24,
        right: 20,
        borderColor: 'transparent',
        borderWidth: 0,
        borderRadius: 0,
        backgroundColor: palette.navigatorTrack,
        fillerColor: palette.navigatorFill,
        showDetail: false,
        showDataShadow: true,
        brushSelect: false,
        handleIcon: 'path://M-4,-10 L4,-10 L4,10 L-4,10 Z',
        handleSize: '100%',
        handleStyle: {
          color: palette.navigatorHandle,
          borderColor: palette.navigatorHandle,
          borderWidth: 0,
          shadowBlur: 0,
        },
        moveHandleSize: 0,
        moveHandleStyle: { opacity: 0 },
        dataBackground: {
          lineStyle: { color: palette.navigatorLine, width: 1, opacity: 0.55 },
          areaStyle: { color: 'transparent', opacity: 0 },
        },
        selectedDataBackground: {
          lineStyle: { color: palette.navigatorLine, width: 1, opacity: 0.8 },
          areaStyle: { color: palette.navigatorFill, opacity: 0.45 },
        },
        emphasis: {
          handleStyle: {
            color: palette.navigatorHandle,
            borderColor: palette.navigatorHandle,
            borderWidth: 0,
          },
          moveHandleStyle: { opacity: 0 },
        },
      }] : []),
    ],
    series: lineSeries,
  };
}

function EChartsSurface({ option, structureKey, ariaLabel, visible }: { option: EChartsOption; structureKey: string; ariaLabel: string; visible: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const visibleRef = useRef(visible);
  const [activated, setActivated] = useState(visible);
  const resizeWorkRef = useRef<ReturnType<typeof frameScheduler> | null>(null);
  const paintWorkRef = useRef<ReturnType<typeof frameScheduler> | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const pendingOptionRef = useRef<EChartsOption>(option);
  const pendingStructureKeyRef = useRef('');
  const structureKeyRef = useRef('');
  const zoomingRef = useRef(false);
  const scrollingRef = useRef(false);
  const scrollIdleTimerRef = useRef<number | undefined>(undefined);
  const scrollUpdatePendingRef = useRef(false);
  const zoomIdleTimerRef = useRef<number | undefined>(undefined);

  const applyOption = useCallback((nextOption: EChartsOption, structureKey: string) => {
    const chart = chartRef.current;
    if (!chart || !visibleRef.current) return;
    const structureChanged = structureKeyRef.current !== structureKey;
    chart.setOption(nextOption, {
      // Apply the snapshot before the next pointer/dataZoom event so ECharts
      // never merges a queued live frame with a partially applied zoom.
      lazyUpdate: false,
      // Only replace component collections when their shape changes. Doing
      // this for every live sample recreates the plotted components and makes
      // the canvas visibly blink while it is being refreshed.
      replaceMerge: structureChanged ? ['grid', 'series', 'xAxis', 'yAxis', 'dataZoom'] : undefined,
    });
    structureKeyRef.current = structureKey;
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !activated) return undefined;
    // Dirty-rectangle rendering is not safe for this surface: a dataZoom
    // gesture changes the position of every trace, axis, pointer, and slider
    // at once. Repainting the full canvas prevents stale fragments and the
    // disappearing-trace state that can otherwise occur mid-gesture.
    const chart = echarts.init(host, undefined, { renderer: 'canvas', useDirtyRect: false });
    chartRef.current = chart;
    const paintWork = frameScheduler(() => {
      if (scrollingRef.current) { scrollUpdatePendingRef.current = true; return; }
      if (!zoomingRef.current) applyOption(pendingOptionRef.current, pendingStructureKeyRef.current);
    });
    paintWorkRef.current = paintWork;
    const handleDataZoom = () => {
      // Let ECharts own the gesture until it settles. Live samples continue
      // accumulating in the store, and the newest option is applied once the
      // pointer has stopped so a stream update cannot interrupt the gesture.
      zoomingRef.current = true;
      if (zoomIdleTimerRef.current !== undefined) window.clearTimeout(zoomIdleTimerRef.current);
      zoomIdleTimerRef.current = window.setTimeout(() => {
        zoomIdleTimerRef.current = undefined;
        zoomingRef.current = false;
        if (scrollingRef.current) scrollUpdatePendingRef.current = true;
        else applyOption(pendingOptionRef.current, pendingStructureKeyRef.current);
      }, 160);
    };
    chart.on('datazoom', handleDataZoom);
    const resizeWork = frameScheduler(() => {
      if (visibleRef.current && host.clientWidth > 0 && host.clientHeight > 0) chart.resize();
    });
    resizeWorkRef.current = resizeWork;
    const resizeObserver = new ResizeObserver(() => resizeWork.schedule());
    const preventPageScroll = (event: WheelEvent) => {
      // Keep a wheel gesture on this plot. ECharts anchors its inside zoom
      // to the pointer; other plots and the surrounding page stay still.
      if (!visibleRef.current || !event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const resetZoom = () => chart.dispatchAction({ type: 'dataZoom', start: 0, end: 100 });
    const scroller = host.closest('.bt-analysis')?.closest<HTMLElement>('.signaldeck-main');
    const onScroll = () => {
      if (host.closest('[hidden]')) return;
      scrollingRef.current = true;
      if (scrollIdleTimerRef.current !== undefined) window.clearTimeout(scrollIdleTimerRef.current);
      scrollIdleTimerRef.current = window.setTimeout(() => {
        scrollIdleTimerRef.current = undefined;
        scrollingRef.current = false;
        if (scrollUpdatePendingRef.current && !zoomingRef.current) {
          scrollUpdatePendingRef.current = false;
          applyOption(pendingOptionRef.current, pendingStructureKeyRef.current);
        }
      }, 100);
    };
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    host.addEventListener('wheel', preventPageScroll, { passive: false });
    host.addEventListener('dblclick', resetZoom);
    resizeObserver.observe(host);
    resizeWork.schedule();
    return () => {
      host.removeEventListener('wheel', preventPageScroll);
      host.removeEventListener('dblclick', resetZoom);
      scroller?.removeEventListener('scroll', onScroll);
      if (scrollIdleTimerRef.current !== undefined) window.clearTimeout(scrollIdleTimerRef.current);
      scrollingRef.current = false;
      scrollUpdatePendingRef.current = false;
      chart.off('datazoom', handleDataZoom);
      if (zoomIdleTimerRef.current !== undefined) window.clearTimeout(zoomIdleTimerRef.current);
      resizeObserver.disconnect();
      resizeWork.cancel();
      paintWork.cancel();
      if (paintWorkRef.current === paintWork) paintWorkRef.current = null;
      if (resizeWorkRef.current === resizeWork) resizeWorkRef.current = null;
      chart.dispose();
      if (chartRef.current === chart) chartRef.current = null;
    };
  }, [applyOption, activated]);

  useEffect(() => {
    visibleRef.current = visible;
    if (visible) { setActivated(true); resizeWorkRef.current?.schedule(); }
    else { resizeWorkRef.current?.cancel(); paintWorkRef.current?.cancel(); }
  }, [visible]);

  useEffect(() => {
    pendingOptionRef.current = option;
    pendingStructureKeyRef.current = structureKey;
    if (scrollingRef.current) { scrollUpdatePendingRef.current = true; return; }
    if (zoomingRef.current) return;
    scrollUpdatePendingRef.current = false;
    // Mount synchronously; coalesce subsequent stream snapshots into one paint.
    if (!structureKeyRef.current) applyOption(option, structureKey);
    else paintWorkRef.current?.schedule();
  }, [applyOption, option, structureKey, visible, activated]);

  return <div ref={hostRef} className="bt-telemetry-echarts" role="img" aria-label={ariaLabel} />;
}

export const TelemetryCharts = memo(function TelemetryCharts({ samples, fields, gaps, selectedFieldKeys, windowMs, paused, mode = 'lanes', timeline, visible = true, markers, absoluteOverlay = false }: TelemetryChartsProps) {
  const prepared = useMemo(() => prepareTelemetryCharts({
    samples,
    fields,
    gaps,
    selectedFieldKeys,
    windowMs,
    maxPointsPerSeries: MAX_RENDERED_POINTS_PER_SERIES,
  }), [fields, gaps, samples, selectedFieldKeys, windowMs]);
  const selectedSeries = useMemo(() => prepared.groups.flatMap((group) => group.series), [prepared.groups]);
  // Lanes align each plot separately. Only the footer needs a union of ids.
  const aligned = useMemo(() => mode === 'compare' ? alignTelemetryChartData(selectedSeries) : null, [mode, selectedSeries]);
  const laneRecordCount = useMemo(() => {
    if (mode !== 'lanes') return 0;
    const ids = new Set<string>();
    for (const series of selectedSeries) for (const point of series.points) ids.add(point.sampleId);
    return ids.size;
  }, [mode, selectedSeries]);
  const [theme, setTheme] = useState(() => typeof document !== 'undefined' ? document.documentElement.dataset.theme ?? 'dark' : 'dark');
  const isLight = theme !== 'dark';
  useEffect(() => {
    const update = () => setTheme(document.documentElement.dataset.theme ?? 'dark');
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    update();
    return () => observer.disconnect();
  }, []);
  const chartableSeries = selectedSeries.filter((series) => series.points.length > 0);
  const plots = useMemo(() => mode === 'lanes' ? selectedSeries.map((series) => {
    const plotAligned = alignTelemetryChartData([series]);
    const option = plotAligned.timestamps.length
      ? chartOption({
        fields,
        series: [series],
        aligned: plotAligned,
        gaps: prepared.gaps,
        startMs: prepared.startMs,
        endMs: prepared.endMs,
        isLight,
        isSage: theme === 'sage',
        mode: 'lanes',
        timeline,
        markers,
      })
      : null;
    return { series, aligned: plotAligned, option, range: numericRange(series.points) };
  }) : [], [mode, fields, isLight, theme, prepared.endMs, prepared.gaps, prepared.startMs, selectedSeries, timeline, markers]);
  const chartablePlots = plots.filter((plot) => plot.option && plot.aligned.timestamps.length);
  const overlayOption = useMemo(() => aligned && aligned.timestamps.length ? chartOption({
    fields,
    series: selectedSeries,
    aligned,
    gaps: prepared.gaps,
    startMs: prepared.startMs,
    endMs: prepared.endMs,
    isLight,
    isSage: theme === 'sage',
    mode: 'compare',
    absoluteOverlay,
    timeline,
    markers,
  }) : null, [mode, absoluteOverlay, aligned, fields, isLight, theme, prepared.endMs, prepared.gaps, prepared.startMs, selectedSeries, timeline, markers]);

  if (!fields.length) {
    return <section className="bt-telemetry-view bt-telemetry-view-empty" role="status">
      <strong>Waiting for repeatable numeric data</strong>
      <span>Send repeated JSON objects or batches, key/value pairs, or header-based CSV/TSV records to create a signal.</span>
    </section>;
  }

  if (!selectedFieldKeys.length) {
    return <section className="bt-telemetry-view bt-telemetry-view-empty" role="status">
      <strong>Select a field to chart</strong>
      <span>Choose a signal from the left to bring its retained history onto the canvas.</span>
    </section>;
  }

  if (!chartableSeries.length) {
    return <section className="bt-telemetry-view bt-telemetry-view-empty" role="status">
      <strong>No chartable points in this window</strong>
      <span>Keep the serial stream running or choose a longer display window.</span>
    </section>;
  }

  if (aligned && overlayOption) {
    return <section className="bt-telemetry-view bt-telemetry-overlay" aria-label="Overlaid telemetry comparison" data-paused={paused || undefined}>
      <header className="bt-telemetry-stack-header">
        <div className="bt-telemetry-stack-title"><strong>{absoluteOverlay ? 'Baseline / candidate' : 'Normalized overlay'}</strong><span>{absoluteOverlay ? 'Shared scale · original measurement units' : `${chartableSeries.length} selected · each signal mapped to its own 0–100% range`}</span></div>
        <span className="bt-telemetry-stack-hint">Scroll to zoom · double-click to reset</span>
      </header>
      <ul className="bt-telemetry-signal-legend" aria-label="Plotted signals">
        {selectedSeries.map((series) => <li key={series.key}><i aria-hidden="true" style={{ backgroundColor: colorForField(fields, series.key, isLight) }} /><span>{readableFieldName(series.key)}</span></li>)}
      </ul>
      <div className="bt-telemetry-plot-stack">
        <article className="bt-telemetry-plot">
          <div className="bt-telemetry-plot-canvas">
            <EChartsSurface visible={visible} option={overlayOption} structureKey={`overlay\u0000${selectedSeries.map((series) => series.key).join('\u0000')}`} ariaLabel={absoluteOverlay ? "Baseline and candidate on a shared measurement scale" : "Normalized overlay of selected telemetry signals"} />
          </div>
        </article>
      </div>
      <footer className="bt-telemetry-view-footer">
        <span><strong>{aligned.timestamps.length.toLocaleString()}</strong> aligned records</span>
        <span>{chartableSeries.length} overlaid signals</span>
      </footer>
    </section>;
  }

  return <section className="bt-telemetry-view" aria-label="Live telemetry signal plots" data-paused={paused || undefined}>
    <header className="bt-telemetry-stack-header">
      <div className="bt-telemetry-stack-title">
        <strong>Signal plots</strong>
        <span>{chartablePlots.length} selected · independent scales</span>
      </div>
      <span className="bt-telemetry-stack-hint">Scroll to zoom · double-click to reset</span>
    </header>
    <div className="bt-telemetry-plot-stack">
      {chartablePlots.map((plot) => {
        const color = colorForField(fields, plot.series.key, isLight);
        return <article className="bt-telemetry-plot" key={plot.series.key}>
          <header className="bt-telemetry-plot-header">
            <div className="bt-telemetry-plot-label">
              <i aria-hidden="true" style={{ backgroundColor: color }} />
              <strong>{readableFieldName(plot.series.key)}</strong>
              {plot.series.unit ? <small>{plot.series.unit}</small> : null}
            </div>
            <div className="bt-telemetry-plot-readout">
              <strong>{plot.series.latest ? formatTelemetryValue(plot.series.latest.value) : '—'}</strong>
              {plot.series.unit ? <small>{plot.series.unit}</small> : null}
              <span>latest</span>
            </div>
          </header>
          {plot.range ? <div className="bt-telemetry-plot-summary" aria-label="Extrema in displayed window">
            <span>Min <strong>{formatTelemetryValue(plot.range.min)}</strong></span>
            <span>Max <strong>{formatTelemetryValue(plot.range.max)}</strong></span>
          </div> : null}
          <div className="bt-telemetry-plot-canvas">
            <EChartsSurface
              visible={visible}
              option={plot.option!}
              structureKey={`separate\u0000${plot.series.key}`}
              ariaLabel={`${readableFieldName(plot.series.key)} telemetry plot`}
            />
          </div>
        </article>;
      })}
    </div>
    <footer className="bt-telemetry-view-footer">
      <span><strong>{laneRecordCount.toLocaleString()}</strong> records in window</span>
      <span>{chartablePlots.length} separate plots</span>
      {prepared.gaps.length ? <span>{prepared.gaps.length} reconnect marker{prepared.gaps.length === 1 ? '' : 's'}</span> : null}
    </footer>
  </section>;
});
