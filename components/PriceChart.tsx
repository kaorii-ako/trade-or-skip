'use client';
import { useEffect, useRef, useState } from 'react';
import {
  AreaSeries, CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, IChartApi, IPriceLine, ISeriesApi, LineSeries,
  LineStyle, LineType, SeriesMarker, Time, UTCTimestamp, createChart, createSeriesMarkers,
} from 'lightweight-charts';

export const C = {
  bg: '#131722', grid: '#1e222d', border: '#2a2e39', text: '#d1d4dc', muted: '#787b86',
  up: '#26a69a', down: '#ef5350', blue: '#2962ff',
};
export const SMA_COLORS: Record<string, string> = { 10: '#f0b90b', 20: '#2962ff', 50: '#ab47bc', 200: '#e0e3eb' };

export type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number; ext?: boolean; rv?: number | null };
export type Line = { time: number; value: number }[];
export type Level = { price: number; color: string; title: string; dashed?: boolean };
export type Marker = { time: number; position: 'aboveBar' | 'belowBar'; color: string; shape: 'arrowUp' | 'arrowDown' | 'circle'; text: string };

const BASE = 1_000_000_000;
/** Fake timestamps from the server: day offset from Day 0 + local minute. */
export function dayLabel(t: number) {
  const rel = Math.floor((t - BASE) / 86400);
  const min = Math.round((t - BASE - rel * 86400) / 60);
  return { day: rel === 0 ? 'Day 0' : `Day ${rel > 0 ? '+' : ''}${rel}`, hhmm: `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`, min };
}

function fmtVol(v: number) {
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return String(v);
}

function volColor(c: Candle, byRv: boolean) {
  const up = c.close >= c.open;
  if (!byRv) return up ? 'rgba(38,166,154,0.45)' : 'rgba(239,83,80,0.45)';
  const rv = c.rv ?? 0;
  const a = rv >= 2 ? 0.95 : rv >= 1.2 ? 0.7 : rv >= 0.8 ? 0.4 : 0.18;
  return up ? `rgba(38,166,154,${a})` : `rgba(239,83,80,${a})`;
}

export type Toggle = { key: string; label: string; on: boolean };

