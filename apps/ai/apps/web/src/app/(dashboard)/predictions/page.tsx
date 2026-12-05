'use client';

import { useEffect, useState } from 'react';

const AI_BASE_URL = process.env.NEXT_PUBLIC_AI_URL ?? 'http://localhost:8001';

interface ForecastPoint {
  date: string;
  weekday: number;
  is_open_day: boolean;
  predicted_value: number;
  lower_bound: number;
  upper_bound: number;
  basis: string;
}

interface ForecastResponse {
  target_metric: 'booked_hours' | 'booking_count';
  model_used: string;
  data_status: string;
  observed_bookings_used: number;
  observed_days: number;
  forecasts: ForecastPoint[];
  evaluation: {
    evaluated: boolean;
    mae: number | null;
    rmse: number | null;
    note: string;
  };
  lstm_readiness: {
    eligible_for_lstm: boolean;
    observed_days: number;
    minimum_days_required: number;
    reason: string;
  };
  warnings: string[];
}

const WEEKDAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

export default function PredictionsPage() {
  const [aiStatus, setAiStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [horizonDays, setHorizonDays] = useState<number>(14);
  const [targetMetric, setTargetMetric] = useState<'booked_hours' | 'booking_count'>('booked_hours');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ForecastResponse | null>(null);

  useEffect(() => {
    fetch(`${AI_BASE_URL}/api/v1/health`)
      .then((res) => (res.ok ? setAiStatus('online') : setAiStatus('offline')))
      .catch(() => setAiStatus('offline'));
  }, []);

  async function runForecast() {
    setLoading(true);
    setError(null);

    try {
      let historicalBookings: Array<{
        starts_at: string;
        ends_at: string;
        status: string;
      }> = [];

      const bookingsRes = await fetch('/api/v1/bookings?pageSize=200', {
        credentials: 'include',
      });

      if (bookingsRes.ok) {
        const raw = await bookingsRes.json();
        const items = Array.isArray(raw) ? raw : raw.items ?? raw.data ?? [];
        historicalBookings = items
          .map((b: Record<string, unknown>) => ({
            starts_at: String(b.startsAt ?? b.starts_at ?? ''),
            ends_at: String(b.endsAt ?? b.ends_at ?? ''),
            status: String(b.status ?? 'confirmed'),
          }))
          .filter((b: { starts_at: string; ends_at: string }) => b.starts_at && b.ends_at);
      }

      const aiRes = await fetch(`${AI_BASE_URL}/api/v1/forecasting/demand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          historical_bookings: historicalBookings,
          horizon_days: horizonDays,
          target_metric: targetMetric,
          preferred_model: 'auto',
        }),
      });

      if (!aiRes.ok) {
        const errBody = await aiRes.json().catch(() => ({}));
        throw new Error(errBody?.error?.message ?? `Erreur AI (${aiRes.status})`);
      }

      const data: ForecastResponse = await aiRes.json();
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de contacter le service IA.');
    } finally {
      setLoading(false);
    }
  }

  const maxPredicted = result
    ? Math.max(...result.forecasts.map((f) => f.predicted_value), 1)
    : 1;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Prévisions de demande (IA)
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Anticipation des heures réservées et de la charge des salles à partir de l&apos;historique R13.
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${
            aiStatus === 'online'
              ? 'bg-emerald-50 text-emerald-800'
              : aiStatus === 'offline'
              ? 'bg-red-50 text-[#A61C24]'
              : 'bg-slate-100 text-slate-600'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              aiStatus === 'online'
                ? 'bg-emerald-600'
                : aiStatus === 'offline'
                ? 'bg-[#A61C24]'
                : 'bg-slate-400'
            }`}
          />
          {aiStatus === 'online'
            ? 'Service IA connecté'
            : aiStatus === 'offline'
            ? 'Service IA hors ligne (port 8001)'
            : 'Vérification IA...'}
        </span>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700">Horizon</label>
            <select
              value={horizonDays}
              onChange={(e) => setHorizonDays(Number(e.target.value))}
              className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value={7}>7 jours</option>
              <option value={14}>14 jours</option>
              <option value={30}>30 jours</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">Indicateur</label>
            <select
              value={targetMetric}
              onChange={(e) => setTargetMetric(e.target.value as 'booked_hours' | 'booking_count')}
              className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="booked_hours">Heures réservées / jour</option>
              <option value="booking_count">Nombre de réservations / jour</option>
            </select>
          </div>

          <button
            onClick={runForecast}
            disabled={loading || aiStatus === 'offline'}
            className="rounded-lg bg-[#0F5132] px-5 py-2 text-sm font-medium text-white transition hover:bg-[#146C43] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? 'Calcul en cours...' : 'Lancer la prévision'}
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-[#FDF2F2] p-3 text-sm text-[#A61C24]">
            {error}
          </div>
        )}
      </div>

      {result && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Modèle actif</p>
              <p className="mt-1 text-base font-semibold text-slate-900">{result.model_used}</p>
              <p className="mt-1 text-xs text-slate-500">
                {result.observed_bookings_used} réservations ({result.observed_days} jours)
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Précision (Holdout)</p>
              <p className="mt-1 text-base font-semibold tabular-nums text-slate-900">
                {result.evaluation.evaluated
                  ? `MAE: ${result.evaluation.mae} · RMSE: ${result.evaluation.rmse}`
                  : 'En attente de ≥ 14 jours'}
              </p>
              <p className="mt-1 text-xs text-slate-500">{result.evaluation.note}</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase text-slate-500">Statut LSTM</p>
              <p className="mt-1 text-base font-semibold text-slate-900">
                {result.lstm_readiness.eligible_for_lstm ? 'Éligible' : 'Baseline active'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {result.lstm_readiness.observed_days} / {result.lstm_readiness.minimum_days_required} jours requis
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Jour</th>
                  <th className="px-4 py-3">Prévision</th>
                  <th className="px-4 py-3">Charge estimée</th>
                  <th className="px-4 py-3">Intervalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {result.forecasts.map((point) => {
                  const pct = Math.round((point.predicted_value / maxPredicted) * 100);
                  return (
                    <tr key={point.date} className={point.is_open_day ? '' : 'bg-slate-50/70 text-slate-400'}>
                      <td className="px-4 py-3 font-medium tabular-nums">{point.date}</td>
                      <td className="px-4 py-3">
                        {WEEKDAYS[point.weekday]}{' '}
                        {!point.is_open_day && (
                          <span className="ml-1 rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">
                            Fermé
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-semibold tabular-nums text-slate-900">
                        {point.predicted_value}{' '}
                        {result.target_metric === 'booked_hours' ? 'h' : 'rés.'}
                      </td>
                      <td className="w-56 px-4 py-3">
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-[#0F5132]"
                            style={{ width: `${point.is_open_day ? pct : 0}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">
                        {point.lower_bound} – {point.upper_bound}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
