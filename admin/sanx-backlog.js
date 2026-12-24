// 历史 San-X 专题逐个导入：一次只发放一个专题到待审核池。
// 与 sanx-monitor 的增量巡检完全独立：这里不写 items，只创建 pending 草稿。
const sharp = require('sharp');

const db = require('./db');
const topicWorkspace = require('./topic-workspace');
const {
  BASE,
  fetchText,
  sleep,
  extractProductGroups,
  splitAltNames,
  translateText
} = require('../scripts/sync-sanx');

const TOPICS_URL = BASE + '/ja/topics/?ip=2';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_TOPIC_CANDIDATES = 30;
const MIN_PAGE_DELAY_MS = 900;
const MAX_PAGE_DELAY_MS = 1800;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';

const scanState = {
  running: false,
  phase: 'idle',
  startedAt: '',
  finishedAt: '',
  pagesDone: 0,
  pagesTotal: 0,
  added: 0,
  updated: 0,
  errors: 0,
  lastError: ''
};

const releaseState = {
  running: false,
  phase: 'idle',
  startedAt: '',
  finishedAt: '',
  slug: '',
  title: '',
  created: 0,
  workspaceItems: 0,
  progressDone: 0,
  progressTotal: 0,
  stageMessage: '',
  skippedKnown: 0,
  errors: 0,
  lastError: ''
};

function now() {
  return new Date().toISOString();
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function absoluteUrl(src) {
  if (!src) return '';
  try {
    return new URL(src, BASE).toString();
  } catch (err) {
    return '';
  }
}

function randomDelay(min, max) {
  return min + Math.floor(Math.random() * Math.max(1, max - min + 1));
}

function extractFlight(html) {
  const re = /self\.__next_f\.push\(\[1,("(?:\\.|[^"\\])*")\]\)/g;
  let match;
  let flight = '';
  while ((match = re.exec(html))) flight += JSON.parse(match[1]);
  return flight;
}

function arrayAt(text, start) {
  let depth = 0;
  let inString = false;
  let esc = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return '';
}

function extractArticles(flight) {
  let from = 0;
  while (from < flight.length) {
    const at = flight.indexOf('"data":[', from);
    if (at < 0) break;
    const start = flight.indexOf('[', at);
    const raw = arrayAt(flight, start);
    from = start + 1;
    if (!raw) continue;
    try {
      const list = JSON.parse(raw);
      if (Array.isArray(list) && list.length && list[0] && list[0].slug && list[0].pageTitle) {
        return list;
      }
    } catch (err) {
      // 不是专题数组，继续找下一个。
    }
  }
  return [];
}

function parseTopicsPage(html) {
  const flight = extractFlight(html);
  const articles = extractArticles(flight);
  const pager = flight.match(/"currentPageNum":(\d+)[^}]*"pageCount":(\d+)/);
  return {
    articles: articles,
    currentPage: pager ? Number(pager[1]) : 1,
    pageCount: pager ? Number(pager[2]) : 1
  };
}

function topicUrl(article) {
  if (article.isMembersOnly) return '';
  const slug = String(article.slug || '');
  if (!slug) return '';
  if (article.isCategoryRirakkumaStore) return BASE + '/ja/store-blogs/' + slug + '/';
  if (article.isCategorySpecialSite) return BASE + '/ja/special/' + slug + '/';
  return BASE + '/ja/blog/' + slug + '/';
}

function topicCategory(article) {
  const names = ['Goods', 'Event', 'RirakkumaStore', 'AdvanceInfo', 'SpecialSite', 'Thema', 'GoodsInformation', 'SpecialTravelingEvent', 'Collaboration', 'SecretStory'];
  return names
    .filter(function (name) {
      return article['isCategory' + name] === true;
    })
    .join(',');
}

function topicRow(article) {
  const slug = String(article.slug || '');
  const url = topicUrl(article);
  if (!slug || !url) return null;
  return {
    slug: slug,
    topicId: article.id,
    title: article.pageTitle || '',
    url: url,
    publishedAt: article.publishedAt || 0,
    category: topicCategory(article)
  };
}

function extractJsonValue(text, start) {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  const first = text[i];
  if (first === '"') {
    let esc = false;
    for (let j = i + 1; j < text.length; j += 1) {
      const ch = text[j];
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') {
        try {
          return JSON.parse(text.slice(i, j + 1));
        } catch (err) {
          return null;
        }
      }
    }
    return null;
  }
  if (first === '[' || first === '{') {
    const open = first;
    const close = open === '[' ? ']' : '}';
    let depth = 0;
    let inString = false;
    let esc = false;
    for (let j = i; j < text.length; j += 1) {
      const ch = text[j];
      if (inString) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === open) depth += 1;
      else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(text.slice(i, j + 1));
          } catch (err) {
            return null;
          }
        }
      }
    }
  }
  return null;
}

