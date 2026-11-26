'use strict';
/**
 * Client for the SAP Forms Service by Adobe REST API (BTP service "adsrestapi", plan "standard").
 *
 * Credentials (first match wins):
 *  1. Service binding in VCAP_SERVICES  -> label "adsrestapi"  (production on SAP BTP)
 *  2. env ADS_CREDENTIALS               -> JSON copy of a service key (local testing against a real service)
 *  3. cds.env.requires.ADS.credentials  -> same shape, from package.json / .cdsrc-private.json
 * Service key shape: { uri, uaa: { url, clientid, clientsecret } }
 *
 * Flow: OAuth2 client-credentials token from uaa.url -> POST {uri}/v1/adsRender/pdf
 *       body { xdpTemplate: base64(XDP), xmlData: base64(XML), formType, formLocale, taggedPdf, embedFont }
 *       response { fileName, fileContent: base64(PDF) }
 */
const cds = require('@sap/cds');
const fs = require('fs');
const path = require('path');

const LOG = cds.log('sap-forms');
const TEMPLATE = fs.readFileSync(path.join(__dirname, 'forms', 'QRLabel.xdp'), 'utf8');

// Max bytes in byte mode for QR versions 1..40 (ISO/IEC 18004), per error-correction level
const CAPACITY = {
  L: [17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520, 586, 644, 718, 792, 858, 929, 1003, 1091, 1171, 1273, 1367, 1465, 1528, 1628, 1732, 1840, 1952, 2068, 2188, 2303, 2431, 2563, 2699, 2809, 2953],
  M: [14, 26, 42, 62, 84, 106, 122, 152, 180, 213, 251, 287, 331, 362, 412, 450, 504, 560, 624, 666, 711, 779, 857, 911, 997, 1059, 1125, 1190, 1264, 1370, 1452, 1538, 1628, 1722, 1809, 1911, 1989, 2099, 2213, 2331],
  Q: [11, 20, 32, 46, 60, 74, 86, 108, 130, 151, 177, 203, 241, 258, 292, 322, 364, 394, 442, 482, 509, 565, 611, 661, 715, 751, 805, 868, 908, 982, 1030, 1112, 1168, 1228, 1283, 1351, 1423, 1499, 1579, 1663],
  H: [7, 14, 24, 34, 44, 58, 64, 84, 98, 119, 137, 155, 177, 194, 220, 250, 280, 310, 338, 382, 403, 439, 461, 511, 535, 593, 625, 658, 698, 742, 790, 842, 898, 958, 983, 1051, 1093, 1139, 1219, 1273]
};
const ECC_XFA = { L: 0, M: 1, Q: 2, H: 3 };
const MODULE_MM = { auto: null, s: 0.33, m: 0.5, l: 0.75 }; // fixed module sizes for S/M/L

let tokenCache = null;

function credentials() {
  try {
    const vcap = JSON.parse(process.env.VCAP_SERVICES || '{}');
    const b = (vcap.adsrestapi || [])[0];
    if (b && b.credentials) return { source: 'service binding', ...b.credentials };
  } catch (e) {
    LOG.warn('VCAP_SERVICES not readable', e.message);
  }
  if (process.env.ADS_CREDENTIALS) {
    try {
      return { source: 'ADS_CREDENTIALS', ...JSON.parse(process.env.ADS_CREDENTIALS) };
    } catch (e) {
      LOG.warn('ADS_CREDENTIALS is not valid JSON');
    }
  }
  const c = cds.env.requires.ADS && cds.env.requires.ADS.credentials;
  if (c && c.uri) return { source: 'cds.requires.ADS', ...c };
  return null;
}

