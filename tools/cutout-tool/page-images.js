'use strict';
// 从商品网页提取图片：服务端抓取 HTML，解析全部 <img>/og:image/twitter:image/JSON-LD
// 以及 <style>/style 属性中的背景图，尽量不遗漏页面图片；可解码的图片（含 GIF/AVIF/TIFF 等）
// 统一转为 JPG/PNG/WebP 后通过本机代理缓存，前端可直接展示并拖入抠图框。

const crypto = require('crypto');
const path = require('path');
const { spawn, execFile } = require('child_process');
const sharp = require('sharp');

const MAX_HTML_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_CANDIDATES = 500;
const MAX_RESULTS = 300;
const CACHE_LIMIT = 800;
const FETCH_TIMEOUT = 15000;
const IMAGE_TIMEOUT = 8000;
const PROXY_CACHE_TTL = 30000;
const IMAGE_CONCURRENCY = 10;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const IMAGE_MIME = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
};

const cache = new Map();

function fetchError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;
  if (/^(fc|fd|fe80):/i.test(host)) return true;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host) || /^0\./.test(host)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return true; // 100.64/10
  const m = host.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}

function resolveHttpUrl(raw, base) {
  try {
    const u = new URL(String(raw || '').trim(), base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u;
  } catch (err) {
    return null;
  }
}

let proxyCache;
let proxyCacheAt = 0;
let curlAvailablePromise;

function readWindowsSystemProxy() {
  return new Promise(function (resolve) {
    execFile(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { windowsHide: true, timeout: 3000 },
      function (err, stdout) {
        if (err) {
          resolve('');
          return;
        }
        const text = String(stdout || '');
        if (!/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(text)) {
          resolve('');
          return;
        }
        const m = text.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i);
        if (!m) {
          resolve('');
          return;
        }
        const raw = m[1].trim();
        let server = raw;
        if (raw.includes('=')) {
          const parts = {};
          raw.split(';').forEach(function (part) {
            const eq = part.indexOf('=');
            if (eq > 0) parts[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim();
          });
          server = parts.https || parts.http || '';
        }
        if (!server) {
          resolve('');
          return;
        }
        resolve(/^[a-z]+:\/\//i.test(server) ? server : 'http://' + server);
      }
    );
  });
}

async function resolveProxy() {
  if (proxyCache !== undefined && Date.now() - proxyCacheAt < PROXY_CACHE_TTL) return proxyCache;
  const env =
    process.env.CUTOUT_PROXY ||
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    '';
  if (env) {
    proxyCache = /^[a-z]+:\/\//i.test(env) ? env : 'http://' + env;
    proxyCacheAt = Date.now();
    return proxyCache;
  }
  proxyCache = process.platform === 'win32' ? await readWindowsSystemProxy() : '';
  proxyCacheAt = Date.now();
  return proxyCache;
}

function isCurlAvailable() {
  if (!curlAvailablePromise) {
    curlAvailablePromise = new Promise(function (resolve) {
      let child;
      try {
        child = spawn('curl', ['--version'], { windowsHide: true, stdio: 'ignore' });
      } catch (err) {
        resolve(false);
        return;
      }
      child.on('error', function () {
        resolve(false);
      });
      child.on('close', function (code) {
        resolve(code === 0);
      });
    });
  }
  return curlAvailablePromise;
}

async function fetchDirectBuffer(rawUrl, options, allowPrivate, maxBytes, tooLargeMessage) {
  let current = new URL(rawUrl);
  const maxRedirects = 5;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!/^https?:$/.test(current.protocol)) {
      throw fetchError(400, 'URL_NOT_ALLOWED', '仅支持 http/https 地址');
    }
    if (!allowPrivate && isPrivateHost(current.hostname)) {
      throw fetchError(400, 'URL_NOT_ALLOWED', '不支持本机或局域网地址，请填写公网网页地址');
    }
    const timeoutSignal = AbortSignal.timeout(options.timeout || FETCH_TIMEOUT);
    const signal = options.signal
      ? AbortSignal.any([timeoutSignal, options.signal])
      : timeoutSignal;
    const res = await fetch(current.href, {
      method: 'GET',
      redirect: 'manual',
      headers: options.headers,
      signal: signal
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      try {
        if (res.body) await res.body.cancel();
      } catch (err) {
        // 忽略取消流失败。
      }
      if (!location) throw fetchError(502, 'PAGE_REDIRECT', '网页重定向地址无效');
      const next = resolveHttpUrl(location, current.href);
      if (!next) throw fetchError(502, 'PAGE_REDIRECT', '网页重定向地址无效');
      current = next;
      continue;
    }
    const buffer = await readResponseBuffer(res, maxBytes, tooLargeMessage);
    return {
      status: res.status,
      ok: res.ok,
      contentType: String(res.headers.get('content-type') || ''),
      finalUrl: current.href,
      buffer: buffer
    };
  }
  throw fetchError(502, 'PAGE_REDIRECT', '网页重定向次数过多');
}

function curlFetchBuffer(rawUrl, options, maxBytes, tooLargeMessage, proxyUrl) {
  return new Promise(function (resolve, reject) {
    if (options.signal && options.signal.aborted) {
      reject(fetchError(499, 'ABORTED', '请求已取消'));
      return;
    }
    const timeoutMs = options.timeout || FETCH_TIMEOUT;
    const timeoutSec = Math.max(1, Math.ceil(timeoutMs / 1000));
    const connectSec = Math.min(5, timeoutSec);
    const args = [
      '-sS',
      '-L',
      '--compressed',
      '--proto-redir',
      '=http,https',
      '--max-redirs',
      '5',
      '--connect-timeout',
      String(connectSec),
      '--max-time',
      String(timeoutSec),
      '--max-filesize',
      String(maxBytes),
      '-A',
      USER_AGENT
    ];
    if (proxyUrl) args.push('-x', proxyUrl);
    else args.push('--noproxy', '*');
    const headers = options.headers || {};
    Object.keys(headers).forEach(function (name) {
      if (/^user-agent$/i.test(name)) return;
      args.push('-H', name + ': ' + headers[name]);
    });
    args.push('--write-out', '\n__MWJ_META__%{http_code}\t%{content_type}\t%{url_effective}');
    args.push('--url', rawUrl);

    let child;
    try {
      child = spawn('curl', args, { windowsHide: true });
    } catch (err) {
      reject(err);
      return;
    }
    const chunks = [];
    const errChunks = [];
    let size = 0;
    let settled = false;
    let tooLarge = false;
    const timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      if (options.signal && abortHandler) {
        options.signal.removeEventListener('abort', abortHandler);
      }
      try {
        child.kill();
      } catch (err) {
        // 忽略。
      }
      reject(fetchError(504, 'FETCH_TIMEOUT', prefixTimeoutMessage()));
    }, timeoutMs + 1500);

    function prefixTimeoutMessage() {
      return '请求超时，请检查网络或稍后重试';
    }

    function cleanup() {
      clearTimeout(timer);
      if (options.signal && abortHandler) {
        options.signal.removeEventListener('abort', abortHandler);
      }
    }

    function abortHandler() {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        child.kill();
      } catch (err) {
        // 忽略。
      }
      reject(fetchError(499, 'ABORTED', '请求已取消'));
    }
    if (options.signal) options.signal.addEventListener('abort', abortHandler, { once: true });

    function fail(err) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    }

    child.stdout.on('data', function (chunk) {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes + 65536) {
        tooLarge = true;
        try {
          child.kill();
        } catch (err) {
          // 忽略。
        }
        return;
      }
      chunks.push(chunk);
    });
    child.stderr.on('data', function (chunk) {
      if (errChunks.length < 20) errChunks.push(chunk);
    });
    child.on('error', function (err) {
      fail(err);
    });
    child.on('close', function (code) {
      if (settled) return;
      if (tooLarge) {
        fail(fetchError(413, 'TOO_LARGE', tooLargeMessage));
        return;
      }
      const output = Buffer.concat(chunks);
      const marker = Buffer.from('\n__MWJ_META__');
      const markerIndex = output.lastIndexOf(marker);
      if (code !== 0 || markerIndex < 0) {
        const stderr = Buffer.concat(errChunks).toString('utf8').trim();
        if (code === 28) {
          fail(fetchError(504, 'FETCH_TIMEOUT', '请求超时，请检查网络或稍后重试'));
          return;
        }
        if (code === 63) {
          fail(fetchError(413, 'TOO_LARGE', tooLargeMessage));
          return;
        }
        fail(new Error(stderr || 'curl exited with code ' + code));
        return;
      }
      const meta = output
        .subarray(markerIndex + marker.length)
        .toString('utf8')
        .trim()
        .split('\t');
      const status = Number(meta[0]) || 0;
      const contentType = meta[1] || '';
      const finalUrl = meta[2] || rawUrl;
      const body = output.subarray(0, markerIndex);
      settled = true;
      cleanup();
      resolve({
        status: status,
        ok: status >= 200 && status < 300,
        contentType: contentType,
        finalUrl: finalUrl,
        buffer: body
      });
    });
  });
}