function collectStrings(value, out) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    value.forEach(function (item) {
      collectStrings(item, out);
    });
  } else if (value && typeof value === 'object') {
    if (typeof value.children === 'string') out.push(value.children);
    else collectStrings(value.children, out);
  }
}

function extractBlogArticle(html) {
  const flight = extractFlight(html);
  const titleMatch = flight.match(/"property":"og:title","content":"([^"]+)"/);
  const imageMatch = flight.match(/"property":"og:image","content":"([^"]+)"/);
  const title = (titleMatch ? titleMatch[1] : '').replace(/\s*\|\s*San-xネット\s*$/, '').trim();
  const ogImage = imageMatch ? imageMatch[1] : '';

  const start = flight.indexOf('"PageBlog_wrapper');
  if (start < 0) return { title: title, ogImage: ogImage, blocks: [] };

  let end = flight.length;
  ['"CommonLineupWrapper', '"BlogRelatedInfoes', '"CommonLayout_footer'].forEach(function (marker) {
    const at = flight.indexOf(marker, start);
    if (at > start && at < end) end = at;
  });
  const region = flight.slice(start, end);
  const blocks = [];

  const figRe = /"className":"BlogImageSet_wrapper[^"]*"/g;
  let match;
  while ((match = figRe.exec(region))) {
    const near = region.slice(match.index, match.index + 900);
    const src = near.match(/"src":"([^"]+)"/);
    if (src) blocks.push({ at: match.index, type: 'figure', src: src[1] });
  }

  const pRe = /\["\$","p","(p-\d+)",\{"children":/g;
  while ((match = pRe.exec(region))) {
    const childAt = region.indexOf('"children":', match.index) + '"children":'.length;
    const value = extractJsonValue(region, childAt);
    const parts = [];
    collectStrings(value, parts);
    blocks.push({ at: match.index, type: 'p', text: parts.join('') });
  }

  blocks.sort(function (a, b) {
    return a.at - b.at;
  });
  return { title: title, ogImage: ogImage, blocks: blocks };
}

function stripTitleSuffix(title) {
  return String(title || '')
    .replace(/\s*\|\s*San-xネット\s*$/, '')
    .replace(/が新発売[♪！!]?$/, '')
    .replace(/が発売中[♪！!]?$/, '')
    .replace(/が登場[♪！!]?$/, '')
    .replace(/発売中[♪！!]?$/, '')
    .trim();
}

function parsePrice(text) {
  const value = String(text || '');
  const match =
    value.match(/価格\s*[：:]?\s*各?\s*([\d,]+)\s*円/) ||
    value.match(/([\d,]+)\s*円/);
  if (!match) return null;
  return Number(match[1].replace(/,/g, '')) || null;
}

function parseDateParts(text) {
  const match = String(text || '').match(
    /発売日\s*[：:]?\s*(\d{4})年\s*(\d{1,2})月(?:\s*(\d{1,2})日)?/
  );
  if (!match) return null;
  return {
    year: Number(match[1]) || null,
    month: Number(match[2]) || null,
    day: Number(match[3]) || null
  };
}

function productEntriesFromBlocks(blocks, title) {
  const explicit = [];
  const bullets = [];
  let allText = '';

  blocks.forEach(function (block) {
    if (!block || block.type !== 'p') return;
    allText += block.text + '\n';
    String(block.text || '')
      .split('\n')
      .forEach(function (line) {
        const text = line.trim();
        if (!text) return;
        const named = text.match(/^商品名\s*[：:]\s*(.+)$/);
        if (named) {
          explicit.push({ nameJa: named[1].trim(), at: block.at, text: block.text });
          return;
        }
        if (/^[・•]\s*/.test(text) && /(円|全\s*\d+\s*種|税込)/.test(text)) {
          const name = text
            .replace(/^[・•]\s*/, '')
            .replace(/\s+[\d,]+\s*円.*$/, '')
            .replace(/\s*[（(]\s*全\s*\d+\s*種.*$/, '')
            .trim();
          if (name) bullets.push({ nameJa: name, at: block.at, text: block.text });
        }
      });
  });

  const source = explicit.length ? explicit : bullets;
  const seen = {};
  const entries = source.filter(function (entry) {
    const key = normalizeName(entry.nameJa);
    if (!key || seen[key]) return false;
    seen[key] = true;
    return true;
  });

  if (!entries.length) {
    entries.push({
      nameJa: stripTitleSuffix(title),
      at: -1,
      text: allText,
      fallback: true
    });
  }

  const figures = blocks.filter(function (block) {
    return block.type === 'figure';
  });
  return entries.map(function (entry) {
    let image = '';
    for (let i = figures.length - 1; i >= 0; i -= 1) {
      if (figures[i].at <= entry.at) {
        image = figures[i].src;
        break;
      }
    }
    if (!image && figures.length) image = figures[0].src;
    return {
      nameJa: entry.nameJa,
      imageSrc: image,
      priceJpy: parsePrice(entry.text),
      explicit: !entry.fallback,
      fallback: !!entry.fallback
    };
  });
}

function buildTopicCandidates(topic, html) {
  const article = extractBlogArticle(html);
  const title = article.title || topic.title || '';
  if (article.blocks.length) {
    const entries = productEntriesFromBlocks(article.blocks, title);
    const dateParts = parseDateParts(
      article.blocks
        .filter(function (block) {
          return block.type === 'p';
        })
        .map(function (block) {
          return block.text;
        })
        .join('\n')
    );
    const counts = {};
    entries.forEach(function (entry) {
      const key = entry.imageSrc || '';
      counts[key] = (counts[key] || 0) + 1;
    });
    return {
      title: title,
      text: article.blocks
        .filter(function (block) {
          return block.type === 'p';
        })
        .map(function (block) {
          return block.text;
        })
        .join('\n')
        .slice(0, 8000),
      dateParts: dateParts,
      candidates: entries.slice(0, MAX_TOPIC_CANDIDATES).map(function (entry) {
        const imageUrl = absoluteUrl(entry.imageSrc || article.ogImage);
        const group = !entry.explicit || (entry.imageSrc && counts[entry.imageSrc] > 1);
        return {
          nameJa: entry.nameJa,
          imageUrl: imageUrl,
          kind: group ? 'group_poster' : 'single_item',
          priceJpy: entry.priceJpy,
          fallback: entry.fallback,
          noImage: !imageUrl
        };
      })
    };
  }

  const groups = extractProductGroups(html);
  const names = [];
  groups.forEach(function (group) {
    const imageUrl = absoluteUrl(group.src);
    splitAltNames(group.alt).forEach(function (nameJa) {
      names.push({
        nameJa: nameJa,
        imageUrl: imageUrl,
        kind: splitAltNames(group.alt).length === 1 ? 'single_item' : 'group_poster',
        priceJpy: null,
        fallback: false,
        noImage: !imageUrl
      });
    });
  });
  if (!names.length) {
    const ogMatch = html.match(/<meta\b[^>]*property="og:image"[^>]*content="([^"]+)"/);
    const imageUrl = absoluteUrl(ogMatch ? ogMatch[1] : '');
    names.push({
      nameJa: stripTitleSuffix(title),
      imageUrl: imageUrl,
      kind: 'group_poster',
      priceJpy: null,
      fallback: true,
      noImage: !imageUrl
    });
  }
  return {
    title: title,
    text: '',
    dateParts: null,
    candidates: names.slice(0, MAX_TOPIC_CANDIDATES)
  };
}

async function fetchImage(url) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(function () {
      controller.abort();
    }, 45000);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' },
        signal: controller.signal
      });
      if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + url);
      const length = Number(res.headers.get('content-length')) || 0;
      if (length > MAX_IMAGE_BYTES) throw new Error('图片超过 8MB: ' + url);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > MAX_IMAGE_BYTES) throw new Error('图片超过 8MB: ' + url);
      const meta = await sharp(buffer).metadata();
      let format = meta.format;
      if (format === 'jpeg') format = 'jpg';
      if (['jpg', 'png', 'webp', 'gif'].indexOf(format) < 0) {
        throw new Error('不支持的图片格式 ' + (meta.format || 'unknown') + ': ' + url);
      }
      return { buffer: buffer, format: format };
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new Error('图片下载失败');
}

