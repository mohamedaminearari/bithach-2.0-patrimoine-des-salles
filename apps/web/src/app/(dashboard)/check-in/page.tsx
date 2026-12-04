'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, KeyRound, ScanLine } from 'lucide-react';
import type { CheckinVerification } from '@r13/shared';
import { api } from '@/lib/api-client';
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
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setScanning(false);
  }, []);
  useEffect(() => stop, [stop]);

  const verify = useCallback(
    async (value: string) => {
      const t = extractToken(value);
      if (!t) {
        toast({ title: 'Code non reconnu', description: 'Ce QR code n’est pas une confirmation R13.', tone: 'error' });
        return;
      }
      setBusy(true);
      setToken(t);
      try {
        setResult(await api.post<CheckinVerification>('/check-in/verify', { token: t }));
      } catch (err) {
        toast({ title: 'Vérification impossible', description: err instanceof Error ? err.message : undefined, tone: 'error' });
      } finally {
        setBusy(false);
      }
    },
    [toast],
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
      setCameraError(err instanceof Error && err.name === 'NotAllowedError' ? 'Accès à la caméra refusé.' : 'Caméra indisponible sur cet appareil.');
    }
  }

  async function checkIn() {
    if (!token) return;
    setBusy(true);
    try {
      setResult(await api.post<CheckinVerification>('/check-in', { token }));
      toast({ title: 'Présence enregistrée', tone: 'success' });
    } catch (err) {
      toast({ title: 'Enregistrement refusé', description: err instanceof Error ? err.message : undefined, tone: 'error' });
      void verify(token);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Contrôle de présence"
        description="Scannez le QR code de confirmation d’une réservation pour vérifier sa validité et enregistrer la présence. Aucune donnée personnelle n’est lue dans le code."
      />
      <div className="grid gap-6 md:grid-cols-2">
        <Panel title="Scanner">
          <div className="relative aspect-square overflow-hidden rounded-lg bg-ink">
            <video ref={videoRef} className="size-full object-cover" muted playsInline aria-label="Flux de la caméra" />
            {!scanning && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white/80">
                <ScanLine className="size-8" />
                {supported ? 'Activez la caméra puis visez le QR code.' : 'Le scan intégré n’est pas pris en charge par ce navigateur : utilisez l’appareil photo du téléphone (le lien s’ouvre directement) ou saisissez le code.'}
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
                Arrêter
              </Button>
            ) : (
              <Button className="w-full" variant="primary" icon={<Camera className="size-4" />} disabled={!supported} onClick={start}>
                Activer la caméra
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
            <Field label="Lien ou code de confirmation">
              {(p) => <Input {...p} value={manual} onChange={(e) => setManual(e.target.value)} placeholder="https://…/check-in/…" />}
            </Field>
            <Button type="submit" className="w-full" icon={<KeyRound className="size-4" />} disabled={!manual.trim()} loading={busy && !scanning}>
              Vérifier
            </Button>
          </form>
        </Panel>

        <Panel title="Résultat">
          {result ? (
            <CheckinResult verification={result} onCheckIn={checkIn} checkingIn={busy} />
          ) : (
            <p className="py-10 text-center text-sm text-muted">Le résultat du scan s’affiche ici.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