export default function PriceChart(props: {
  title: string;
  candles: Candle[];
  intraday?: boolean;
  smas: Record<string, Line>; // drawn as lines
  smaVisible?: boolean;
  levels?: Level[]; // horizontal lines across the chart
  markers?: Marker[];
  rvColors?: boolean;
  toggles?: Toggle[];
  onToggle?: (key: string) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const [hover, setHover] = useState<Candle | null>(null);
  const last = props.candles[props.candles.length - 1];
  const shown = hover ?? last;

  useEffect(() => {
    const c = createChart(el.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: C.bg }, textColor: C.muted, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: C.border },
      timeScale: {
        borderColor: C.border, rightOffset: 4,
        tickMarkFormatter: (t: Time) => {
          const d = dayLabel(t as number);
          return props.intraday ? (d.min === 0 || isDayStart(t as number) ? d.day : d.hhmm) : d.day;
        },
      },
      localization: {
        timeFormatter: (t: Time) => {
          const d = dayLabel(t as number);
          return props.intraday ? `${d.day} ${d.hhmm}` : d.day;
        },
      },
    });
    chart.current = c;
    return () => { c.remove(); chart.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // first bar time of each session, for tick labels
  const dayStarts = useRef(new Set<number>());
  const isDayStart = (t: number) => dayStarts.current.has(t);

  useEffect(() => {
    const c = chart.current!;
    const cs = props.candles;
    dayStarts.current = new Set(cs.filter((b, i) => i === 0 || dayLabel(b.time).day !== dayLabel(cs[i - 1].time).day).map((b) => b.time));
    const added: ISeriesApi<'Histogram' | 'Line' | 'Candlestick' | 'Area'>[] = [];
    const ts = (t: number) => t as UTCTimestamp;

    if (props.intraday) {
      // Extended hours shading: a stepped 0/1 area on its own hidden scale gives a solid band.
      const shade = c.addSeries(AreaSeries, {
        priceScaleId: 'shade', lineType: LineType.WithSteps, lineVisible: false, lastValueVisible: false, priceLineVisible: false,
        crosshairMarkerVisible: false, topColor: 'rgba(120,123,134,0.10)', bottomColor: 'rgba(120,123,134,0.10)',
        autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 1 } }),
      });
      shade.priceScale().applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false });
      shade.setData(cs.map((b) => ({ time: ts(b.time), value: b.ext ? 1 : 0 })));
      added.push(shade);
    }

    const vol = c.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 }, visible: false });
    vol.setData(cs.map((b) => ({ time: ts(b.time), value: b.volume, color: volColor(b, !!props.rvColors) })));
    added.push(vol);

    const candle = c.addSeries(CandlestickSeries, {
      upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down,
    });
    candle.setData(cs.map((b) => ({ time: ts(b.time), open: b.open, high: b.high, low: b.low, close: b.close })));
    added.push(candle);

    if (props.smaVisible !== false)
      for (const [n, pts] of Object.entries(props.smas)) {
        const s = c.addSeries(LineSeries, {
          color: SMA_COLORS[n], lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false,
        });
        s.setData(pts.map((p) => ({ time: ts(p.time), value: p.value })));
        added.push(s);
      }

    const lines: IPriceLine[] = (props.levels ?? []).map((l) => candle.createPriceLine({
      price: l.price, color: l.color, lineWidth: 1, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid,
      axisLabelVisible: true, title: l.title,
    }));
    if (props.markers?.length)
      createSeriesMarkers(candle, props.markers.map((m) => ({ ...m, time: ts(m.time) })) as SeriesMarker<Time>[]);

    const onMove: Parameters<IChartApi['subscribeCrosshairMove']>[0] = (p) => {
      setHover(p.time ? cs.find((b) => b.time === p.time) ?? null : null);
    };
    c.subscribeCrosshairMove(onMove);
    c.timeScale().fitContent();

    return () => {
      if (chart.current !== c) return; // chart already removed (unmount)
      c.unsubscribeCrosshairMove(onMove);
      lines.forEach((l) => candle.removePriceLine(l));
      added.forEach((s) => c.removeSeries(s));
    };
  }, [props.candles, props.smas, props.smaVisible, props.levels, props.markers, props.rvColors, props.intraday]);

  const chg = shown ? shown.close - shown.open : 0;
  return (
    <section className="chart">
      <div className="legend">
        <div className="legend-row">
          <span className="legend-title">{props.title}</span>
          {shown && (
            <span className="ohlc" style={{ color: chg >= 0 ? C.up : C.down }}>
              <span className="lbl">{dayLabel(shown.time).day}{props.intraday ? ' ' + dayLabel(shown.time).hhmm : ''}</span>
              <span className="lbl">O</span>{shown.open.toFixed(2)} <span className="lbl">H</span>{shown.high.toFixed(2)}{' '}
              <span className="lbl">L</span>{shown.low.toFixed(2)} <span className="lbl">C</span>{shown.close.toFixed(2)}{' '}
              <span className="lbl">Vol</span>{fmtVol(shown.volume)}
              {props.intraday && <> <span className="lbl">RVOL</span>{shown.rv == null ? '—' : shown.rv.toFixed(2) + '×'}</>}
              {shown.ext && <span className="lbl"> · ext</span>}
            </span>
          )}
        </div>
        <div className="legend-row">
          {Object.keys(props.smas).map((n) => (
            <span key={n} className="sma-key"><i style={{ background: SMA_COLORS[n] }} />{n}</span>
          ))}
          {props.toggles?.map((t) => (
            <button key={t.key} className="chip" aria-pressed={t.on} onClick={() => props.onToggle?.(t.key)}>{t.label}</button>
          ))}
        </div>
      </div>
      <div ref={el} className="chart-canvas" />
    </section>
  );
}