function isTimeoutError(err) {
  if (!err) return false;
  if (err.code === 'FETCH_TIMEOUT') return true;
  const name = String(err.name || '');
  const message = String(err.message || '');
  return name === 'TimeoutError' || name === 'AbortError' || /timeout|timed out|aborted/i.test(message);
}

function isTerminalFetchError(err) {
  if (!err || !err.status || !err.code) return false;
  return ['INVALID_URL', 'URL_NOT_ALLOWED', 'TOO_LARGE', 'PAGE_REDIRECT', 'PAGE_HTTP_ERROR'].includes(err.code);
}

function shortErrorDetail(err) {
  if (isTimeoutError(err)) return '超时';
  const raw = String((err && err.message) || '网络错误').replace(/\s+/g, ' ').trim();
  return raw.length > 70 ? raw.slice(0, 70) + '…' : raw;
}

function transportKinds(proxyUrl, curlReady) {
  const kinds = [];
  if (proxyUrl && curlReady) kinds.push('proxy');
  if (curlReady) kinds.push('curl');
  kinds.push('node');
  return kinds;
}

function transportLabel(kind) {
  return kind === 'proxy' ? '代理' : '直连';
}

function runTransport(kind, targetHref, options, allowPrivate, maxBytes, tooLargeMessage, proxyUrl) {
  if (kind === 'proxy') {
    return curlFetchBuffer(targetHref, options, maxBytes, tooLargeMessage, proxyUrl);
  }
  if (kind === 'curl') {
    return curlFetchBuffer(targetHref, options, maxBytes, tooLargeMessage, '');
  }
  return fetchDirectBuffer(targetHref, options, allowPrivate, maxBytes, tooLargeMessage);
}

