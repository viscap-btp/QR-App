#!/usr/bin/env node
/**
 * Local stand-in for SAP Forms Service by Adobe — for development and automated tests only.
 * It implements the same two endpoints (OAuth token + /v1/adsRender/pdf), strictly validates the
 * request the app sends (token, base64 XDP with a QR barcode field, base64 XML data) and answers
 * with a small valid PDF that contains the QR text. It does NOT draw a real barcode: rendering
 * the QR image is what the real SAP service does.
 *
 *   node test/mock-forms-service.js            # listens on :4005
 *   ADS_CREDENTIALS='{"uri":"http://localhost:4005","uaa":{"url":"http://localhost:4005","clientid":"qr","clientsecret":"secret"}}' npm start
 */
'use strict';
const http = require('http');

const PORT = Number(process.env.PORT || 4005);
const TOKEN = 'mock-token-' + Date.now();
let lastRequest = null;

function pdfWithText(lines) {
  const esc = (s) => String(s).replace(/[()\\]/g, (c) => '\\' + c).replace(/[^\x20-\x7e]/g, '?');
  const text = lines.map((l, i) => `BT /F1 10 Tf 40 ${780 - i * 14} Td (${esc(l).slice(0, 90)}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    if (req.method === 'POST' && req.url === '/oauth/token') {
      const auth = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
      if (auth !== 'qr:secret' || !/grant_type=client_credentials/.test(raw)) return send(res, 401, { error: 'invalid_client' });
      return send(res, 200, { access_token: TOKEN, token_type: 'bearer', expires_in: 3600 });
    }
    if (req.method === 'POST' && req.url.startsWith('/v1/adsRender/pdf')) {
      if (req.headers.authorization !== 'Bearer ' + TOKEN) return send(res, 401, { message: 'Unauthorized' });
      let b;
      try { b = JSON.parse(raw); } catch (e) { return send(res, 400, { message: 'body is not JSON' }); }
      const xdp = Buffer.from(b.xdpTemplate || '', 'base64').toString('utf8');
      const xml = Buffer.from(b.xmlData || '', 'base64').toString('utf8');
      const problems = [];
      if (!/<barcode type="QRCode"/.test(xdp)) problems.push('XDP has no QRCode barcode field');
      if (/__[A-Z_]+__/.test(xdp)) problems.push('XDP still contains placeholders');
      if (!/<bind match="dataRef" ref="\$\.QRText"\/>/.test(xdp)) problems.push('QR field not bound to QRText');
      const m = xml.match(/<QRText>([\s\S]*)<\/QRText>/);
      if (!m) problems.push('xmlData has no QRText');
      if (b.formType !== 'print') problems.push('formType must be print');
      if (problems.length) return send(res, 400, { message: problems.join('; ') });
      const qrText = m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
      const size = (xdp.match(/<field name="QRCode" w="([\d.]+)mm"/) || [])[1];
      const ecc = (xdp.match(/errorCorrectionLevel="(\d)"/) || [])[1];
      lastRequest = { qrText, size, ecc, xdpBytes: xdp.length };
      const pdf = pdfWithText(['MOCK SAP Forms Service by Adobe', `QR field ${size} mm, ECC level ${ecc}`, 'QR content:', ...qrText.split('\n')]);
      return send(res, 200, { fileName: 'QRLabel.pdf', fileContent: pdf.toString('base64') });
    }
    if (req.method === 'GET' && req.url === '/_last') return send(res, 200, lastRequest || {});
    send(res, 404, { message: 'not found' });
  });
});

server.listen(PORT, () => console.log(`mock SAP Forms Service by Adobe on http://localhost:${PORT}`));
