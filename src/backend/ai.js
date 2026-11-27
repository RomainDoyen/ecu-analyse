import { AI_PRESETS, endpointFor, isChatModel } from '../shared/thresholds.js';

function rootUrl(base) {
  return String(base || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

function chatUrl(base) {
  const b = rootUrl(base);
  if (!b) throw new Error('Indiquez l’adresse du service compatible OpenAI dans les réglages.');
  return `${b}/chat/completions`;
}

function scrub(text, secret) {
  const s = String(text ?? '');
  return secret ? s.split(secret).join('•••') : s;
}

async function readBody(res) {
  if (!res.body || !res.body.getReader) return await res.text();
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let out = '';
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    out += dec.decode(step.value, { stream: true });
  }
  return out;
}

function parseSse(buffer, onEvent) {
  const chunks = buffer.split(/\n\n/);
  const rest = chunks.pop() ?? '';
  for (const chunk of chunks) {
    if (!chunk.trim()) continue;
    let event = 'message';
    const data = [];
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trim());
    }
    if (data.length) onEvent(event, data.join('\n'));
  }
  return rest;
}

function deltaFrom(provider, event, data) {
  if (data === '[DONE]') return { done: true, text: '' };
  let json;
  try { json = JSON.parse(data); } catch { return { done: false, text: '' }; }
  if (provider === 'anthropic') {
    if (json.type === 'error') throw new Error(json.error?.message || 'Erreur Anthropic');
    if (event === 'content_block_delta' || json.type === 'content_block_delta') {
      return { done: false, text: json.delta?.text || '' };
    }
    return { done: false, text: '', stop: json.delta?.stop_reason || '' };
  }
  if (provider === 'gemini') {
    const candidate = json.candidates?.[0];
    const text = (candidate?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    return { done: false, text, stop: candidate?.finishReason || '' };
  }
  const choice = json.choices?.[0];
  return { done: false, text: choice?.delta?.content || '', stop: choice?.finish_reason || '' };
}

function headerEnd(bytes) {
  for (let i = 0; i + 1 < bytes.length; i++) {
    if (bytes[i] !== 10) continue;
    if (bytes[i + 1] === 10) return { at: i, len: 2 };
    if (bytes[i + 1] === 13 && bytes[i + 2] === 10) return { at: i, len: 3 };
  }
  return null;
}

async function readAll(stream) {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let out = '';
  while (true) {
    const step = await reader.read();
    if (step.done) return out;
    out += dec.decode(step.value, { stream: true });
  }
}

// txiki's own fetch drops an HTTP/2 request whose response headers take more
// than 15 s, and a long dossier keeps Anthropic or Gemini thinking that long.
// curl has no such limit. Headers, URL and body travel through files in a 0700
// temp dir so the API key never shows up in `ps`.
async function curlPost(url, headers, body, signal) {
  const enc = new TextEncoder();
  const dir = await tjs.makeTempDir(`${tjs.tmpDir}/ecu-ai-XXXXXX`);
  const drop = () => tjs.remove(dir, { recursive: true }).catch(() => {});
  let p;
  try {
    const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
    lines.push('expect:');
    await tjs.writeFile(`${dir}/headers`, enc.encode(`${lines.join('\n')}\n`));
    await tjs.writeFile(`${dir}/body`, enc.encode(body));
    await tjs.writeFile(`${dir}/config`, enc.encode(`url = "${new URL(url).href.replace(/[\\"]/g, '\\$&')}"\n`));
    p = tjs.spawn(['curl', '-q', '--globoff', '-sS', '-i', '-N', '--suppress-connect-headers',
      '--proto', '=https', '--connect-timeout', '30', '-X', 'POST',
      '-H', `@${dir}/headers`, '--data-binary', `@${dir}/body`, '--config', `${dir}/config`],
    { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  } catch (error) {
    await drop();
    throw error;
  }
  const exited = p.wait();
  exited.then(drop, drop);
  const stderr = readAll(p.stderr).catch(() => '');
  const kill = () => { try { p.kill(); } catch { /* already gone */ } };
  const aborted = () => new DOMException('Aborted', 'AbortError');
  const failure = async () => {
    const st = await exited;
    const detail = (await stderr).replace(/^curl: \(\d+\)\s*/, '').trim();
    return new TypeError(`Connexion au fournisseur interrompue (curl ${st.exit_status}${detail ? ` : ${detail}` : ''}).`);
  };
  if (signal) signal.aborted ? kill() : signal.addEventListener('abort', kill);
  const reader = p.stdout.getReader();
  const dec = new TextDecoder();
  let buf = new Uint8Array(0);
  let head = null;
  while (!head) {
    const { done, value } = await reader.read();
    if (value) {
      const next = new Uint8Array(buf.length + value.length);
      next.set(buf);
      next.set(value, buf.length);
      buf = next;
    }
    let end;
    while (!head && (end = headerEnd(buf))) {
      const block = dec.decode(buf.subarray(0, end.at));
      const m = /^HTTP\/[\d.]+ (\d{3})/.exec(block);
      if (!m) { kill(); throw new TypeError('Réponse du fournisseur illisible.'); }
      buf = buf.subarray(end.at + end.len);
      if (+m[1] >= 200) head = { status: +m[1], block };
    }
    if (!head && done) throw signal?.aborted ? aborted() : await failure();
  }
  const out = [];
  for (const line of head.block.split(/\r?\n/).slice(1)) {
    const c = line.indexOf(':');
    if (c > 0) out.push([line.slice(0, c).trim(), line.slice(c + 1).trim()]);
  }
  const stream = new ReadableStream({
    start(c) { if (buf.length) c.enqueue(buf.slice()); },
    async pull(c) {
      const { done, value } = await reader.read();
      if (!done) return c.enqueue(value);
      if (signal?.aborted) return c.error(aborted());
      if ((await exited).exit_status) return c.error(await failure());
      c.close();
    },
    cancel: kill,
  });
  return new Response(stream, { status: head.status, headers: out });
}

const CAN_CURL = typeof tjs !== 'undefined' && tjs.env?.OS !== 'Windows_NT';

async function post(url, headers, body, signal) {
  if (CAN_CURL) {
    try {
      return await curlPost(url, headers, body, signal);
    } catch (error) {
      // no curl on this machine: txiki's fetch is still right for quick replies
      if (!/ENOENT|not found/i.test(String(error?.message))) throw error;
    }
  }
  return fetch(url, { method: 'POST', headers, body, signal });
}

async function streamFetch({ url, headers, body, provider, onDelta, onActivity, signal }) {
  const res = await post(url, headers, body, signal);
  if (!res.ok) {
    const detail = scrub(await readBody(res), headers.Authorization || headers['x-api-key'] || '');
    const status = res.status;
    if (status === 401 || status === 403) throw new Error('Clé API refusée.');
    if (status === 429) throw new Error('Quota ou limite du fournisseur atteinte.');
    throw new Error(`Le fournisseur a répondu ${status}. ${detail.slice(0, 240)}`);
  }
  if (!res.body?.getReader) {
    const text = await res.text();
    onDelta(text);
    return text;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let pending = '';
  let full = '';
  let head = '';
  let stop = '';
  const onEvent = (event, data) => {
    const piece = deltaFrom(provider, event, data);
    if (piece.stop) stop = piece.stop;
    if (piece.text) {
      full += piece.text;
      onDelta(piece.text);
    }
  };
  while (true) {
    const step = await reader.read();
    if (step.done) break;
    onActivity?.();
    const chunk = dec.decode(step.value, { stream: true });
    if (head.length < 600) head += chunk;
    pending = parseSse((pending + chunk).replace(/\r\n/g, '\n'), onEvent);
  }
  parseSse(`${pending}\n\n`, onEvent);
  if (!full.trim()) {
    const why = stop ? ` (arrêt : ${stop})` : '';
    throw new Error(`Réponse vide du fournisseur${why}. Début reçu : ${head.replace(/\s+/g, ' ').slice(0, 400) || 'rien'}`);
  }
  return full;
}

// Adaptive thinking is always on from Claude 4.6 and counts toward max_tokens,
// so a tight ceiling can be spent on reasoning before any text is written.
// Claude 3 models reject anything above their own output limit.
function anthropicMaxTokens(model) {
  if (/claude-3-(5|7)/.test(model)) return 8192;
  if (/claude-3/.test(model)) return 4096;
  return 32000;
}

function requestFor({ provider, model, baseUrl, apiKey, system, messages }) {
  if (provider === 'anthropic') {
    return {
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: anthropicMaxTokens(model),
        stream: true,
        system,
        messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
      }),
    };
  }
  if (provider === 'gemini') {
    const contents = messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
      }),
    };
  }
  return {
    url: chatUrl(endpointFor(provider, baseUrl)),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      stream: true,
      temperature: 0.2,
      messages: [{ role: 'system', content: system }, ...messages],
    }),
  };
}

