'use client';
import { useEffect, useState } from 'react';
import type { JobView } from '@cloud-platform/contracts';

export function ReleaseChart({ days }: { days: { label: string; value: number }[] }) {
  const [selected, setSelected] = useState(6);
  const max = Math.max(1, ...days.map((d) => d.value));
  const points = days.map((day, index) => [16 + index * 68, 90 - (day.value / max) * 65]);
  const line = points.map(([x, y]) => x + ',' + y).join(' ');
  return (
    <div className="release-chart">
      <svg
        viewBox="0 0 440 105"
        role="img"
        aria-label={days.map((d) => d.label + ' ' + d.value + ' releases').join(', ')}
      >
        <defs>
          <linearGradient id="plot-fill" x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="#b391ed" stopOpacity=".46" />
            <stop offset="1" stopColor="#9561de" stopOpacity=".04" />
          </linearGradient>
        </defs>
        {[25, 57, 90].map((y) => (
          <path key={y} d={'M12 ' + y + 'H428'} stroke="var(--line)" strokeDasharray="3 5" />
        ))}
        <polygon points={'16,96 ' + line + ' 424,96'} fill="url(#plot-fill)" />
        <polyline
          className="plot-line"
          points={line}
          pathLength="1"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.4"
          strokeLinejoin="round"
        />
        {points.map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={i === selected ? 4.8 : 3}
            fill="var(--panel)"
            stroke="var(--accent)"
            strokeWidth="2"
          />
        ))}
      </svg>
      <div className="day-selector">
        {days.map((day, i) => (
          <button
            key={day.label}
            aria-pressed={i === selected}
            aria-label={day.label + ', ' + day.value + ' releases'}
            onClick={() => setSelected(i)}
          >
            {day.label}
          </button>
        ))}
      </div>
      <small aria-live="polite">
        {days[selected].label} · {days[selected].value} recorded releases
      </small>
    </div>
  );
}

export function JobFlow({ jobs, partial }: { jobs: JobView[]; partial: boolean }) {
  return (
    <div className="job-flow" aria-label="Thumbnail execution stages in the latest job pages">
      {[
        ['Upload', 'pending'],
        ['Queue', 'queued'],
        ['Worker', 'processing'],
        ['Output', 'completed'],
      ].map(([name, status], i) => (
        <div key={status}>
          <svg
            viewBox="0 0 24 24"
            width="22"
            height="22"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden
          >
            <path
              d={
                [
                  'M4 16v4h16v-4M12 16V4m-5 5 5-5 5 5',
                  'M3 5h18v3H3z M3 11h18v3H3z M3 17h18v3H3z',
                  'M8 4h5l-3 7h6l-9 10 3-8H5z',
                  'M3 5h18v14H3z M5 16l4-5 4 3 3-4 3 6',
                ][i]
              }
            />
          </svg>
          <span>
            {name}
            <small>
              {partial
                ? 'Unavailable'
                : jobs.filter((j) => j.status === status).length + ' ' + status}
            </small>
          </span>
        </div>
      ))}
    </div>
  );
}

export function Metric({ value }: { value: string | number }) {
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    setPulse(true);
    const t = setTimeout(() => setPulse(false), 380);
    return () => clearTimeout(t);
  }, [value]);
  return <strong className={pulse ? 'metric-change' : ''}>{value}</strong>;
}