function buildFetchError(target, attempts) {
  const displayHost = target.hostname;
  const detail = attempts
    .map(function (item) {
      return item.label + '：' + shortErrorDetail(item.err);
    })
    .join('；');
  console.warn('[page-images] fetch failed', displayHost, detail);
  if (attempts.length && attempts.every(function (item) { return isTimeoutError(item.err); })) {
    return fetchError(
      504,
      'FETCH_TIMEOUT',
      '网页加载超时（直连和代理均未响应），请稍后重试；若使用代理，可在启动窗口设置 CUTOUT_PROXY 后重启'
    );
  }
  return fetchError(502, 'FETCH_FAILED', '网页加载失败（' + detail.slice(0, 180) + '）');
}

async function safeFetchBuffer(rawUrl, options, allowPrivate, maxBytes, tooLargeMessage) {
  options = options || {};
  const target = resolveHttpUrl(rawUrl);
  if (!target) throw fetchError(400, 'INVALID_URL', '网址无效');
  if (!allowPrivate && isPrivateHost(target.hostname)) {
    throw fetchError(400, 'URL_NOT_ALLOWED', '不支持本机或局域网地址，请填写公网网页地址');
  }
  const proxyUrl = allowPrivate ? '' : await resolveProxy();
  const curlReady = await isCurlAvailable();
  const available = transportKinds(proxyUrl, curlReady);
  const fetchContext = options.context || null;
  const attempts = [];

  // 网页抓取：代理 / 直连 curl / 直连 Node fetch 同时竞速，
  // 哪条先打通就用哪条，避免失效代理把整体速度拖慢一个完整超时。
  if (options.parallel) {
    const controller = new AbortController();
    return await new Promise(function (resolve, reject) {
      let pending = available.length;
      let settled = false;
      let terminalError = null;
      available.forEach(function (kind) {
        const childOptions = Object.assign({}, options, { signal: controller.signal });
        runTransport(kind, target.href, childOptions, allowPrivate, maxBytes, tooLargeMessage, proxyUrl).then(
          function (res) {
            if (settled) return;
            settled = true;
            controller.abort();
            if (fetchContext) fetchContext.preferred = kind;
            resolve(res);
          },
          function (err) {
            if (settled) return;
            if (isTerminalFetchError(err)) terminalError = err;
            attempts.push({ label: transportLabel(kind), err: err });
            pending -= 1;
            if (pending === 0) {
              settled = true;
              reject(terminalError || buildFetchError(target, attempts));
            }
          }
        );
      });
    });
  }

  // 同一批图片沿用网页先打通的通道；某次失败后自动切到下一条可用通道。
  const preferred = fetchContext && fetchContext.preferred;
  const ordered = available.slice();
  if (preferred && ordered.indexOf(preferred) >= 0) {
    ordered.splice(ordered.indexOf(preferred), 1);
    ordered.unshift(preferred);
  }
  for (let i = 0; i < ordered.length; i++) {
    const kind = ordered[i];
    try {
      const result = await runTransport(
        kind,
        target.href,
        options,
        allowPrivate,
        maxBytes,
        tooLargeMessage,
        proxyUrl
      );
      if (fetchContext) fetchContext.preferred = kind;
      return result;
    } catch (err) {
      if (isTerminalFetchError(err)) throw err;
      attempts.push({ label: transportLabel(kind), err: err });
    }
  }
  throw buildFetchError(target, attempts);
}

