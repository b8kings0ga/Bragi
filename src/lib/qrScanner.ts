import {
  CapacitorBarcodeScanner,
  CapacitorBarcodeScannerAndroidScanningLibrary,
  CapacitorBarcodeScannerCameraDirection,
  CapacitorBarcodeScannerScanOrientation,
  CapacitorBarcodeScannerTypeHint,
} from '@capacitor/barcode-scanner';

export async function scanQrCode(): Promise<string | null> {
  try {
    const result = await CapacitorBarcodeScanner.scanBarcode({
      hint: CapacitorBarcodeScannerTypeHint.QR_CODE,
      cameraDirection: CapacitorBarcodeScannerCameraDirection.BACK,
      scanOrientation: CapacitorBarcodeScannerScanOrientation.PORTRAIT,
      scanInstructions: 'Scan a DiveHubs QR code',
      scanButton: false,
      scanText: 'Align QR code inside the frame',
      android: {
        scanningLibrary: CapacitorBarcodeScannerAndroidScanningLibrary.ZXING,
      },
      web: {
        showCameraSelection: false,
        scannerFPS: 10,
      },
    });
    return result.ScanResult?.trim() || null;
  } catch {
    return null;
  } finally {
    cleanupScannerDom();
  }
}

function cleanupScannerDom(): void {
  const webScanner = window as typeof window & {
    OSBarcodeWebScanner?: { stop?: () => Promise<void> | void } | null;
  };
  void webScanner.OSBarcodeWebScanner?.stop?.();
  webScanner.OSBarcodeWebScanner = null;
  document.getElementById('cap-os-barcode-scanner-container')?.remove();
  document.getElementById('custom-style-os-cap-barcode')?.remove();
}