function status() {
  const c = credentials();
  if (!c) {
    return {
      configured: false,
      message: 'SAP Forms Service by Adobe is not bound. Bind a "Forms Service by Adobe API" (adsrestapi, plan standard) instance to qr-srv, or set ADS_CREDENTIALS for local tests.'
    };
  }
  return { configured: true, source: c.source, host: String(c.uri).replace(/^https?:\/\//, '').split('/')[0] };
}

/** QR version (1-40) needed for the data, and the printed size that keeps it readable */
function layout(text, ecc, size) {
  const bytes = Buffer.byteLength(String(text), 'utf8');
  const caps = CAPACITY[ecc] || CAPACITY.M;
  const idx = caps.findIndex((c) => c >= bytes);
  if (idx < 0) {
    const e = new Error(`Too much data for one QR code: ${bytes} bytes, maximum ${caps[39]} bytes at error correction ${ecc}.`);
    e.code = 400;
    throw e;
  }
  const version = idx + 1;
  const modules = 17 + 4 * version;
  // Auto: bigger modules for small codes, smaller for dense ones; never below 0.33 mm (phone-camera limit)
  const moduleMm = MODULE_MM[size] || (version <= 5 ? 1.0 : version <= 15 ? 0.6 : version <= 25 ? 0.45 : 0.35);
  const qrMm = Math.min(180, Math.ceil((modules + 8) * moduleMm)); // + 4-module quiet zone each side
  const sizeClass = version <= 5 ? 'Small' : version <= 15 ? 'Medium' : version <= 25 ? 'Large' : 'Very large';
  return { bytes, version, modules, moduleMm: Number(moduleMm.toFixed(2)), qrMm, sizeClass };
}

function xmlEscape(s) {
  return String(s == null ? '' : s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
}

function buildTemplate(l, ecc) {
  return TEMPLATE.replace(/__QR_MM__/g, String(l.qrMm))
    .replace(/__MODULE_MM__/g, String(l.moduleMm))
    .replace(/__ECC__/g, String(ECC_XFA[ecc] != null ? ECC_XFA[ecc] : 1));
}

function buildData(text, caption) {
  return `<?xml version="1.0" encoding="UTF-8"?><form1><Label><QRText>${xmlEscape(text)}</QRText><Caption>${xmlEscape(caption)}</Caption></Label></form1>`;
}

async function token(c) {
  if (tokenCache && tokenCache.uri === c.uri && tokenCache.expires > Date.now() + 60000) return tokenCache.value;
  const url = String(c.uaa.url).replace(/\/+$/, '') + '/oauth/token';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: 'Basic ' + Buffer.from(`${c.uaa.clientid}:${c.uaa.clientsecret}`).toString('base64')
    },
    body: 'grant_type=client_credentials'
  });
  if (!res.ok) throw Object.assign(new Error(`Forms service login failed (HTTP ${res.status})`), { code: 502 });
  const j = await res.json();
  tokenCache = { uri: c.uri, value: j.access_token, expires: Date.now() + (j.expires_in || 3600) * 1000 };
  return j.access_token;
}

/**
 * Render one QR label as PDF.
 * @returns {Promise<{pdf: Buffer, fileName: string, layout: object}>}
 */
async function renderQrLabel(text, caption, size = 'auto', ecc = 'M') {
  const c = credentials();
  if (!c) throw Object.assign(new Error(status().message), { code: 501 });
  const l = layout(text, ecc, size);
  const body = {
    xdpTemplate: Buffer.from(buildTemplate(l, ecc), 'utf8').toString('base64'),
    xmlData: Buffer.from(buildData(text, caption), 'utf8').toString('base64'),
    formType: 'print',
    formLocale: 'en_US',
    taggedPdf: 1,
    embedFont: 0
  };
  const call = async (retry) => {
    const res = await fetch(String(c.uri).replace(/\/+$/, '') + '/v1/adsRender/pdf?TraceLevel=0', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await token(c)) },
      body: JSON.stringify(body)
    });
    if (res.status === 401 && !retry) {
      tokenCache = null;
      return call(true);
    }
    const textBody = await res.text();
    if (!res.ok) {
      LOG.error('adsRender failed', res.status, textBody.slice(0, 500));
      throw Object.assign(new Error(`SAP Forms Service by Adobe returned HTTP ${res.status}: ${textBody.slice(0, 200)}`), { code: 502 });
    }
    return JSON.parse(textBody);
  };
  const out = await call(false);
  if (!out || !out.fileContent) throw Object.assign(new Error('SAP Forms Service by Adobe returned no PDF'), { code: 502 });
  const pdf = Buffer.from(out.fileContent, 'base64');
  if (pdf.subarray(0, 4).toString('latin1') !== '%PDF') throw Object.assign(new Error('Forms service response is not a PDF'), { code: 502 });
  return { pdf, fileName: out.fileName || 'qr-label.pdf', layout: l };
}

module.exports = { renderQrLabel, status, layout, buildTemplate, buildData, CAPACITY };