async function scanTopicQueue(options) {
  const opts = options || {};
  if (scanState.running) {
    const err = new Error('专题列表正在扫描');
    err.code = 'BACKLOG_RUNNING';
    throw err;
  }
  if (releaseState.running) {
    const err = new Error('专题正在发放，请稍后再扫描');
    err.code = 'BACKLOG_RUNNING';
    throw err;
  }

  scanState.running = true;
  scanState.phase = 'listing';
  scanState.startedAt = now();
  scanState.finishedAt = '';
  scanState.pagesDone = 0;
  scanState.pagesTotal = 0;
  scanState.added = 0;
  scanState.updated = 0;
  scanState.errors = 0;
  scanState.lastError = '';

  try {
    let firstHtml = '';
    let firstError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        firstHtml = await fetchText(TOPICS_URL);
        firstError = null;
        break;
      } catch (err) {
        firstError = err;
        if (attempt === 0) await sleep(1500);
      }
    }
    if (!firstHtml) throw firstError || new Error('专题列表抓取失败');

    const first = parseTopicsPage(firstHtml);
    if (!first.articles.length) {
      throw new Error('专题列表未解析到条目，官网结构可能已变化');
    }
    const limit = Math.min(
      opts.maxPages ? Number(opts.maxPages) : first.pageCount,
      first.pageCount
    );
    scanState.pagesTotal = limit;
    scanState.phase = 'scanning';

    for (let page = 1; page <= limit; page += 1) {
      let parsed = page === 1 ? first : null;
      if (!parsed) {
        let html = '';
        let lastError = null;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            await sleep(randomDelay(MIN_PAGE_DELAY_MS, MAX_PAGE_DELAY_MS));
            html = await fetchText(TOPICS_URL + '&page=' + page);
            lastError = null;
            break;
          } catch (err) {
            lastError = err;
          }
        }
        if (!html) {
          scanState.errors += 1;
          scanState.lastError = (lastError && lastError.message) || '第 ' + page + ' 页抓取失败';
          scanState.pagesDone = page;
          continue;
        }
        try {
          parsed = parseTopicsPage(html);
        } catch (err) {
          scanState.errors += 1;
          scanState.lastError = err.message;
          scanState.pagesDone = page;
          continue;
        }
      }

      const rows = parsed.articles.map(topicRow).filter(Boolean);
      const result = db.upsertTopicQueue(rows);
      scanState.added += result.added;
      scanState.updated += result.updated;
      scanState.pagesDone = page;
    }

    scanState.phase = 'done';
    scanState.finishedAt = now();
    scanState.running = false;
    return clone(scanState);
  } catch (err) {
    scanState.errors += 1;
    scanState.lastError = err.message;
    scanState.phase = 'error';
    scanState.finishedAt = now();
    scanState.running = false;
    throw err;
  }
}

