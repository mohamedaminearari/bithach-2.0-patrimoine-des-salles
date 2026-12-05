'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Cctv, Cpu, DoorOpen, MapPin, Phone, Play, Send, ShieldCheck, Square, Users, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { cn } from '@/lib/utils';
import { useI18n } from '@/providers/i18n-provider';

/**
 * Campus Vision — hallway camera with in-browser person detection (TensorFlow.js COCO-SSD),
 * camera placement and a door-request message for the faculty head.
 * Video never leaves the browser; the alert is only prepared, not sent.
 */

// Demo configuration — replace with the faculty's real layout.
const CAMERA = { id: 'CAM-02', bloc: 'Bloc B', floor: 'F1', wing: { fr: 'Aile est', en: 'East wing', ar: 'الجناح الشرقي' } };
const DOOR = { id: 'D-04', name: { fr: 'Entrée couloir est', en: 'East hallway entrance', ar: 'مدخل الرواق الشرقي' } };
const FACULTY_HEAD_PHONE = '0778126636';

const SCRIPTS = [
  'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
  'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js',
];

interface Detection {
  bbox: [number, number, number, number];
  class: string;
  score: number;
}
interface CocoModel {
  detect: (input: HTMLVideoElement) => Promise<Detection[]>;
}
declare global {
  interface Window {
    cocoSsd?: { load: (opts: { base: string }) => Promise<CocoModel> };
  }
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
}

let modelPromise: Promise<CocoModel> | null = null;
function loadModel(): Promise<CocoModel> {
  modelPromise ??= (async () => {
    for (const src of SCRIPTS) await loadScript(src);
    if (!window.cocoSsd) throw new Error('coco-ssd unavailable');
    return window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
  })().catch((e) => {
    modelPromise = null;
    throw e;
  });
  return modelPromise;
}

type ModelState = 'loading' | 'ready' | 'error';
type CamState = 'standby' | 'live' | 'denied';