async function readResponseBuffer(response, maxBytes, tooLargeMessage) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) {
    try {
      if (response.body) await response.body.cancel();
    } catch (err) {
      // 忽略。
    }
    throw fetchError(413, 'TOO_LARGE', tooLargeMessage);
  }
  if (!response.body) return Buffer.from(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch (err) {
        // 忽略。
      }
      throw fetchError(413, 'TOO_LARGE', tooLargeMessage);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function translateFetchError(err, prefix) {
  if (err && err.code && err.status) return err;
  const name = String((err && err.name) || '');
  const message = String((err && err.message) || '');
  if (name === 'TimeoutError' || name === 'AbortError' || /timeout|aborted/i.test(message)) {
    return fetchError(504, 'FETCH_TIMEOUT', prefix + '超时，请检查网络或稍后重试');
  }
  return fetchError(502, 'FETCH_FAILED', prefix + '失败：' + (message || '网络错误'));
}

function decodeHtml(buffer, contentType) {
  let charset = '';
  const headerMatch = String(contentType || '').match(/charset\s*=\s*["']?([\w-]+)/i);
  if (headerMatch) charset = headerMatch[1];
  if (!charset) {
    const head = buffer.subarray(0, 4096).toString('latin1');
    const metaMatch =
      head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i) ||
      head.match(/<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([\w-]+)/i);
    if (metaMatch) charset = metaMatch[1];
  }
  if (!charset) charset = 'utf-8';
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch (err) {
    return buffer.toString('utf8');
  }
}

function decodeEntities(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, function (m, hex) {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch (err) {
        return m;
      }
    })
    .replace(/&#(\d+);/g, function (m, dec) {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch (err) {
        return m;
      }
    });
}

function parseAttrs(tag) {
  const attrs = {};
  const inner = String(tag || '')
    .replace(/^<\s*[a-zA-Z][^\s/>]*/, '')
    .replace(/\/?>\s*$/, '');
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(inner))) {
    const name = m[1].toLowerCase();
    const rawValue = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || '';
    attrs[name] = decodeEntities(rawValue);
  }
  return attrs;
}

function isUnusableUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return true;
  return /^(data:|blob:|about:|javascript:)/i.test(value);
}

function pickSrcset(srcset) {
  if (!srcset) return '';
  const parts = String(srcset)
    .split(',')
    .map(function (part) {
      return part.trim();
    })
    .filter(Boolean);
  let best = null;
  parts.forEach(function (part, index) {
    const bits = part.split(/\s+/);
    const url = bits[0];
    const desc = bits[1] || '';
    let weight = index;
    if (/^\d+w$/i.test(desc)) weight = 100000 + parseInt(desc, 10);
    else if (/^[\d.]+x$/i.test(desc)) weight = parseInt(parseFloat(desc) * 1000, 10);
    if (!best || weight > best.weight) best = { url, weight };
  });
  return best ? best.url : '';
}