async function releaseNextTopic(options) {
  const wsOpts = options && options.workspaceOptions;
  if (releaseState.running) {
    const err = new Error('专题正在发放');
    err.code = 'BACKLOG_RUNNING';
    throw err;
  }
  if (scanState.running) {
    const err = new Error('专题列表正在扫描，请稍后再发下一个');
    err.code = 'BACKLOG_RUNNING';
    throw err;
  }

  const active = db.getActiveTopic();
  if (active && db.countPendingBySlug('topic-' + active.slug) > 0) {
    const err = new Error('当前专题还有草稿未审核/驳回，全部清理后才能发下一个');
    err.code = 'TOPIC_NOT_CLEARED';
    throw err;
  }
  if (active && topicWorkspace.hasOpen(active.slug, wsOpts)) {
    const err = new Error('当前专题工作区还没有结束，请先在工作区里处理完并点「结束当前专题工作区」');
    err.code = 'TOPIC_NOT_CLEARED';
    throw err;
  }
  if (active) {
    db.setTopicStatus(active.slug, 'cleared', {
      candidateCount: active.candidateCount,
      clearedAt: now(),
      note: active.note || '草稿已全部清理'
    });
  }

  const topic = db.getNextQueuedTopic();
  if (!topic) {
    const err = new Error('没有待发放的专题，请先扫描官网专题列表');
    err.code = 'TOPIC_QUEUE_EMPTY';
    throw err;
  }

  releaseState.running = true;
  releaseState.phase = 'fetch';
  releaseState.startedAt = now();
  releaseState.finishedAt = '';
  releaseState.slug = topic.slug;
  releaseState.title = topic.title;
  releaseState.created = 0;
  releaseState.workspaceItems = 0;
  releaseState.progressDone = 0;
  releaseState.progressTotal = 0;
  releaseState.stageMessage = '';
  releaseState.skippedKnown = 0;
  releaseState.errors = 0;
  releaseState.lastError = '';

  try {
    let html = '';
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        if (attempt > 0) await sleep(1500);
        html = await fetchText(topic.url);
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!html) throw lastError || new Error('专题页抓取失败');

    releaseState.phase = 'workspace';
    releaseState.stageMessage = '解析专题页并收集有效图片…';
    const ws = await topicWorkspace.createWorkspace(
      topic,
      html,
      {
        extractBlogArticle: extractBlogArticle,
        buildTopicCandidates: buildTopicCandidates,
        absoluteUrl: absoluteUrl,
        translateText: translateText,
        fetchImage: fetchImage,
        sleep: sleep,
        onProgress: function (phase, done, total, message) {
          releaseState.phase = phase || 'images';
          releaseState.progressDone = done || 0;
          releaseState.progressTotal = total || 0;
          releaseState.stageMessage = message || '';
        }
      },
      wsOpts
    );

    releaseState.workspaceItems = (ws.items || []).length;
    releaseState.progressDone = (ws.items || []).length + (ws.poster ? 1 : 0);
    db.setTopicStatus(topic.slug, 'active', {
      candidateCount: releaseState.workspaceItems,
      releasedAt: now(),
      note:
        '专题工作区：海报 ' + (ws.poster ? 1 : 0) + ' 张，内容图 ' +
        releaseState.workspaceItems + ' 张' +
        (ws.warnings && ws.warnings.length ? '；' + ws.warnings.join('；') : '')
    });

    releaseState.phase = 'done';
    releaseState.stageMessage = '';
    releaseState.finishedAt = now();
    releaseState.running = false;
    const updated = db.getTopicQueue(topic.slug);
    return {
      topic: updated,
      workspace: true,
      workspaceItems: releaseState.workspaceItems,
      poster: !!(ws.poster),
      created: 0,
      skippedKnown: 0,
      errors: releaseState.errors
    };
  } catch (err) {
    releaseState.errors += 1;
    releaseState.lastError = err.message;
    releaseState.phase = 'error';
    releaseState.finishedAt = now();
    releaseState.running = false;
    if (topicWorkspace.hasOpen(topic.slug, wsOpts)) {
      // 工作区已经落盘时仍按 active 处理，避免未结束的工作区被误清。
      db.setTopicStatus(topic.slug, 'active', {
        candidateCount: releaseState.workspaceItems,
        releasedAt: now(),
        note: '工作区建立后出错：' + err.message
      });
    } else {
      db.setTopicStatus(topic.slug, 'queued', {
        candidateCount: topic.candidateCount,
        note: '导入失败：' + err.message
      });
    }
    throw err;
  }
}

