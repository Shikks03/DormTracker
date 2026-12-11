import { useEffect, useMemo, useState } from 'react';
import { forecastAvg } from '../data/weather';
import { formatTime } from '../domain/dates';
import { chooseModel, estimate, hoursPerStart, MIN_OBSERVATIONS, referenceSetting } from '../domain/model';
import { formatMoney } from '../domain/money';
import type { Observation } from '../domain/observations';
import { lastSetpoint, plannedStart } from '../domain/sessions';
import { mean } from '../domain/stats';
import type { AcSession, Settings } from '../domain/types';

interface Props {
  observations: Observation[];
  sessions: AcSession[];
  settings: Settings;
  now: number;
}

const nightsText = (n: number) => `${n} night${n === 1 ? '' : 's'}`;

function rangeText([lo, hi]: [number, number]): string {
  const [a, b] = [lo.toFixed(1), hi.toFixed(1)];
  return a === b ? 'Usually within 0.1 kWh of that.' : `Usually ${a} to ${b} kWh.`;
}

function medianHours(observations: Observation[], setpoint: number | null): number {
  const hs = observations.filter((o) => o.setpoint === setpoint).map(hoursPerStart).sort((a, b) => a - b);
  return hs.length ? Math.round(hs[Math.floor(hs.length / 2)] * 2) / 2 : 8;
}

export function EstimateCard({ observations, sessions, settings, now }: Props) {
  const reference = referenceSetting(observations);
  const [setpoint, setSetpoint] = useState(reference ?? lastSetpoint(sessions, []) ?? 24);
  const [hours, setHours] = useState(() => Math.max(0.5, medianHours(observations, reference)));
  const [forecast, setForecast] = useState<number | null>(null);

  const choice = useMemo(() => chooseModel(observations, setpoint), [observations, setpoint]);
  const usesHeat = choice?.model.heat ?? false;
  const start = plannedStart(sessions, now);
  const startHour = Math.floor(start / 3_600_000) * 3_600_000; // the forecast is hourly: don't refetch every tick
  const { location } = settings;

  useEffect(() => {
    let current = true;
    setForecast(null);
    if (usesHeat && location) {
      void forecastAvg(location, startHour, hours).then((t) => { if (current) setForecast(t); });
    }
    return () => { current = false; };
  }, [usesHeat, location?.lat, location?.lon, startHour, hours]);

  const recent = observations.filter((o) => o.outdoor !== null).slice(-3).map((o) => o.outdoor as number);
  const outdoor = forecast ?? (recent.length ? mean(recent) : null);
  const result = choice && estimate(choice, hours, usesHeat ? outdoor : null);
  const atSetting = observations.filter((o) => o.setpoint === setpoint);
  const money = (kWh: number) => (settings.pricePerKWh > 0 ? `, ${formatMoney(kWh * settings.pricePerKWh, settings.currency)}` : '');

  return (
    <div className="card stack">
      <h2>What will it use?</h2>
      <div className="row">
        <Stepper label="AC setting" value={setpoint} unit="°C" step={1} min={10} max={35} onChange={setSetpoint} />
        <Stepper label="Hours on" value={hours} unit=" h" step={0.5} min={0.5} max={24} onChange={setHours} />
      </div>
      {choice && result ? (
        <div>
          <p className="estimate">{setpoint}°C for {hours} h: <b>about {result.kWh.toFixed(1)} kWh{money(result.kWh)}</b></p>
          {result.range ? (
            <p className="muted">{rangeText(result.range)} Based on {nightsText(choice.model.nights)}.</p>
          ) : (
            <p className="flag">
              Rough guess: you have {atSetting.length ? nightsText(atSetting.reduce((a, o) => a + o.nights, 0)) : 'no nights'} at {setpoint}°C, so this is based on {choice.model.setpoint}°C.
            </p>
          )}
          {usesHeat && outdoor !== null && (
            <p className="muted">
              Assumes a {formatTime(new Date(start).toISOString())} start and {Math.round(outdoor)}°C outside ({forecast !== null ? 'forecast' : 'recent nights'}).
            </p>
          )}
          {result.warnings.map((w) => <p key={w} className="flag">{w}</p>)}
        </div>
      ) : (
        <p className="muted">{notEnough(setpoint, atSetting.length)}</p>
      )}
    </div>
  );
}

function notEnough(setpoint: number, have: number): string {
  const left = MIN_OBSERVATIONS - have;
  if (left <= 0) return `No usage was measured at ${setpoint}°C, so there is nothing to estimate from.`;
  if (have === 0) return `Not enough data for ${setpoint}°C. Use it for ${MIN_OBSERVATIONS} nights to get an estimate.`;
  return `Not enough data for ${setpoint}°C yet. ${left} more reading${left === 1 ? '' : 's'} with AC times needed.`;
}

interface StepperProps {
  label: string;
  value: number;
  unit: string;
  step: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}

function Stepper({ label, value, unit, step, min, max, onChange }: StepperProps) {
  return (
    <div className="grow stepper" role="group" aria-label={label}>
      <small className="muted">{label}</small>
      <div className="row">
        <button className="btn icon" aria-label={`Less: ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>−</button>
        <b className="num grow" aria-live="polite">{value}{unit}</b>
        <button className="btn icon" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>+</button>
      </div>
    </div>
  );
}