function chooseImgUrl(attrs) {
  const lazyKeys = [
    'data-original', 'data-src', 'data-lazy-src', 'data-lazy', 'data-echo',
    'data-url', 'data-image', 'data-src-large', 'data-original-src'
  ];
  for (let i = 0; i < lazyKeys.length; i++) {
    const value = attrs[lazyKeys[i]];
    if (value && !isUnusableUrl(value)) return value;
  }
  const srcset = pickSrcset(
    attrs['data-lazy-srcset'] ||
      attrs['data-original-srcset'] ||
      attrs['data-srcset'] ||
      attrs.srcset ||
      ''
  );
  if (srcset && !isUnusableUrl(srcset)) return srcset;
  const src = attrs.src || attrs['data-fallback'] || '';
  if (src && !isUnusableUrl(src)) return src;
  return '';
}

function collectJsonLdImages(value, add) {
  if (!value) return;
  if (Array.isArray(value)) {
    value.forEach(function (entry) {
      collectJsonLdImages(entry, add);
    });
    return;
  }
  if (typeof value !== 'object') return;
  if (value.image) {
    const list = Array.isArray(value.image) ? value.image : [value.image];
    list.forEach(function (entry) {
      const raw =
        typeof entry === 'string'
          ? entry
          : entry && typeof entry === 'object'
            ? entry.url || entry.contentUrl || entry['@id']
            : '';
      if (raw && typeof raw === 'string') add(raw, { source: 'jsonld', boost: 30 });
    });
  }
  Object.keys(value).forEach(function (key) {
    if (key === 'image') return;
    collectJsonLdImages(value[key], add);
  });
}

function scoreCandidate(candidate) {
  let score = candidate.boost || 0;
  if (candidate.source === 'content') score += 30;
  const hay = (candidate.className || '') + ' ' + (candidate.alt || '');
  if (/product|item|goods|shohin|detail|gallery|photo|main|商品/i.test(candidate.url)) score += 20;
  if (/product|item|goods|shohin|detail|gallery|photo|main|商品/i.test(hay)) score += 15;
  return score;
}

function extractImageCandidates(html, pageUrl) {
  const base = new URL(pageUrl);
  const candidates = [];
  const seen = new Set();

  function add(raw, meta) {
    if (!raw) return;
    const value = String(raw).trim();
    if (isUnusableUrl(value)) return;
    const url = resolveHttpUrl(value, base);
    if (!url) return;
    if (seen.has(url.href)) return;
    seen.add(url.href);
    const entry = Object.assign({ url: url.href }, meta || {});
    entry.score = scoreCandidate(entry);
    candidates.push(entry);
  }

  // og:image / twitter:image 往往就是商品主图。
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  metaTags.forEach(function (tag) {
    const attrs = parseAttrs(tag);
    const key = String(attrs.property || attrs.name || '').toLowerCase();
    if (!['og:image', 'og:image:secure_url', 'twitter:image', 'twitter:image:src'].includes(key)) return;
    if (attrs.content) add(attrs.content, { source: 'meta', boost: 35 });
  });

  // JSON-LD 里的 product image 字段。
  const jsonLdBlocks =
    html.match(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>[\s\S]*?<\/script>/gi) || [];
  jsonLdBlocks.forEach(function (block) {
    const inner = block
      .replace(/^[\s\S]*?>/, '')
      .replace(/<\/script>[\s\S]*$/i, '')
      .trim();
    try {
      collectJsonLdImages(JSON.parse(inner), add);
    } catch (err) {
      // 忽略无效 JSON-LD。
    }
  });

  const withoutScripts = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');

  // 样式表与内联 style 里的 background-image 也一并抓取，避免商品主图/轮播图用 CSS 背景时漏掉。
  const styleBlocks = withoutScripts.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || [];
  const styleAttrs = withoutScripts.match(/\bstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi) || [];
  const cssText = styleBlocks.join(' ') + ' ' + styleAttrs.join(' ');
  const cssUrlRe = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"\s]+))\s*\)/gi;
  let cssMatch;
  while ((cssMatch = cssUrlRe.exec(cssText))) {
    const raw = cssMatch[1] || cssMatch[2] || cssMatch[3] || '';
    if (raw && !isUnusableUrl(raw)) add(raw, { source: 'css', boost: 5 });
  }

  // 去掉脚本、样式和 SVG，保留整页全部 <img>（含 header/footer/nav/aside/noscript 中的图片）。
  const cleaned = withoutScripts
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ');

  const imgTags = cleaned.match(/<img\b[^>]*>/gi) || [];
  imgTags.forEach(function (tag) {
    const attrs = parseAttrs(tag);
    const raw = chooseImgUrl(attrs);
    if (!raw) return;
    add(raw, {
      source: 'image',
      alt: attrs.alt || '',
      className: attrs.class || ''
    });
  });

  return candidates;
}