function skipTopic(slug) {
  if (releaseState.running || scanState.running) {
    const err = new Error('后台任务正在运行，请稍后再跳过');
    err.code = 'BACKLOG_RUNNING';
    throw err;
  }
  let target = null;
  if (slug) target = db.getTopicQueue(slug);
  if (!target) target = db.getActiveTopic() || db.getNextQueuedTopic();
  if (!target) {
    const err = new Error('没有可跳过的专题');
    err.code = 'TOPIC_QUEUE_EMPTY';
    throw err;
  }
  if (target.status === 'active' && db.countPendingBySlug('topic-' + target.slug) > 0) {
    const err = new Error('当前专题还有草稿未清理，不能跳过');
    err.code = 'TOPIC_NOT_CLEARED';
    throw err;
  }
  if (target.status === 'active' && topicWorkspace.hasOpen(target.slug)) {
    const err = new Error('当前专题工作区还没有结束，请先结束工作区再跳过');
    err.code = 'TOPIC_NOT_CLEARED';
    throw err;
  }
  if (target.status !== 'queued' && target.status !== 'active') {
    const err = new Error('该专题已经处理过了');
    err.code = 'TOPIC_NOT_FOUND';
    throw err;
  }
  return db.setTopicStatus(target.slug, 'skipped', {
    candidateCount: target.candidateCount,
    clearedAt: now(),
    note: '手动跳过'
  });
}

