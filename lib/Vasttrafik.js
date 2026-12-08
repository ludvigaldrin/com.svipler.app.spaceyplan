'use strict';

// Departures from Västtrafik's "Planera Resa v4" API for the dashboard's
// transit block. Every user brings their own API keys (client id and secret
// from developer.vasttrafik.se); they are kept in the Homey setting
// `vasttrafik` and the secret never leaves the Homey.

const https = require('https');
const querystring = require('querystring');

const SETTING = 'vasttrafik';
const HOST = 'ext-api.vasttrafik.se';
const DEPARTURES_TTL_MS = 30 * 1000;

let token = null; // { value, expiresAt, clientId }
const departuresCache = new Map(); // `${gid}|${limit}` -> { at, value }

function request(method, path, headers, body) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: HOST, path, method, timeout: 10000,
      headers: Object.assign({ 'User-Agent': 'SpaceyPlan-Homey-App', Accept: 'application/json' }, headers)
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (error) { /* reported below */ }
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Västtrafik did not answer within 10 s')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function credentials(homey) {
  const saved = homey.settings.get(SETTING);
  if (!saved || !saved.clientId || !saved.clientSecret) {
    const error = new Error('Västtrafik API keys are not set; add them in the dashboard editor');
    error.code = 'not_configured';
    throw error;
  }
  return saved;
}

async function fetchToken(clientId, clientSecret) {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await request('POST', '/token', {
    Authorization: `Basic ${basic}`,
    'Content-Type': 'application/x-www-form-urlencoded'
  }, querystring.stringify({ grant_type: 'client_credentials' }));
  if (res.status !== 200 || !res.json || !res.json.access_token) {
    if (res.status === 400 || res.status === 401) {
      throw new Error('Västtrafik refused the keys; check the client id and secret');
    }
    throw new Error(`Västtrafik token request failed (HTTP ${res.status}): ${res.text.slice(0, 200)}`);
  }
  const lifetime = Number(res.json.expires_in) > 0 ? Number(res.json.expires_in) : 3600;
  return { value: res.json.access_token, expiresAt: Date.now() + (lifetime - 60) * 1000, clientId };
}

async function accessToken(homey) {
  const { clientId, clientSecret } = credentials(homey);
  if (!token || token.clientId !== clientId || Date.now() > token.expiresAt) {
    token = await fetchToken(clientId, clientSecret);
  }
  return token.value;
}

// GET against /pr/v4 with a fresh token; one retry with a new token on 401.
async function apiGet(homey, path) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await request('GET', `/pr/v4${path}`, { Authorization: `Bearer ${await accessToken(homey)}` });
    if (res.status === 401 && attempt === 0) { token = null; continue; }
    if (res.status === 403) {
      throw new Error('The Västtrafik app is not subscribed to "Planera Resa v4"; subscribe to it on developer.vasttrafik.se');
    }
    if (res.status !== 200 || !res.json) {
      throw new Error(`Västtrafik answered HTTP ${res.status}: ${res.text.slice(0, 200)}`);
    }
    return res.json;
  }
  throw new Error('Västtrafik rejected a fresh token');
}

function getCredentialStatus(homey) {
  const saved = homey.settings.get(SETTING) || {};
  return { configured: !!(saved.clientId && saved.clientSecret), clientId: saved.clientId || '' };
}

// Saves the keys after checking them with a real token request. An empty
// secret keeps the saved one (the editor never receives it); both empty clears.
async function saveCredentials(homey, body) {
  const clientId = String((body && body.clientId) || '').trim();
  let clientSecret = String((body && body.clientSecret) || '').trim();
  if (!clientId && !clientSecret) {
    homey.settings.unset(SETTING);
    token = null;
    return getCredentialStatus(homey);
  }
  if (!clientSecret) {
    const saved = homey.settings.get(SETTING) || {};
    if (saved.clientId !== clientId || !saved.clientSecret) throw new Error('Enter the secret too');
    clientSecret = saved.clientSecret;
  }
  if (!clientId) throw new Error('Enter the client id too');
  token = await fetchToken(clientId, clientSecret);
  homey.settings.set(SETTING, { clientId, clientSecret });
  departuresCache.clear();
  return getCredentialStatus(homey);
}

async function searchStops(homey, query) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  const json = await apiGet(homey, `/locations/by-text?${querystring.stringify({ q, types: 'stoparea', limit: 10 })}`);
  if (!Array.isArray(json.results)) throw new Error('Västtrafik returned no results list for the stop search');
  return json.results
    .filter(r => r.gid && r.name)
    .map(r => ({ gid: String(r.gid), name: r.name }));
}

function minutesBetween(later, earlier) {
  return Math.round((Date.parse(later) - Date.parse(earlier)) / 60000);
}

async function getDepartures(homey, stopGid, limitParam) {
  if (!/^\d{6,20}$/.test(String(stopGid || ''))) throw new Error('Invalid stop id');
  const limit = Math.min(10, Math.max(1, parseInt(limitParam, 10) || 2));
  const key = `${stopGid}|${limit}`;
  const cached = departuresCache.get(key);
  if (cached && Date.now() - cached.at < DEPARTURES_TTL_MS) return cached.value;

  const json = await apiGet(homey,
    `/stop-areas/${stopGid}/departures?${querystring.stringify({ limit, timeSpanInMinutes: 180 })}`);
  if (!Array.isArray(json.results)) throw new Error('Västtrafik returned no departures list');

  const value = {
    departures: json.results.map(d => {
      const journey = d.serviceJourney || {};
      const line = journey.line || {};
      const planned = d.plannedTime;
      const estimated = d.estimatedTime || null;
      return {
        line: line.shortName || line.designation || line.name || '?',
        mode: line.transportMode || null,
        background: line.backgroundColor || null,
        foreground: line.foregroundColor || null,
        // Drop boarding notes such as ", Påstigning fram" (board at the front).
        direction: String(journey.direction || '').replace(/,\s*påstigning\s+\S+\s*$/i, ''),
        platform: (d.stopPoint && d.stopPoint.platform) || null,
        planned,
        estimated,
        delayMinutes: estimated && planned ? minutesBetween(estimated, planned) : null,
        cancelled: !!d.isCancelled
      };
    }),
    fetchedAt: new Date().toISOString()
  };
  departuresCache.set(key, { at: Date.now(), value });
  return value;
}

module.exports = { getCredentialStatus, saveCredentials, searchStops, getDepartures };
