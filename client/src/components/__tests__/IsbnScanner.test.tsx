/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { scannerSupported } from '../IsbnScanner';

describe('scannerSupported', () => {
  afterEach(() => { delete (window as any).BarcodeDetector; vi.unstubAllGlobals(); });

  it('is false without BarcodeDetector', () => {
    expect(scannerSupported()).toBe(false);
  });

  it('is true with BarcodeDetector and getUserMedia', () => {
    (window as any).BarcodeDetector = class {};
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
    expect(scannerSupported()).toBe(true);
  });
});
