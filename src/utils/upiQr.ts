import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function buildUpiPayUrl(params: {
  upiId: string;
  payeeName?: string;
  amount?: number;
  purpose: string;
}): string {
  const pa = String(params.upiId || 'send2ayush@fam').trim() || 'send2ayush@fam';
  const pn = String(params.payeeName || 'Encore XOSINT').trim() || 'Encore XOSINT';
  const cleanPurpose = String(params.purpose || '').trim();
  const amtNum = Number(params.amount);
  const amPart = Number.isFinite(amtNum) && amtNum > 0 ? `&am=${amtNum.toFixed(2)}` : '';
  const encodedPurpose = encodeURIComponent(cleanPurpose);
  return `upi://pay?pa=${pa}&pn=${encodeURIComponent(pn)}${amPart}&cu=INR&tr=${encodedPurpose}&tn=${encodedPurpose}`;
}

export function useLocalQrDataUrl(upiUrl: string): string {
  const fallbackUrl = upiUrl
    ? `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(upiUrl)}`
    : '';
  const [dataUrl, setDataUrl] = useState<string>(fallbackUrl);

  useEffect(() => {
    let active = true;
    if (!upiUrl) {
      setDataUrl('');
      return;
    }

    QRCode.toDataURL(upiUrl, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl(fallbackUrl);
      });

    return () => {
      active = false;
    };
  }, [upiUrl, fallbackUrl]);

  return dataUrl || fallbackUrl;
}
