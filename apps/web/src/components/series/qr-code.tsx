'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Skeleton } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';

/**
 * Renders a QR code locally (no third-party service). The encoded value is the absolute
 * check-in URL built from an opaque server token: it contains no personal data.
 */
export function QrCode({ path, size = 220, className }: { path: string; size?: number; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const url = typeof window === 'undefined' ? path : `${window.location.origin}${path}`;

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: size * 2, color: { dark: '#121826', light: '#ffffff' } })
      .then((data) => !cancelled && setSrc(data))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [url, size]);

  if (error) return <p className="text-sm text-danger-700">Impossible de générer le QR code.</p>;
  if (!src) return <Skeleton className={cn('rounded-lg', className)} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- generated data URL, not a remote image
    <img src={src} width={size} height={size} alt="QR code de confirmation de la réservation" className={cn('rounded-lg border border-line bg-white p-2', className)} />
  );
}

/** Absolute check-in URL (also shown as text so the code can be typed or shared). */
export function checkInUrl(path: string): string {
  return typeof window === 'undefined' ? path : `${window.location.origin}${path}`;
}