function backlogState() {
  const counts = db.topicQueueCounts();
  const activeRecord = db.getActiveTopic();
  const workspaceInfo = activeRecord ? topicWorkspace.summary(activeRecord.slug) : null;
  const active = activeRecord
    ? Object.assign({}, activeRecord, {
        pendingCount: db.countPendingBySlug('topic-' + activeRecord.slug),
        workspaceOpen: !!(workspaceInfo && workspaceInfo.open),
        workspaceItems: workspaceInfo ? workspaceInfo.itemCount : 0,
        workspaceSubmitted: workspaceInfo ? workspaceInfo.submittedCount : 0,
        workspaceRemaining: workspaceInfo ? workspaceInfo.remaining : 0
      })
    : null;
  const next = db.getNextQueuedTopic();
  return {
    scan: clone(scanState),
    release: clone(releaseState),
    counts: counts,
    active: active,
    next: next,
    canReleaseNext: !active || (active.pendingCount === 0 && !active.workspaceOpen),
    topicPendingTotal: db.countPendingBySource('sanx_topic')
  };
}

module.exports = {
  TOPICS_URL,
  scanTopicQueue,
  releaseNextTopic,
  skipTopic,
  backlogState,
  scanState: function () {
    return clone(scanState);
  },
  releaseState: function () {
    return clone(releaseState);
  },
  buildTopicCandidates,
  parseTopicsPage,
  extractBlogArticle,
  fetchImage
};