export default function SurveillancePage() {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const modelRef = useRef<CocoModel | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const runningRef = useRef(false);
  const thresholdRef = useRef(0.6);

  const [modelState, setModelState] = useState<ModelState>('loading');
  const [camState, setCamState] = useState<CamState>('standby');
  const [people, setPeople] = useState(0);
  const [threshold, setThreshold] = useState(0.6);
  const [lastFrame, setLastFrame] = useState<string | null>(null);
  const [action, setAction] = useState<'open' | 'close'>('open');
  const [preparedAlert, setPreparedAlert] = useState<string | null>(null);

  thresholdRef.current = threshold;

  useEffect(() => {
    let cancelled = false;
    loadModel()
      .then((m) => {
        if (cancelled) return;
        modelRef.current = m;
        setModelState('ready');
      })
      .catch(() => !cancelled && setModelState('error'));
    return () => {
      cancelled = true;
    };
  }, []);

  const fitCanvas = useCallback(() => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c) return;
    const r = v.getBoundingClientRect();
    c.width = Math.round(r.width * devicePixelRatio);
    c.height = Math.round(r.height * devicePixelRatio);
  }, []);

  const draw = useCallback((items: Detection[]) => {
    const v = videoRef.current;
    const c = canvasRef.current;
    const ctx = c?.getContext('2d');
    if (!v || !c || !ctx || !v.videoWidth) return;
    const dpr = devicePixelRatio;
    const sx = c.width / v.videoWidth;
    const sy = c.height / v.videoHeight;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.lineWidth = 2.5 * dpr;
    ctx.font = `600 ${12 * dpr}px system-ui, sans-serif`;
    for (const p of items) {
      const [x, y, w, h] = p.bbox;
      const bx = x * sx;
      const by = y * sy;
      ctx.strokeStyle = '#60a5fa';
      ctx.fillStyle = 'rgba(37, 99, 235, 0.14)';
      ctx.strokeRect(bx, by, w * sx, h * sy);
      ctx.fillRect(bx, by, w * sx, h * sy);
      const label = `${Math.round(p.score * 100)}%`;
      const tw = ctx.measureText(label).width + 12 * dpr;
      const ly = Math.max(0, by - 22 * dpr);
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(bx, ly, tw, 20 * dpr);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, bx + 6 * dpr, ly + 14 * dpr);
    }
  }, []);

  const loop = useCallback(async () => {
    let busy = false;
    const tick = async () => {
      if (!runningRef.current) return;
      const v = videoRef.current;
      const model = modelRef.current;
      if (!busy && v && model && v.readyState >= 2) {
        busy = true;
        try {
          const found = (await model.detect(v)).filter((d) => d.class === 'person' && d.score >= thresholdRef.current);
          if (runningRef.current) {
            draw(found);
            setPeople(found.length);
            setLastFrame(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
          }
        } catch {
          /* skip this frame */
        } finally {
          busy = false;
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [draw]);

  const stop = useCallback(() => {
    runningRef.current = false;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    const c = canvasRef.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setPeople(0);
    setLastFrame(null);
    setCamState('standby');
  }, []);

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      streamRef.current = stream;
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play();
      runningRef.current = true;
      setCamState('live');
      fitCanvas();
      loop();
    } catch {
      setCamState('denied');
    }
  };

  // Release the camera when leaving the page; keep the overlay sized to the video.
  useEffect(() => {
    const onResize = () => runningRef.current && fitCanvas();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      stop();
    };
  }, [fitCanvas, stop]);

  const live = camState === 'live';
  const location = `${CAMERA.bloc} · ${t(CAMERA.wing)} · ${CAMERA.floor}`;

  const prepareAlert = () => {
    const verb = action === 'open' ? t({ fr: 'ouvrir', en: 'open', ar: 'فتح' }) : t({ fr: 'fermer', en: 'close', ar: 'غلق' });
    const frRequest = action === 'open' ? 'Merci d’ouvrir' : 'Merci de fermer';
    setPreparedAlert(
      t({
        fr: `${frRequest} la porte ${DOOR.id} (${location}). Caméra ${CAMERA.id}.`,
        en: `Please ${verb} door ${DOOR.id} (${location}). Camera ${CAMERA.id}.`,
        ar: `يرجى ${verb} الباب ${DOOR.id} (${location}). الكاميرا ${CAMERA.id}.`,
      }),
    );
  };

  return (
    <>
      <PageHeader
        title="Campus Vision"
        description={t({ fr: 'Surveillance des couloirs et accès.', en: 'Hallway monitoring and access.', ar: 'مراقبة الأروقة والمداخل.' })}
        meta={
          <span className="inline-flex items-center gap-1.5 rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-medium text-success-700">
            <ShieldCheck className="size-3.5" />
            {t({ fr: 'Vidéo traitée localement', en: 'Video processed locally', ar: 'معالجة الفيديو محليًا' })}
          </span>
        }
      />

      {/* Summary */}
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <SummaryCard icon={MapPin} tone="teal" label={t({ fr: 'Emplacement', en: 'Location', ar: 'الموقع' })} value={`${CAMERA.bloc} · ${t({ fr: 'Couloir', en: 'Hallway', ar: 'الرواق' })}`} />
        <SummaryCard
          icon={Video}
          tone="blue"
          label={t({ fr: 'Caméra', en: 'Camera', ar: 'الكاميرا' })}
          value={
            live
              ? t({ fr: 'En direct', en: 'Live', ar: 'مباشر' })
              : camState === 'denied'
                ? t({ fr: 'Accès refusé', en: 'Access denied', ar: 'تم رفض الوصول' })
                : t({ fr: 'En veille', en: 'Standby', ar: 'في وضع الانتظار' })
          }
        />
        <SummaryCard icon={Users} tone="violet" label={t({ fr: 'Personnes détectées', en: 'People detected', ar: 'الأشخاص المرصودون' })} value={String(people)} big />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        {/* Live monitor */}
        <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface shadow-xs xl:col-span-2">
          <header className="flex items-center justify-between gap-3 px-5 pb-3 pt-4">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">{t({ fr: 'Caméra du couloir', en: 'Hallway camera', ar: 'كاميرا الرواق' })}</h2>
              <p className="text-xs text-muted">{t({ fr: 'Détection de personnes par IA', en: 'AI person detection', ar: 'رصد الأشخاص بالذكاء الاصطناعي' })}</p>
            </div>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide',
                live ? 'bg-danger-50 text-danger-600' : 'bg-subtle text-muted',
              )}
            >
              <span className={cn('size-1.5 rounded-full', live ? 'animate-pulse bg-danger-500' : 'bg-faint')} />
              {live ? 'LIVE' : 'OFFLINE'}
            </span>
          </header>

          <div className="relative mx-5 aspect-video overflow-hidden rounded-xl bg-[#0b1b4d]">
            <video ref={videoRef} autoPlay muted playsInline className={cn('size-full object-cover', !live && 'invisible')} />
            <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 size-full" />
            {!live && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
                <div className="pointer-events-none absolute -top-20 start-10 size-72 rounded-full bg-brand-500/40 blur-[90px]" aria-hidden />
                <span className="relative flex size-14 items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/20">
                  <Cctv className="size-7" />
                </span>
                <p className="relative text-sm font-semibold">
                  {camState === 'denied'
                    ? t({ fr: 'Autorisez l’accès à la caméra', en: 'Allow camera access', ar: 'اسمح بالوصول إلى الكاميرا' })
                    : t({ fr: 'Caméra inactive', en: 'Camera inactive', ar: 'الكاميرا متوقفة' })}
                </p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 flex justify-between bg-gradient-to-t from-black/60 to-transparent px-3 pb-2 pt-6 text-[11px] font-semibold text-white">
              <span>{CAMERA.id}</span>
              <span className="tabular">{lastFrame ?? t({ fr: 'VUE LOCALE', en: 'LOCAL VIEW', ar: 'عرض محلي' })}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 px-5 py-4">
            <Button variant="primary" icon={<Play className="size-4" />} disabled={modelState !== 'ready' || live} onClick={start}>
              {t({ fr: 'Démarrer', en: 'Start', ar: 'تشغيل' })}
            </Button>
            <Button icon={<Square className="size-3.5" />} disabled={!live} onClick={stop}>
              {t({ fr: 'Arrêter', en: 'Stop', ar: 'إيقاف' })}
            </Button>
            <label className="ms-auto flex items-center gap-2 text-xs font-medium text-muted">
              {t({ fr: 'Confiance', en: 'Confidence', ar: 'الثقة' })}
              <select
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                className="h-8 rounded-md border border-line-strong bg-surface px-2 text-[13px] text-ink focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100"
              >
                <option value={0.45}>45 %</option>
                <option value={0.6}>60 %</option>
                <option value={0.75}>75 %</option>
              </select>
            </label>
          </div>
          <footer className="flex items-center gap-2 border-t border-line px-5 py-2.5 text-xs text-muted">
            <Cpu className="size-3.5" />
            {modelState === 'loading' && t({ fr: 'Chargement du modèle IA…', en: 'Loading AI model…', ar: 'جارٍ تحميل نموذج الذكاء الاصطناعي…' })}
            {modelState === 'ready' && t({ fr: 'Modèle IA prêt', en: 'AI model ready', ar: 'النموذج جاهز' })}
            {modelState === 'error' && (
              <span className="text-danger-600">{t({ fr: 'Modèle indisponible (connexion ?)', en: 'Model unavailable (offline?)', ar: 'النموذج غير متاح (الاتصال؟)' })}</span>
            )}
          </footer>
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          {/* Camera placement */}
          <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-xs">
            <div className="relative flex h-28 items-center justify-center overflow-hidden bg-brand-50">
              <div
                className="absolute inset-0 opacity-60"
                style={{
                  backgroundImage:
                    'linear-gradient(var(--color-brand-100) 1px, transparent 1px), linear-gradient(90deg, var(--color-brand-100) 1px, transparent 1px)',
                  backgroundSize: '18px 18px',
                }}
                aria-hidden
              />
              <span className="relative flex size-11 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg shadow-brand-600/30 ring-4 ring-white">
                <Cctv className="size-5" />
              </span>
              <span className="absolute bottom-2 start-3 text-[11px] font-bold uppercase tracking-wider text-brand-700">{location}</span>
            </div>
            <div className="p-5">
              <h2 className="mb-3 text-[15px] font-semibold text-ink">{t({ fr: 'Emplacement de la caméra', en: 'Camera placement', ar: 'موقع الكاميرا' })}</h2>
              <Details
                rows={[
                  [t({ fr: 'Caméra', en: 'Camera', ar: 'الكاميرا' }), CAMERA.id],
                  [t({ fr: 'Bloc', en: 'Block', ar: 'الجناح' }), CAMERA.bloc],
                  [t({ fr: 'Étage', en: 'Floor', ar: 'الطابق' }), t({ fr: 'Rez-de-chaussée (F1)', en: 'Ground floor (F1)', ar: 'الطابق الأرضي (F1)' })],
                  [t({ fr: 'Zone', en: 'Area', ar: 'المنطقة' }), `${t({ fr: 'Couloir', en: 'Hallway', ar: 'الرواق' })} · ${t(CAMERA.wing)}`],
                ]}
              />
            </div>
          </section>

          {/* Door request */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-xs">
            <div className="mb-4 flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-md shadow-orange-500/25">
                <DoorOpen className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700">{t({ fr: 'Porte', en: 'Door', ar: 'الباب' })} {DOOR.id}</p>
                <h2 className="text-[15px] font-semibold text-ink">{t(DOOR.name)}</h2>
              </div>
            </div>

            <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="door-action">
              {t({ fr: 'Demande au chef de faculté', en: 'Request to the faculty head', ar: 'طلب إلى رئيس الكلية' })}
            </label>
            <select
              id="door-action"
              value={action}
              onChange={(e) => {
                setAction(e.target.value as 'open' | 'close');
                setPreparedAlert(null);
              }}
              className="mb-3 h-9 w-full rounded-md border border-line-strong bg-surface px-2.5 text-sm text-ink focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100"
            >
              <option value="open">{t({ fr: `Ouvrir la porte ${DOOR.id}`, en: `Open door ${DOOR.id}`, ar: `فتح الباب ${DOOR.id}` })}</option>
              <option value="close">{t({ fr: `Fermer la porte ${DOOR.id}`, en: `Close door ${DOOR.id}`, ar: `غلق الباب ${DOOR.id}` })}</option>
            </select>
            <Button variant="primary" className="w-full" icon={<Send className="size-4 rtl:-scale-x-100" />} onClick={prepareAlert}>
              {t({ fr: 'Préparer l’alerte', en: 'Prepare alert', ar: 'تحضير التنبيه' })}
            </Button>

            {preparedAlert && (
              <div className="mt-3 animate-fade-in rounded-xl bg-subtle p-3 text-[13px] text-ink-2" aria-live="polite">
                <p>{preparedAlert}</p>
                <p className="mt-1 text-[11px] text-muted">
                  {t({ fr: 'Non envoyée : aucun service de messagerie relié.', en: 'Not sent: no messaging service connected.', ar: 'لم يُرسل: لا توجد خدمة رسائل مرتبطة.' })}
                </p>
              </div>
            )}

            <a
              href={`tel:${FACULTY_HEAD_PHONE}`}
              className="mt-3 flex items-center gap-3 rounded-xl border border-line p-3 transition-colors hover:border-brand-200 hover:bg-brand-50"
            >
              <span className="flex size-9 items-center justify-center rounded-lg bg-brand-100 text-brand-700">
                <Phone className="size-4" />
              </span>
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block text-[11px] text-muted">{t({ fr: 'Appeler le chef de faculté', en: 'Call the faculty head', ar: 'الاتصال برئيس الكلية' })}</span>
                <span className="block text-sm font-semibold text-ink tabular" dir="ltr">
                  0778 126 636
                </span>
              </span>
            </a>
          </section>
        </div>
      </div>
    </>
  );
}

const SUMMARY_TONES = {
  blue: 'from-blue-500 to-indigo-600 shadow-blue-500/25',
  teal: 'from-teal-400 to-cyan-600 shadow-teal-500/25',
  violet: 'from-violet-500 to-fuchsia-600 shadow-violet-500/25',
} as const;

function SummaryCard({ icon: Icon, tone, label, value, big }: { icon: LucideIcon; tone: keyof typeof SUMMARY_TONES; label: string; value: string; big?: boolean }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-line bg-surface p-4 shadow-xs">
      <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md', SUMMARY_TONES[tone])}>
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted">{label}</p>
        <p className={cn('truncate font-semibold text-ink tabular', big ? 'text-2xl leading-tight' : 'text-[15px]')}>{value}</p>
      </div>
    </div>
  );
}

function Details({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="divide-y divide-line text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 py-2">
          <dt className="text-muted">{k}</dt>
          <dd className="text-end font-medium text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
