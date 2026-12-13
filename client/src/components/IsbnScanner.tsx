import { useEffect, useRef, useState } from 'react';
import { Modal } from './ui';

// BarcodeDetector is not in TS lib types; minimal local shape.
interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
interface BarcodeDetectorCtor {
  new (opts?: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}
const detectorCtor = (): BarcodeDetectorCtor | undefined =>
  (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;

// ponytail: native BarcodeDetector only (Chromium/Android). Hidden elsewhere; add a JS decoder if Firefox/iOS scanning is needed.
// getUserMedia needs a secure context (HTTPS or localhost); mediaDevices is undefined otherwise, so this is false there.
// eslint-disable-next-line react-refresh/only-export-components
export const scannerSupported = (): boolean =>
  typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

/** scannerSupported() plus an async check that ean_13 is a supported format. Use to show/hide Scan buttons. */
// eslint-disable-next-line react-refresh/only-export-components
export function useScannerSupported(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!scannerSupported()) return;
    let live = true;
    detectorCtor()?.getSupportedFormats?.()
      .then(f => { if (live) setOk(f.includes('ean_13')); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  return ok;
}

interface Props { open: boolean; onClose: () => void; onDetected: (code: string) => void }

export default function IsbnScanner({ open, onClose, onDetected }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const cb = useRef({ onClose, onDetected });
  cb.current = { onClose, onDetected };

  useEffect(() => {
    if (!open) return;
    setError(null);
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const stop = () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach(t => t.stop());
      stream = null;
    };

    (async () => {
      try {
        const Ctor = detectorCtor();
        if (!Ctor || !navigator.mediaDevices?.getUserMedia) throw new Error('Barcode scanning is not supported (camera needs HTTPS).');
        const detector = new Ctor({ formats: ['ean_13', 'ean_8', 'upc_a'] });
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped) { s.getTracks().forEach(t => t.stop()); return; }
        stream = s;
        const video = videoRef.current;
        if (!video) throw new Error('Camera preview unavailable');
        video.srcObject = s;
        await video.play();
        const tick = async () => {
          if (stopped) return;
          try {
            const codes = await detector.detect(video);
            if (stopped) return;
            if (codes.length) {
              stop();
              cb.current.onDetected(codes[0].rawValue);
              cb.current.onClose();
              return;
            }
          } catch { /* frame not ready */ }
          if (!stopped) raf = requestAnimationFrame(tick);
        };
        tick();
      } catch (e) {
        stop();
        setError(e instanceof Error && e.message ? `Camera unavailable: ${e.message}` : 'Camera unavailable');
      }
    })();

    return stop;
  }, [open]);

  return (
    <Modal open={open} onClose={onClose} title="Scan ISBN barcode" size="sm">
      {error
        ? <p role="alert" className="text-red-600">{error}</p>
        : <video ref={videoRef} className="w-full rounded" muted playsInline aria-label="Camera preview" />}
    </Modal>
  );
}
