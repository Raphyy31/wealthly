// QR code généré localement (SVG en data URL). Avant, l'URI otpauth://… —
// qui contient le SECRET 2FA — partait chez un service tiers
// (api.qrserver.com) pour fabriquer l'image : n'importe quel intermédiaire
// pouvait ensuite générer les codes de l'utilisateur.
import qrcode from 'qrcode-generator';

export function qrSvgDataUrl(text, { cellSize = 4, margin = 2 } = {}) {
  if (!text) return '';
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const svg = qr.createSvgTag({ cellSize, margin, scalable: true });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