function mapLimit(list, limit, worker) {
  let cursor = 0;
  const runners = [];
  const count = Math.min(limit, list.length);
  for (let i = 0; i < count; i++) {
    runners.push(
      (async function () {
        for (;;) {
          const index = cursor++;
          if (index >= list.length) return;
          await worker(list[index], index);
        }
      })()
    );
  }
  return Promise.all(runners);
}

function sanitizeFileName(base, format, index) {
  const ext = format === 'jpeg' ? 'jpg' : format;
  let stem = String(base || '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^\w぀-ヿ㐀-鿿-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (!stem) stem = 'page-image-' + (index + 1);
  return stem + '.' + ext;
}

function nameFromUrl(url, format, index) {
  let base = '';
  try {
    base = decodeURIComponent(path.basename(new URL(url).pathname));
  } catch (err) {
    base = '';
  }
  return sanitizeFileName(base, format, index);
}

function cacheImage(record) {
  const id = crypto.randomBytes(12).toString('hex');
  cache.set(id, record);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  return id;
}

function getCachedImage(id) {
  const key = String(id || '').toLowerCase();
  if (!/^[a-f0-9]{24}$/.test(key)) return null;
  return cache.get(key) || null;
}

async function prepareImage(buffer) {
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch (err) {
    return null;
  }
  const format = String(meta.format || '').toLowerCase();
  let output = buffer;
  let outputFormat = format;
  if (!IMAGE_MIME[format]) {
    try {
      output = await sharp(buffer, { animated: false }).rotate().png().toBuffer();
    } catch (err) {
      return null;
    }
    outputFormat = 'png';
    meta = await sharp(output)
      .metadata()
      .catch(function () {
        return null;
      });
    if (!meta) return null;
  }
  const width = Number(meta.width) || 0;
  const height = Number(meta.height) || 0;
  if (!width || !height) return null;
  return { buffer: output, format: outputFormat, width: width, height: height };
}

function buildImageRecord(prepared, sourceUrl) {
  if (!prepared || !IMAGE_MIME[prepared.format]) return null;
  return {
    buffer: prepared.buffer,
    contentType: IMAGE_MIME[prepared.format],
    width: prepared.width,
    height: prepared.height,
    sourceUrl: sourceUrl
  };
}

async function downloadCandidate(candidate, pageUrl, allowPrivate, fetchContext) {
  let fetched;
  try {
    fetched = await safeFetchBuffer(
      candidate.url,
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8',
          Referer: pageUrl
        },
        timeout: IMAGE_TIMEOUT,
        context: fetchContext
      },
      allowPrivate,
      MAX_IMAGE_BYTES,
      '图片过大'
    );
  } catch (err) {
    return null;
  }
  if (!fetched.ok) return null;
  const type = String(fetched.contentType || '').toLowerCase();
  if (type && !type.startsWith('image/') && !type.includes('octet-stream') && !type.includes('text/plain')) {
    return null;
  }
  return prepareImage(fetched.buffer);
}