export async function runAi(options) {
  const req = requestFor(options);
  if (!req.url.startsWith('https://')) throw new Error('L’adresse du fournisseur doit commencer par https://');
  const onDelta = (chunk) => {
    options.received = true;
    options.onDelta(chunk);
  };
  try {
    return await streamFetch({ ...req, provider: options.provider, onDelta, onActivity: options.onActivity, signal: options.signal });
  } catch (error) {
    const message = scrub(error?.message || error, options.apiKey);
    const retryable = /répondu 429|répondu 5|network|fetch|timed out|Timeout|ECONN|socket|Connexion au fournisseur/i.test(message);
    if (!options.allowRetry || !retryable || options.received) throw new Error(message);
    return streamFetch({ ...req, provider: options.provider, onDelta, onActivity: options.onActivity, signal: options.signal });
  }
}

function modelsRequest({ provider, baseUrl, apiKey }) {
  const preset = AI_PRESETS[provider];
  if (!preset) return null;
  if (preset.modelsUrl) return { url: preset.modelsUrl, headers: {} };
  if (!apiKey) return null;
  if (provider === 'anthropic') {
    return {
      url: 'https://api.anthropic.com/v1/models?limit=100',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    };
  }
  if (provider === 'gemini') {
    return {
      url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
      headers: { 'x-goog-api-key': apiKey },
    };
  }
  const root = rootUrl(endpointFor(provider, baseUrl));
  if (!root.startsWith('https://')) return null;
  return { url: `${root}/models`, headers: { authorization: `Bearer ${apiKey}` } };
}

function idsFrom(provider, json) {
  if (provider === 'gemini') {
    return (json.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => ({ id: String(m.name || '').replace(/^models\//, ''), created: 0 }));
  }
  return (json.data || []).map((m) => ({
    id: String(m.id || ''),
    created: Number(m.created) || Date.parse(m.created_at || '') / 1000 || 0,
  }));
}

export async function listModels({ provider, baseUrl, apiKey, signal }) {
  const req = modelsRequest({ provider, baseUrl, apiKey });
  if (!req) return { models: [], live: false };
  const res = await fetch(req.url, { headers: req.headers, signal });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('Clé API refusée pour la liste des modèles.');
    throw new Error(`Liste des modèles indisponible (${res.status}).`);
  }
  const entries = idsFrom(provider, JSON.parse(await readBody(res)))
    .filter((m) => m.id && isChatModel(m.id));
  entries.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id, 'en', { numeric: true }));
  return { models: [...new Set(entries.map((m) => m.id))], live: true };
}
