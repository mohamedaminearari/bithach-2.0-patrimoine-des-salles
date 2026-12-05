'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, KeyRound, ScanLine } from 'lucide-react';
import type { CheckinVerification } from '@r13/shared';
import { api } from '@/lib/api-client';
import { useI18n } from '@/providers/i18n-provider';
import { CheckinResult, extractToken } from '@/components/series/checkin-result';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import { Alert } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

/** Minimal typing of the Shape Detection API (Chromium, Android, macOS Safari). */
interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (options: { formats: string[] }) => BarcodeDetectorLike;

function getDetector(): BarcodeDetectorCtor | null {
  const ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return ctor ?? null;
}

export default function CheckinScannerPage() {
  const { m, t } = useI18n();
  const toast = useToast();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [result, setResult] = useState<CheckinVerification | null>(null);
  const [busy, setBusy] = useState(false);
  const supported = typeof window !== 'undefined' && !!getDetector() && !!navigator.mediaDevices?.getUserMedia;

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setScanning(false);
  }, []);
  useEffect(() => stop, [stop]);

  const verify = useCallback(
    async (value: string) => {
      const extracted = extractToken(value);
      if (!extracted) {
        toast({
          title: t({ fr: 'Code non reconnu', en: 'Unrecognised code', ar: 'رمز غير معروف' }),
          description: t({
            fr: 'Ce QR code n’est pas une confirmation R13.',
            en: 'This QR code is not an R13 confirmation.',
            ar: 'رمز الاستجابة السريعة هذا ليس تأكيدًا من R13.',
          }),
          tone: 'error',
        });
        return;
      }
      setBusy(true);
      setToken(extracted);
      try {
        setResult(await api.post<CheckinVerification>('/check-in/verify', { token: extracted }));
      } catch (err) {
        toast({
          title: t({ fr: 'Vérification impossible', en: 'Verification failed', ar: 'تعذّر التحقق' }),
          description: err instanceof Error ? err.message : undefined,
          tone: 'error',
        });
      } finally {
        setBusy(false);
      }
    },
    [toast, t],
  );

  async function start() {
    const Detector = getDetector();
    if (!Detector) return;
    setCameraError(null);
    setResult(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanning(true);
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play();
      const detector = new Detector({ formats: ['qr_code'] });
      const tick = async () => {
        if (!streamRef.current) return;
        try {
          const codes = await detector.detect(video);
          if (codes[0]?.rawValue) {
            stop();
            await verify(codes[0].rawValue);
            return;
          }
        } catch {
          /* frame not ready */
        }
        requestAnimationFrame(() => void tick());
      };
      void tick();
    } catch (err) {
      stop();
      setCameraError(
        err instanceof Error && err.name === 'NotAllowedError'
          ? t({ fr: 'Accès à la caméra refusé.', en: 'Camera access denied.', ar: 'تم رفض الوصول إلى الكاميرا.' })
          : t({ fr: 'Caméra indisponible sur cet appareil.', en: 'Camera unavailable on this device.', ar: 'الكاميرا غير متاحة على هذا الجهاز.' }),
      );
    }
  }

  async function checkIn() {
    if (!token) return;
    setBusy(true);
    try {
      setResult(await api.post<CheckinVerification>('/check-in', { token }));
      toast({ title: t({ fr: 'Présence enregistrée', en: 'Attendance recorded', ar: 'تم تسجيل الحضور' }), tone: 'success' });
    } catch (err) {
      toast({
        title: t({ fr: 'Enregistrement refusé', en: 'Check-in refused', ar: 'تم رفض تسجيل الحضور' }),
        description: err instanceof Error ? err.message : undefined,
        tone: 'error',
      });
      void verify(token);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title={m.nav.checkIn}
        description={t({
          fr: 'Scannez le QR code de confirmation d’une réservation pour vérifier sa validité et enregistrer la présence. Aucune donnée personnelle n’est lue dans le code.',
          en: 'Scan a booking confirmation QR code to check its validity and record attendance. No personal data is read from the code.',
          ar: 'امسح رمز الاستجابة السريعة لتأكيد الحجز للتحقق من صلاحيته وتسجيل الحضور. لا تُقرأ أي بيانات شخصية من الرمز.',
        })}
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Panel title={t({ fr: 'Scanner', en: 'Scanner', ar: 'المسح الضوئي' })}>
          <div className="relative aspect-square overflow-hidden rounded-lg bg-ink">
            <video
              ref={videoRef}
              className="size-full object-cover"
              muted
              playsInline
              aria-label={t({ fr: 'Flux de la caméra', en: 'Camera feed', ar: 'بث الكاميرا' })}
            />
            {!scanning && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white/80">
                <ScanLine className="size-8" />
                {supported
                  ? t({
                      fr: 'Activez la caméra puis visez le QR code.',
                      en: 'Turn on the camera, then point it at the QR code.',
                      ar: 'شغّل الكاميرا ثم وجّهها نحو رمز الاستجابة السريعة.',
                    })
                  : t({
                      fr: 'Le scan intégré n’est pas pris en charge par ce navigateur : utilisez l’appareil photo du téléphone (le lien s’ouvre directement) ou saisissez le code.',
                      en: "In-browser scanning is not supported by this browser: use your phone's camera (the link opens directly) or enter the code.",
                      ar: 'المسح المدمج غير مدعوم في هذا المتصفح: استخدم كاميرا الهاتف (يُفتح الرابط مباشرة) أو أدخل الرمز.',
                    })}
              </div>
            )}
            {scanning && <div className="pointer-events-none absolute inset-8 rounded-lg border-2 border-white/80" aria-hidden />}
          </div>
          {cameraError && (
            <div className="mt-3">
              <Alert tone="danger">{cameraError}</Alert>
            </div>
          )}
          <div className="mt-3">
            {scanning ? (
              <Button className="w-full" icon={<CameraOff className="size-4" />} onClick={stop}>
                {t({ fr: 'Arrêter', en: 'Stop', ar: 'إيقاف' })}
              </Button>
            ) : (
              <Button className="w-full" variant="primary" icon={<Camera className="size-4" />} disabled={!supported} onClick={start}>
                {t({ fr: 'Activer la caméra', en: 'Turn on the camera', ar: 'تشغيل الكاميرا' })}
              </Button>
            )}
          </div>
          <form
            className="mt-4 space-y-2 border-t border-line pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void verify(manual);
            }}
          >
            <Field label={t({ fr: 'Lien ou code de confirmation', en: 'Confirmation link or code', ar: 'رابط التأكيد أو رمزه' })}>
              {(p) => (
                <Input
                  {...p}
                  dir="ltr"
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                  placeholder="https://…/check-in/…"
                />
              )}
            </Field>
            <Button type="submit" className="w-full" icon={<KeyRound className="size-4" />} disabled={!manual.trim()} loading={busy && !scanning}>
              {t({ fr: 'Vérifier', en: 'Verify', ar: 'تحقّق' })}
            </Button>
          </form>
        </Panel>

        <Panel title={t({ fr: 'Résultat', en: 'Result', ar: 'النتيجة' })}>
          {result ? (
            <CheckinResult verification={result} onCheckIn={checkIn} checkingIn={busy} />
          ) : (
            <p className="py-10 text-center text-sm text-muted">
              {t({ fr: 'Le résultat du scan s’affiche ici.', en: 'The scan result appears here.', ar: 'تظهر نتيجة المسح هنا.' })}
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