async function fetchPageImages(rawUrl, options) {
  const allowPrivate = !!(options && options.allowPrivate);
  const target = resolveHttpUrl(String(rawUrl || '').trim());
  if (!target) {
    throw fetchError(400, 'INVALID_URL', '请输入有效的网页地址（以 http:// 或 https:// 开头）');
  }

  let pageRes;
  let finalUrl;
  const fetchContext = { preferred: '' };
  try {
    pageRes = await safeFetchBuffer(
      target.href,
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,image/avif,image/webp,image/*;q=0.8,*/*;q=0.5',
          'Accept-Language': 'ja,zh-CN;q=0.8,zh;q=0.7,en;q=0.6'
        },
        timeout: FETCH_TIMEOUT,
        parallel: true,
        context: fetchContext
      },
      allowPrivate,
      MAX_IMAGE_BYTES,
      '网页内容过大'
    );
    finalUrl = pageRes.finalUrl;
  } catch (err) {
    throw translateFetchError(err, '网页加载');
  }

  if (!pageRes.ok) {
    throw fetchError(502, 'PAGE_HTTP_ERROR', '网页请求失败（HTTP ' + pageRes.status + '）');
  }

  const contentType = String(pageRes.contentType || '').toLowerCase();
  const looksImage =
    contentType.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|avif|bmp|tiff?)(\?|$)/i.test(new URL(finalUrl).pathname);
  const looksHtml = contentType.includes('text/html') || contentType.includes('application/xhtml');

  // 直接放图片地址：返回这张图片本身。
  if (looksImage && !looksHtml) {
    const prepared = await prepareImage(pageRes.buffer);
    if (!prepared) {
      throw fetchError(415, 'NOT_SUPPORTED_IMAGE', '图片格式无法读取（已支持 JPG / PNG / WebP / GIF / AVIF 等常见图片）');
    }
    const record = buildImageRecord(prepared, finalUrl);
    if (!record) {
      throw fetchError(415, 'NOT_SUPPORTED_IMAGE', '图片格式无法读取（已支持 JPG / PNG / WebP / GIF / AVIF 等常见图片）');
    }
    record.name = nameFromUrl(finalUrl, prepared.format, 0);
    const id = cacheImage(record);
    return {
      pageUrl: finalUrl,
      images: [
        {
          id,
          sourceUrl: finalUrl,
          width: record.width,
          height: record.height,
          name: record.name
        }
      ],
      totalFound: 1,
      filteredCount: 0
    };
  }

  if (!looksHtml && contentType && !contentType.includes('octet-stream')) {
    throw fetchError(415, 'NOT_HTML', '这个地址不是网页（HTML）或图片');
  }
  if (pageRes.buffer.length > MAX_HTML_BYTES) {
    throw fetchError(413, 'TOO_LARGE', '网页内容过大（超过 8MB）');
  }

  const htmlBuffer = pageRes.buffer;
  const html = decodeHtml(htmlBuffer, contentType);
  const candidates = extractImageCandidates(html, finalUrl);
  if (!candidates.length) {
    throw fetchError(404, 'IMAGE_NOT_FOUND', '这个网页里没有找到图片（可能由脚本动态加载）');
  }

  const ordered = candidates
    .slice()
    .sort(function (a, b) {
      return b.score - a.score;
    })
    .slice(0, MAX_CANDIDATES);

  const accepted = [];
  const seenHashes = new Set();
  await mapLimit(ordered, IMAGE_CONCURRENCY, async function (candidate, index) {
    if (accepted.length >= MAX_RESULTS) return;
    const downloaded = await downloadCandidate(candidate, finalUrl, allowPrivate, fetchContext);
    if (!downloaded) return;
    const hash = crypto.createHash('sha1').update(downloaded.buffer).digest('hex');
    if (seenHashes.has(hash)) return;
    const record = buildImageRecord(downloaded, candidate.url);
    if (!record) return;
    seenHashes.add(hash);
    record.name = nameFromUrl(candidate.url, downloaded.format, index);
    record.score = candidate.score;
    accepted.push(record);
  });

  if (!accepted.length) {
    throw fetchError(
      404,
      'IMAGE_NOT_FOUND',
      '没有找到可读取的图片（可能由脚本动态加载，或图片地址无法访问）'
    );
  }

  accepted.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    return b.width * b.height - a.width * a.height;
  });
  const top = accepted.slice(0, MAX_RESULTS);
  const images = top.map(function (record) {
    const id = cacheImage({
      buffer: record.buffer,
      contentType: record.contentType,
      width: record.width,
      height: record.height,
      name: record.name,
      sourceUrl: record.sourceUrl
    });
    return {
      id,
      sourceUrl: record.sourceUrl,
      width: record.width,
      height: record.height,
      name: record.name
    };
  });

  return {
    pageUrl: finalUrl,
    images,
    totalFound: images.length,
    filteredCount: Math.max(0, candidates.length - images.length)
  };
}

module.exports = {
  fetchPageImages,
  getCachedImage,
  extractImageCandidates,
  isPrivateHost
};

