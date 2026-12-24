// 本地图鉴后台数据库：Node 22 内置 node:sqlite，无第三方依赖。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// 测试迁移时可用 MWJ_DB_PATH 指向数据库副本，缺省仍是正式库。
const DB_FILE = process.env.MWJ_DB_PATH
  ? path.resolve(process.env.MWJ_DB_PATH)
  : path.join(DATA_DIR, 'mengwuji.db');
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
  CREATE TABLE IF NOT EXISTS series (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_ja TEXT DEFAULT '',
    year INTEGER,
    category TEXT DEFAULT '',
    banner TEXT DEFAULT '',
    source_url TEXT DEFAULT '',
    note TEXT DEFAULT '',
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    series_id TEXT NOT NULL,
    name TEXT NOT NULL,
    name_ja TEXT DEFAULT '',
    item_no TEXT DEFAULT '',
    character TEXT DEFAULT '熊哥',
    characters TEXT DEFAULT '',
    category TEXT DEFAULT '',
    year INTEGER,
    release_month INTEGER,
    release_day INTEGER,
    price_jpy INTEGER,
    image TEXT DEFAULT '',
    image_status TEXT DEFAULT 'placeholder',
    image_type TEXT DEFAULT 'single_item',
    image_note TEXT DEFAULT '',
    source_url TEXT DEFAULT '',
    group_image TEXT DEFAULT '',
    tags TEXT DEFAULT '',
    is_placeholder INTEGER DEFAULT 0,
    sort_order INTEGER DEFAULT NULL,
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT '',
    FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_items_series ON items(series_id);
  CREATE INDEX IF NOT EXISTS idx_items_year ON items(year);

  CREATE TABLE IF NOT EXISTS item_series (
    item_id TEXT NOT NULL,
    series_id TEXT NOT NULL,
    PRIMARY KEY (item_id, series_id),
    FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
    FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_item_series_series ON item_series(series_id);

  CREATE TABLE IF NOT EXISTS item_detail_items (
    id TEXT PRIMARY KEY,
    parent_item_id TEXT NOT NULL,
    name TEXT NOT NULL,
    name_ja TEXT DEFAULT '',
    image TEXT DEFAULT '',
    image_status TEXT DEFAULT 'placeholder',
    image_note TEXT DEFAULT '',
    source_url TEXT DEFAULT '',
    is_placeholder INTEGER DEFAULT 0,
    sort_order INTEGER DEFAULT NULL,
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT '',
    FOREIGN KEY (parent_item_id) REFERENCES items(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_item_detail_parent ON item_detail_items(parent_item_id);

  CREATE TABLE IF NOT EXISTS history_topics (
    id INTEGER PRIMARY KEY,
    year INTEGER NOT NULL,
    month INTEGER NOT NULL,
    title_ja TEXT DEFAULT '',
    title_zh TEXT DEFAULT '',
    image TEXT DEFAULT '',
    source_url TEXT DEFAULT '',
    description TEXT DEFAULT '',
    published_at INTEGER,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_history_topics_year ON history_topics(year);

  CREATE TABLE IF NOT EXISTS item_topics (
    item_id TEXT NOT NULL,
    topic_id INTEGER NOT NULL,
    PRIMARY KEY (item_id, topic_id),
    FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
    FOREIGN KEY (topic_id) REFERENCES history_topics(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_item_topics_topic ON item_topics(topic_id);

  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS name_prefixes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    category TEXT NOT NULL DEFAULT '',
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_name_prefixes_category ON name_prefixes(category);

  CREATE TABLE IF NOT EXISTS character_types (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS ocr_name_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name_ja TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name_zh TEXT DEFAULT '',
    character TEXT DEFAULT '',
    category TEXT DEFAULT '',
    aliases TEXT DEFAULT '',
    status TEXT DEFAULT 'pending',
    source TEXT DEFAULT 'cutout_tool',
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS cutout_filter_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    batch_id TEXT DEFAULT '',
    filename TEXT DEFAULT '',
    image_width INTEGER DEFAULT 0,
    image_height INTEGER DEFAULT 0,
    box_index INTEGER DEFAULT 0,
    x INTEGER DEFAULT 0,
    y INTEGER DEFAULT 0,
    w INTEGER DEFAULT 0,
    h INTEGER DEFAULT 0,
    area INTEGER DEFAULT 0,
    aspect REAL DEFAULT 0,
    reason TEXT DEFAULT '',
    ocr_text TEXT DEFAULT '',
    ocr_confidence INTEGER DEFAULT 0,
    color_variance REAL,
    created_at TEXT DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_cutout_filter_logs_created ON cutout_filter_logs(created_at);

  CREATE TABLE IF NOT EXISTS recognition_samples (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    crop_hash TEXT DEFAULT '',
    name_ja TEXT DEFAULT '',
    name_zh TEXT DEFAULT '',
    character TEXT DEFAULT '',
    category TEXT DEFAULT '',
    price_jpy TEXT DEFAULT '',
    ocr_raw TEXT DEFAULT '',
    color_signature TEXT DEFAULT '',
    image_mime TEXT DEFAULT 'image/jpeg',
    image_base64 TEXT DEFAULT '',
    width INTEGER DEFAULT 0,
    height INTEGER DEFAULT 0,
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_recognition_samples_updated ON recognition_samples(updated_at);
  CREATE INDEX IF NOT EXISTS idx_recognition_samples_hash ON recognition_samples(crop_hash);

  CREATE INDEX IF NOT EXISTS idx_items_category ON items(category);
  CREATE INDEX IF NOT EXISTS idx_series_category ON series(category);

  CREATE TABLE IF NOT EXISTS pending_candidates (
    id TEXT PRIMARY KEY,
    source_key TEXT NOT NULL UNIQUE,
    source_type TEXT NOT NULL DEFAULT 'sanx',
    source_url TEXT DEFAULT '',
    series_slug TEXT DEFAULT '',
    name TEXT DEFAULT '',
    name_ja TEXT DEFAULT '',
    character TEXT DEFAULT '',
    characters TEXT DEFAULT '',
    category TEXT DEFAULT '',
    series_id TEXT DEFAULT '',
    item_no TEXT DEFAULT '',
    price_jpy INTEGER,
    year INTEGER,
    release_month INTEGER,
    release_day INTEGER,
    original_url TEXT DEFAULT '',
    original_local TEXT DEFAULT '',
    original_sha1 TEXT DEFAULT '',
    original_kind TEXT DEFAULT 'group_poster',
    cutout_local TEXT DEFAULT '',
    cutout_warning TEXT DEFAULT '',
    upload_local TEXT DEFAULT '',
    cover_local TEXT DEFAULT '',
    cover_source TEXT DEFAULT 'placeholder',
    recognition TEXT DEFAULT '',
    confidence INTEGER DEFAULT 0,
    note TEXT DEFAULT '',
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_pending_created ON pending_candidates(created_at);
  CREATE INDEX IF NOT EXISTS idx_pending_slug ON pending_candidates(series_slug);

  CREATE TABLE IF NOT EXISTS sanx_ledger (
    source_key TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'candidate',
    series_slug TEXT DEFAULT '',
    title_ja TEXT DEFAULT '',
    source_url TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    payload_hash TEXT DEFAULT '',
    item_id TEXT DEFAULT '',
    note TEXT DEFAULT '',
    first_seen_at TEXT DEFAULT '',
    last_seen_at TEXT DEFAULT '',
    decided_at TEXT DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_sanx_ledger_kind ON sanx_ledger(kind);

  CREATE TABLE IF NOT EXISTS sanx_topic_queue (
    slug TEXT PRIMARY KEY,
    topic_id INTEGER,
    title TEXT DEFAULT '',
    url TEXT DEFAULT '',
    published_at INTEGER,
    category TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued',
    candidate_count INTEGER DEFAULT 0,
    note TEXT DEFAULT '',
    released_at TEXT DEFAULT '',
    cleared_at TEXT DEFAULT '',
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
  );

  CREATE INDEX IF NOT EXISTS idx_topic_queue_status
    ON sanx_topic_queue(status, published_at DESC);

  INSERT OR IGNORE INTO item_series (item_id, series_id)
  SELECT id, series_id FROM items;
`);

function now() {
  return new Date().toISOString();
}

function splitList(value) {
  if (Array.isArray(value)) return value.filter(Boolean);
  return String(value || '')
    .split(',')
    .map(function (s) {
      return s.trim();
    })
    .filter(Boolean);
}

function parseStringList(value) {
  if (!value) return [];
  try {
    const list = JSON.parse(value);
    if (!Array.isArray(list)) return [];
    return list.filter(function (item) {
      return typeof item === 'string' && item;
    });
  } catch (err) {
    return [];
  }
}

// 按商品大类保存的展示主题：{ goods: '主题A', limited: '主题B' }。
function parseThemeMap(value) {
  if (!value) return {};
  try {
    const map = JSON.parse(value);
    if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
    const out = {};
    Object.keys(map).forEach(function (key) {
      const label = typeof map[key] === 'string' ? map[key].trim() : '';
      if (label) out[key] = label;
    });
    return out;
  } catch (err) {
    return {};
  }
}

function toSeries(row) {
  return {
    id: row.id,
    name: row.name,
    nameJa: row.name_ja,
    year: row.year,
    releaseMonth: row.release_month,
    category: row.category,
    productType: row.product_type || 'goods',
    extraProductTypes: parseStringList(row.extra_product_types),
    themeByType: parseThemeMap(row.theme_by_type),
    lotteryLine: row.lottery_line || '',
    lotteryPart: row.lottery_part || '',
    customTheme: row.custom_theme || '',
    seriesPart: row.series_part || '',
    banner: row.banner,
    posters: parseStringList(row.posters),
    sourceUrl: row.source_url,
    note: row.note,
    sortOrder: row.sort_order,
    planId: row.plan_id || '',
    origin: row.origin || 'legacy',
    topicId: row.history_topic_id ? Number(row.history_topic_id) : null,
    itemCount: row.item_count || 0
  };
}

function toItem(row, seriesIds) {
  const ids = seriesIds && seriesIds.length ? seriesIds : [row.series_id];
  return {
    id: row.id,
    seriesId: row.series_id,
    seriesIds: ids,
    name: row.name,
    nameJa: row.name_ja,
    itemNo: row.item_no,
    character: row.character,
    characters: splitList(row.characters),
    category: row.category,
    prizeGrade: row.prize_grade || '',
    year: row.year,
    releaseMonth: row.release_month,
    releaseDay: row.release_day,
    priceJpy: row.price_jpy,
    image: row.image,
    imageStatus: row.image_status,
    imageType: row.image_type,
    imageNote: row.image_note,
    sourceUrl: row.source_url,
    groupImage: row.group_image,
    tags: splitList(row.tags),
    isPlaceholder: !!row.is_placeholder,
    sortOrder: row.sort_order,
    status: row.status || 'approved',
    batchId: row.batch_id || '',
    purchaseNote: row.purchase_note || '',
    authenticityNote: row.authenticity_note || '',
    sourceNote: row.source_note || '',
    templateId: row.template_id || '',
    styleId: row.style_id || '',
    origin: row.origin || 'legacy'
  };
}

function toPending(row) {
  let recognition = null;
  if (row.recognition) {
    try {
      recognition = JSON.parse(row.recognition);
    } catch (err) {
      recognition = null;
    }
  }
  return {
    id: row.id,
    sourceKey: row.source_key,
    sourceType: row.source_type,
    sourceUrl: row.source_url,
    seriesSlug: row.series_slug,
    topicSlug:
      row.source_type === 'sanx_topic' && row.series_slug.indexOf('topic-') === 0
        ? row.series_slug.slice(6)
        : '',
    name: row.name,
    nameJa: row.name_ja,
    character: row.character,
    characters: splitList(row.characters),
    category: row.category,
    seriesId: row.series_id,
    itemNo: row.item_no,
    priceJpy: row.price_jpy,
    year: row.year,
    releaseMonth: row.release_month,
    releaseDay: row.release_day,
    originalUrl: row.original_url,
    originalLocal: row.original_local,
    originalSha1: row.original_sha1,
    originalKind: row.original_kind,
    cutoutLocal: row.cutout_local,
    cutoutWarning: row.cutout_warning,
    uploadLocal: row.upload_local,
    coverLocal: row.cover_local,
    coverSource: row.cover_source,
    recognition: recognition,
    confidence: row.confidence,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toHistoryTopic(row) {
  return {
    id: row.id,
    year: row.year,
    month: row.month,
    titleJa: row.title_ja,
    titleZh: row.title_zh,
    image: row.image,
    sourceUrl: row.source_url,
    description: row.description,
    publishedAt: row.published_at,
    sortOrder: row.sort_order
  };
}

const DEFAULT_CATEGORIES = [
  '毛绒玩偶',
  '挂件',
  '文具',
  '餐具',
  '杂货',
  '美妆',
  '联名',
  '其他'
];

function toCategory(row) {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    itemCount: row.item_count || 0,
    seriesCount: row.series_count || 0,
    prefixCount: row.prefix_count || 0
  };
}

function toNamePrefix(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    sortOrder: row.sort_order,
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || ''
  };
}

function categoryCounts() {
  return (
    '(SELECT COUNT(*) FROM items i WHERE i.category = c.name COLLATE NOCASE) AS item_count, ' +
    '(SELECT COUNT(*) FROM series s WHERE s.category = c.name COLLATE NOCASE) AS series_count, ' +
    '(SELECT COUNT(*) FROM name_prefixes np WHERE np.category = c.name COLLATE NOCASE) AS prefix_count'
  );
}

function listCategories() {
  return db
    .prepare(
      'SELECT c.*, ' +
        categoryCounts() +
        ' FROM categories c ORDER BY c.sort_order ASC, c.name COLLATE NOCASE ASC'
    )
    .all()
    .map(toCategory);
}

function getCategory(id) {
  const row = db
    .prepare('SELECT c.*, ' + categoryCounts() + ' FROM categories c WHERE c.id = ?')
    .get(Number(id));
  return row ? toCategory(row) : null;
}

function categoryExists(name) {
  return !!db
    .prepare('SELECT 1 FROM categories WHERE name = ? COLLATE NOCASE')
    .get(String(name || '').trim());
}

function categoryUsage(name) {
  const itemRow = db
    .prepare('SELECT COUNT(*) AS c FROM items WHERE category = ? COLLATE NOCASE')
    .get(name);
  const seriesRow = db
    .prepare('SELECT COUNT(*) AS c FROM series WHERE category = ? COLLATE NOCASE')
    .get(name);
  return { items: itemRow.c, series: seriesRow.c };
}

function saveCategory(input) {
  const name = String(input.name || '').trim();
  if (!name) {
    const err = new Error('类型名不能为空');
    err.code = 'VALIDATION';
    throw err;
  }
  const id = Number(input.id) || 0;
  const existing = id ? getCategory(id) : null;
  if (id && !existing) throw new Error('类型不存在');
  const duplicate = db
    .prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND id <> ?')
    .get(name, id);
  if (duplicate) {
    const err = new Error('类型「' + name + '」已存在');
    err.code = 'CATEGORY_DUPLICATE';
    throw err;
  }
  const stamp = now();

  if (!existing) {
    const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get().m;
    const sortOrder =
      input.sortOrder === undefined || input.sortOrder === ''
        ? max + 10
        : Number(input.sortOrder) || 0;
    const result = db
      .prepare(
        'INSERT INTO categories (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)'
      )
      .run(name, sortOrder, stamp, stamp);
    return getCategory(Number(result.lastInsertRowid));
  }

  const oldName = existing.name;
  const sortOrder =
    input.sortOrder === undefined || input.sortOrder === ''
      ? existing.sortOrder
      : Number(input.sortOrder) || 0;
  db.exec('BEGIN');
  try {
    db.prepare(
      'UPDATE categories SET name = ?, sort_order = ?, updated_at = ? WHERE id = ?'
    ).run(name, sortOrder, stamp, id);
    db.prepare(
      'UPDATE items SET category = ?, updated_at = ? WHERE category = ? COLLATE NOCASE'
    ).run(name, stamp, oldName);
    db.prepare(
      'UPDATE series SET category = ?, updated_at = ? WHERE category = ? COLLATE NOCASE'
    ).run(name, stamp, oldName);
    db.prepare(
      'UPDATE name_prefixes SET category = ?, updated_at = ? WHERE category = ? COLLATE NOCASE'
    ).run(name, stamp, oldName);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getCategory(id);
}

function deleteCategory(id) {
  const category = getCategory(id);
  if (!category) throw new Error('类型不存在');
  const usage = { items: category.itemCount, series: category.seriesCount };
  if (usage.items || usage.series) {
    const err = new Error(
      '类型「' + category.name + '」正在使用中（单品 ' + usage.items + '、系列 ' + usage.series + '），不能删除'
    );
    err.code = 'CATEGORY_IN_USE';
    err.usage = usage;
    throw err;
  }
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM name_prefixes WHERE category = ? COLLATE NOCASE').run(category.name);
    db.prepare('DELETE FROM categories WHERE id = ?').run(category.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return category;
}

function listNamePrefixes() {
  return db
    .prepare(
      'SELECT p.* FROM name_prefixes p ' +
        'LEFT JOIN categories c ON c.name = p.category COLLATE NOCASE ' +
        'ORDER BY COALESCE(c.sort_order, 9999) ASC, p.category COLLATE NOCASE ASC, ' +
        'p.sort_order ASC, p.id ASC'
    )
    .all()
    .map(toNamePrefix);
}

function getNamePrefix(id) {
  const row = db.prepare('SELECT * FROM name_prefixes WHERE id = ?').get(Number(id));
  return row ? toNamePrefix(row) : null;
}

function findNamePrefixByName(name) {
  const text = String(name || '').trim();
  if (!text) return null;
  const row = db
    .prepare('SELECT * FROM name_prefixes WHERE name = ? COLLATE NOCASE')
    .get(text);
  return row ? toNamePrefix(row) : null;
}

function saveNamePrefix(input) {
  const name = String((input && input.name) || '').trim().slice(0, 60);
  const category = String((input && input.category) || '').trim();
  if (!name) {
    const err = new Error('名称前缀不能为空');
    err.code = 'VALIDATION';
    throw err;
  }
  if (!category) {
    const err = new Error('请选择名称前缀所属类型');
    err.code = 'VALIDATION';
    throw err;
  }
  if (!categoryExists(category)) {
    const err = new Error('类型「' + category + '」不存在，请先在类型管理中创建');
    err.code = 'CATEGORY_NOT_FOUND';
    throw err;
  }
  const id = Number(input && input.id) || 0;
  const existing = id ? getNamePrefix(id) : null;
  if (id && !existing) throw new Error('名称前缀选项不存在');
  const duplicate = db
    .prepare('SELECT id, category FROM name_prefixes WHERE name = ? COLLATE NOCASE AND id <> ?')
    .get(name, id);
  if (duplicate) {
    const err = new Error(
      '名称前缀「' + name + '」已存在，已属于类型「' + duplicate.category + '」'
    );
    err.code = 'NAME_PREFIX_DUPLICATE';
    throw err;
  }
  const stamp = now();
  if (!existing) {
    const max = db
      .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM name_prefixes WHERE category = ? COLLATE NOCASE')
      .get(category).m;
    const result = db
      .prepare(
        'INSERT INTO name_prefixes (name, category, sort_order, created_at, updated_at) ' +
          'VALUES (?, ?, ?, ?, ?)'
      )
      .run(name, category, max + 10, stamp, stamp);
    return getNamePrefix(Number(result.lastInsertRowid));
  }
  db.prepare(
    'UPDATE name_prefixes SET name = ?, category = ?, updated_at = ? WHERE id = ?'
  ).run(name, category, stamp, id);
  return getNamePrefix(id);
}

function deleteNamePrefix(id) {
  const prefix = getNamePrefix(id);
  if (!prefix) throw new Error('名称前缀选项不存在');
  db.prepare('DELETE FROM name_prefixes WHERE id = ?').run(prefix.id);
  return prefix;
}

const DEFAULT_CHARACTERS = ['熊哥', '熊妹', '茶小熊', '鼻孔鸡'];

// 历史数据里偶尔用全角逗号或顿号分隔角色，统计和重命名时一并兼容。
function splitCharacterNames(value) {
  return String(value || '')
    .split(/[,，、]/)
    .map(function (name) {
      return name.trim();
    })
    .filter(Boolean);
}

function characterListSql(column) {
  return (
    "REPLACE(REPLACE(REPLACE(COALESCE(" + column + ", ''), '，', ','), '、', ','), ', ', ',')"
  );
}

function characterTypeCounts() {
  return (
    '(SELECT COUNT(*) FROM items i WHERE i.character = c.name COLLATE NOCASE ' +
    "OR instr(',' || " + characterListSql('i.characters') + " || ',', ',' || c.name || ',') > 0) AS item_count, " +
    '(SELECT COUNT(*) FROM pending_candidates p WHERE p.character = c.name COLLATE NOCASE ' +
    "OR instr(',' || " + characterListSql('p.characters') + " || ',', ',' || c.name || ',') > 0) AS pending_count"
  );
}

function toCharacterType(row) {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sort_order,
    itemCount: row.item_count || 0,
    pendingCount: row.pending_count || 0
  };
}

function listCharacterTypes() {
  return db
    .prepare(
      'SELECT c.*, ' +
        characterTypeCounts() +
        ' FROM character_types c ORDER BY c.sort_order ASC, c.name COLLATE NOCASE ASC'
    )
    .all()
    .map(toCharacterType);
}

function getCharacterType(id) {
  const row = db
    .prepare('SELECT c.*, ' + characterTypeCounts() + ' FROM character_types c WHERE c.id = ?')
    .get(Number(id));
  return row ? toCharacterType(row) : null;
}

function characterTypeExists(name) {
  return !!db
    .prepare('SELECT 1 FROM character_types WHERE name = ? COLLATE NOCASE')
    .get(String(name || '').trim());
}

function renameCharacterList(table, columnId, columnList, oldName, newName, stamp) {
  const rows = db
    .prepare(
      'SELECT ' + columnId + ' AS id, ' + columnList + ' AS list FROM ' + table +
      " WHERE instr(',' || " + characterListSql(columnList) + " || ',', ',' || ? || ',') > 0"
    )
    .all(oldName);
  const update = db.prepare(
    'UPDATE ' + table + ' SET ' + columnList + ' = ?, updated_at = ? WHERE ' + columnId + ' = ?'
  );
  rows.forEach(function (row) {
    const list = splitCharacterNames(row.list).map(function (name) {
      return name === oldName ? newName : name;
    });
    update.run(list.join(','), stamp, row.id);
  });
}

function saveCharacterType(input) {
  const name = String(input.name || '').trim();
  if (!name) {
    const err = new Error('角色名不能为空');
    err.code = 'VALIDATION';
    throw err;
  }
  const id = Number(input.id) || 0;
  const existing = id ? getCharacterType(id) : null;
  if (id && !existing) throw new Error('角色不存在');
  const duplicate = db
    .prepare('SELECT id FROM character_types WHERE name = ? COLLATE NOCASE AND id <> ?')
    .get(name, id);
  if (duplicate) {
    const err = new Error('角色「' + name + '」已存在');
    err.code = 'CHARACTER_DUPLICATE';
    throw err;
  }
  const stamp = now();

  if (!existing) {
    const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM character_types').get().m;
    const sortOrder =
      input.sortOrder === undefined || input.sortOrder === ''
        ? max + 10
        : Number(input.sortOrder) || 0;
    const result = db
      .prepare(
        'INSERT INTO character_types (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)'
      )
      .run(name, sortOrder, stamp, stamp);
    return getCharacterType(Number(result.lastInsertRowid));
  }

  const oldName = existing.name;
  const sortOrder =
    input.sortOrder === undefined || input.sortOrder === ''
      ? existing.sortOrder
      : Number(input.sortOrder) || 0;
  db.exec('BEGIN');
  try {
    db.prepare(
      'UPDATE character_types SET name = ?, sort_order = ?, updated_at = ? WHERE id = ?'
    ).run(name, sortOrder, stamp, id);
    db.prepare(
      'UPDATE items SET character = ?, updated_at = ? WHERE character = ? COLLATE NOCASE'
    ).run(name, stamp, oldName);
    db.prepare(
      'UPDATE pending_candidates SET character = ?, updated_at = ? WHERE character = ? COLLATE NOCASE'
    ).run(name, stamp, oldName);
    renameCharacterList('items', 'id', 'characters', oldName, name, stamp);
    renameCharacterList('pending_candidates', 'id', 'characters', oldName, name, stamp);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getCharacterType(id);
}

function deleteCharacterType(id) {
  const character = getCharacterType(id);
  if (!character) throw new Error('角色不存在');
  const usage = { items: character.itemCount, pending: character.pendingCount };
  if (usage.items || usage.pending) {
    const err = new Error(
      '角色「' + character.name + '」正在使用中（单品 ' + usage.items + '、待审核 ' + usage.pending + '），不能删除'
    );
    err.code = 'CHARACTER_IN_USE';
    err.usage = usage;
    throw err;
  }
  db.prepare('DELETE FROM character_types WHERE id = ?').run(character.id);
  return character;
}

// 与类型管理相同：空表时写入默认角色，之后只补齐数据里已经出现的角色名，
// 已被删除且未使用的角色不会在重启后复活。
function seedCharacterTypes() {
  const stamp = now();
  const insert = db.prepare(
    'INSERT OR IGNORE INTO character_types (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)'
  );
  if (!db.prepare('SELECT COUNT(*) AS c FROM character_types').get().c) {
    DEFAULT_CHARACTERS.forEach(function (name, index) {
      insert.run(name, (index + 1) * 10, stamp, stamp);
    });
  }
  const referenced = [];
  db.prepare(
    "SELECT DISTINCT TRIM(character) AS name FROM items WHERE TRIM(character) <> ''"
  )
    .all()
    .forEach(function (row) { referenced.push(row.name); });
  db.prepare(
    "SELECT characters FROM items WHERE TRIM(characters) <> ''"
  )
    .all()
    .forEach(function (row) {
      splitCharacterNames(row.characters).forEach(function (name) { referenced.push(name); });
    });
  db.prepare(
    "SELECT DISTINCT TRIM(character) AS name FROM pending_candidates WHERE TRIM(character) <> ''"
  )
    .all()
    .forEach(function (row) { referenced.push(row.name); });
  db.prepare(
    "SELECT characters FROM pending_candidates WHERE TRIM(characters) <> ''"
  )
    .all()
    .forEach(function (row) {
      splitCharacterNames(row.characters).forEach(function (name) { referenced.push(name); });
    });
  let order = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM character_types').get().m;
  referenced.forEach(function (name) {
    if (!characterTypeExists(name)) {
      order += 10;
      insert.run(name, order, stamp, stamp);
    }
  });
}

// 只在空表时写入默认类型；随后每次启动补齐数据中已存在的类型名。
// 已被用户删除的未使用默认类型因此不会在重启后复活。
function seedCategories() {
  const stamp = now();
  const insert = db.prepare(
    'INSERT OR IGNORE INTO categories (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)'
  );
  if (!db.prepare('SELECT COUNT(*) AS c FROM categories').get().c) {
    DEFAULT_CATEGORIES.forEach(function (name, index) {
      insert.run(name, (index + 1) * 10, stamp, stamp);
    });
  }
  const referenced = db
    .prepare(
      `SELECT DISTINCT TRIM(category) AS name FROM items WHERE TRIM(category) <> ''
       UNION
       SELECT DISTINCT TRIM(category) AS name FROM series WHERE TRIM(category) <> ''`
    )
    .all();
  let order = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories').get().m;
  referenced.forEach(function (row) {
    if (!categoryExists(row.name)) {
      order += 10;
      insert.run(row.name, order, stamp, stamp);
    }
  });
}

function listHistoryTopics() {
  return db
    .prepare(
      'SELECT * FROM history_topics ORDER BY year DESC, month DESC, id DESC'
    )
    .all()
    .map(toHistoryTopic);
}

function getHistoryTopic(id) {
  const row = db.prepare('SELECT * FROM history_topics WHERE id = ?').get(id);
  return row ? toHistoryTopic(row) : null;
}

function saveHistoryTopic(input) {
  const id = Number(input.id);
  if (!id) throw new Error('专题 id 不能为空');
  const stamp = now();
  db.prepare(
    `INSERT INTO history_topics (
       id, year, month, title_ja, title_zh, image, source_url,
       description, published_at, sort_order, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       year = excluded.year,
       month = excluded.month,
       title_ja = excluded.title_ja,
       title_zh = excluded.title_zh,
       image = excluded.image,
       source_url = excluded.source_url,
       description = excluded.description,
       published_at = excluded.published_at,
       sort_order = excluded.sort_order,
       updated_at = excluded.updated_at`
  ).run(
    id,
    Number(input.year) || 0,
    Number(input.month) || 0,
    input.titleJa || '',
    input.titleZh || '',
    input.image || '',
    input.sourceUrl || '',
    input.description || '',
    Number(input.publishedAt) || null,
    Number(input.sortOrder) || 0,
    stamp,
    stamp
  );
  return getHistoryTopic(id);
}

function listTopicIdsForItem(itemId) {
  return db
    .prepare('SELECT topic_id FROM item_topics WHERE item_id = ? ORDER BY topic_id')
    .all(itemId)
    .map(function (row) {
      return row.topic_id;
    });
}

// 默认按「同年同月」建立专题关联；已有手工关联不会重复写入。
function bindTopicsByMonth() {
  db.prepare(
    `INSERT OR IGNORE INTO item_topics (item_id, topic_id)
     SELECT i.id, t.id
     FROM items i
     JOIN history_topics t
       ON t.year = i.year AND t.month = i.release_month`
  ).run();
}

function loadBindings() {
  const map = {};
  db.prepare('SELECT item_id, series_id FROM item_series').all().forEach(function (row) {
    if (!map[row.item_id]) map[row.item_id] = [];
    map[row.item_id].push(row.series_id);
  });
  return map;
}

function listSeries() {
  return db
    .prepare(
      `SELECT s.*, (SELECT COUNT(*) FROM item_series js WHERE js.series_id = s.id) AS item_count
       FROM series s
       ORDER BY s.year DESC, s.sort_order ASC, s.name COLLATE NOCASE ASC`
    )
    .all()
    .map(toSeries);
}

function listSeriesForPlan(planId) {
  return db
    .prepare(
      `SELECT s.*, (SELECT COUNT(*) FROM item_series js WHERE js.series_id = s.id) AS item_count
       FROM series s
       WHERE s.plan_id = ?
       ORDER BY s.year DESC, s.sort_order ASC, s.name COLLATE NOCASE ASC`
    )
    .all(String(planId || ''))
    .map(toSeries);
}

function getSeries(id) {
  const row = db.prepare('SELECT * FROM series WHERE id = ?').get(id);
  return row ? toSeries(row) : null;
}

const DETAIL_PARENT_CATEGORIES = ['大场景', '套装'];

function isDetailParentCategory(category) {
  return DETAIL_PARENT_CATEGORIES.indexOf(String(category || '').trim()) >= 0;
}

function toDetailItem(row) {
  return {
    id: row.id,
    parentItemId: row.parent_item_id,
    name: row.name,
    nameJa: row.name_ja,
    image: row.image,
    imageStatus: row.image_status,
    imageType: row.image ? 'single_item' : 'placeholder',
    imageNote: row.image_note,
    sourceUrl: row.source_url,
    isPlaceholder: !!row.is_placeholder,
    sortOrder: row.sort_order
  };
}

function listDetailItems(parentId) {
  return db
    .prepare(
      `SELECT * FROM item_detail_items
       WHERE parent_item_id = ?
       ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC,
                sort_order ASC,
                created_at ASC,
                id ASC`
    )
    .all(parentId)
    .map(toDetailItem);
}

function loadDetailGroups() {
  const groups = {};
  db.prepare(
    `SELECT * FROM item_detail_items
     ORDER BY parent_item_id ASC,
              CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC,
              sort_order ASC,
              created_at ASC,
              id ASC`
  )
    .all()
    .forEach(function (row) {
      if (!groups[row.parent_item_id]) groups[row.parent_item_id] = [];
      groups[row.parent_item_id].push(toDetailItem(row));
    });
  return groups;
}

function listItems(seriesId) {
  // 单品排序为空表示未设置：显式设置排序的单品按数值靠前，未设置的按名称排在后面。
  const rows = seriesId
    ? db
        .prepare(
          `SELECT i.* FROM items i
           JOIN item_series js ON js.item_id = i.id
           WHERE js.series_id = ?
           ORDER BY i.year DESC,
                    CASE WHEN i.sort_order IS NULL THEN 1 ELSE 0 END ASC,
                    i.sort_order ASC,
                    i.name COLLATE NOCASE ASC`
        )
        .all(seriesId)
    : db
        .prepare(
          `SELECT * FROM items
           ORDER BY year DESC,
                    CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END ASC,
                    sort_order ASC,
                    name COLLATE NOCASE ASC`
        )
        .all();
  const bindings = loadBindings();
  const detailGroups = loadDetailGroups();
  return rows.map(function (row) {
    const item = toItem(row, bindings[row.id]);
    if (detailGroups[item.id]) item.detailItems = detailGroups[item.id];
    return item;
  });
}

function getItem(id) {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
  if (!row) return null;
  const bindings = db
    .prepare('SELECT series_id FROM item_series WHERE item_id = ?')
    .all(id)
    .map(function (entry) {
      return entry.series_id;
    });
  const item = toItem(row, bindings);
  const details = listDetailItems(item.id);
  if (details.length) item.detailItems = details;
  return item;
}

const SERIES_PRODUCT_TYPES = ['goods', 'lottery', 'event', 'collab', 'limited', 'prize', 'license', 'store'];

function saveSeries(input) {
  const id = input.id || 'series-' + Date.now();
  const existing = getSeries(id);
  const stamp = now();
  const planId = input.planId !== undefined ? input.planId : existing ? existing.planId : '';
  const origin = input.origin !== undefined ? input.origin : existing ? existing.origin : 'manual';
  let topicId = input.topicId !== undefined ? input.topicId : existing ? existing.topicId : null;
  topicId = topicId === '' || topicId === null || topicId === undefined ? null : Number(topicId);
  if (topicId !== null && !getHistoryTopic(topicId)) {
    throw new Error('所属专题不存在');
  }
  const productType = String(
    input.productType !== undefined
      ? input.productType
      : existing
        ? existing.productType
        : 'goods'
  ).trim() || 'goods';
  if (SERIES_PRODUCT_TYPES.indexOf(productType) < 0) {
    throw new Error('商品大类不合法');
  }
  const releaseMonthValue =
    input.releaseMonth !== undefined
      ? input.releaseMonth
      : existing
        ? existing.releaseMonth
        : null;
  const releaseMonth =
    releaseMonthValue === '' || releaseMonthValue === null || releaseMonthValue === undefined
      ? null
      : Number(releaseMonthValue) || null;
  if (releaseMonth !== null && (releaseMonth < 1 || releaseMonth > 12)) {
    throw new Error('发售月份需在 1-12 之间');
  }
  let extraProductTypes = input.extraProductTypes !== undefined
    ? input.extraProductTypes
    : existing
      ? existing.extraProductTypes
      : [];
  if (!Array.isArray(extraProductTypes)) extraProductTypes = [];
  const extraTypes = [];
  extraProductTypes.forEach(function (type) {
    const key = String(type || '').trim();
    if (!key || key === productType || extraTypes.indexOf(key) >= 0) return;
    if (SERIES_PRODUCT_TYPES.indexOf(key) < 0) {
      throw new Error('附加专区不合法');
    }
    extraTypes.push(key);
  });
  let themeByType = input.themeByType !== undefined
    ? input.themeByType
    : existing
      ? existing.themeByType
      : {};
  const themeMap = {};
  if (themeByType && typeof themeByType === 'object' && !Array.isArray(themeByType)) {
    Object.keys(themeByType).forEach(function (type) {
      const label = String(themeByType[type] || '').trim();
      if (!label) return;
      if (SERIES_PRODUCT_TYPES.indexOf(type) < 0) {
        throw new Error('主题专区不合法');
      }
      themeMap[type] = label;
    });
  }
  const lotteryLine = String(
    input.lotteryLine !== undefined
      ? input.lotteryLine
      : existing
        ? existing.lotteryLine
        : ''
  ).trim();
  const lotteryPart = String(
    input.lotteryPart !== undefined
      ? input.lotteryPart
      : existing
        ? existing.lotteryPart
        : ''
  ).trim();
  const customTheme = String(
    input.customTheme !== undefined
      ? input.customTheme
      : existing
        ? existing.customTheme
        : ''
  ).trim();
  const seriesPart = String(
    input.seriesPart !== undefined
      ? input.seriesPart
      : existing
        ? existing.seriesPart
        : ''
  ).trim();
  let posters = input.posters !== undefined
    ? input.posters
    : existing
      ? existing.posters
      : [];
  if (!Array.isArray(posters)) posters = [];
  posters = posters
    .map(function (url) { return String(url || '').trim(); })
    .filter(Boolean);
  db.prepare(
    `INSERT INTO series (
       id, name, name_ja, year, release_month, category, product_type, extra_product_types,
       theme_by_type,
       lottery_line, lottery_part,
       custom_theme, series_part, posters,
       banner, source_url, note, sort_order, plan_id, origin, history_topic_id,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       name_ja = excluded.name_ja,
       year = excluded.year,
       release_month = excluded.release_month,
       category = excluded.category,
       product_type = excluded.product_type,
       extra_product_types = excluded.extra_product_types,
       theme_by_type = excluded.theme_by_type,
       lottery_line = excluded.lottery_line,
       lottery_part = excluded.lottery_part,
       custom_theme = excluded.custom_theme,
       series_part = excluded.series_part,
       posters = excluded.posters,
       banner = excluded.banner,
       source_url = excluded.source_url,
       note = excluded.note,
       sort_order = excluded.sort_order,
       plan_id = excluded.plan_id,
       origin = excluded.origin,
       history_topic_id = excluded.history_topic_id,
       updated_at = excluded.updated_at`
  ).run(
    id,
    String(input.name || '').trim(),
    input.nameJa || '',
    Number(input.year) || null,
    releaseMonth,
    input.category || '',
    productType,
    JSON.stringify(extraTypes),
    JSON.stringify(themeMap),
    lotteryLine,
    lotteryPart,
    customTheme,
    seriesPart,
    JSON.stringify(posters),
    input.banner || '',
    input.sourceUrl || '',
    input.note || '',
    Number(input.sortOrder) || 0,
    planId || '',
    origin || 'manual',
    topicId,
    existing ? stamp : stamp,
    stamp
  );
  // 单品发售年份和月份跟随所属系列（主系列）。
  db.prepare(
    'UPDATE items SET year = ?, release_month = ?, updated_at = ? WHERE series_id = ?'
  ).run(Number(input.year) || null, releaseMonth, stamp, id);
  return getSeries(id);
}

const ITEM_STATUSES = ['pending', 'approved', 'rejected'];

// 单品排序允许为空（不设置）：空字符串 / null / 非法值统一存 NULL。
function parseItemSortOrder(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function saveItem(input) {
  const id = input.id || 'item-' + Date.now();
  const existing = getItem(id);
  const stamp = now();
  const seriesIds = splitList(
    input.seriesIds && input.seriesIds.length ? input.seriesIds : [input.seriesId]
  );
  if (!seriesIds.length) throw new Error('单品必须绑定至少一个系列');
  seriesIds.forEach(function (seriesId) {
    if (!getSeries(seriesId)) throw new Error('系列不存在：' + seriesId);
  });
  const primarySeriesId =
    seriesIds.indexOf(input.seriesId) >= 0 ? input.seriesId : seriesIds[0];
  const series = getSeries(primarySeriesId);
  const templateId =
    input.templateId !== undefined ? input.templateId : existing ? existing.templateId : '';
  const styleId = input.styleId !== undefined ? input.styleId : existing ? existing.styleId : '';
  const origin = input.origin !== undefined ? input.origin : existing ? existing.origin : 'manual';
  const status = input.status
    ? String(input.status)
    : existing
      ? existing.status || 'approved'
      : 'approved';
  if (ITEM_STATUSES.indexOf(status) < 0) throw new Error('单品状态不合法');
  const batchId =
    input.batchId !== undefined ? input.batchId : existing ? existing.batchId || '' : '';
  const purchaseNote =
    input.purchaseNote !== undefined
      ? input.purchaseNote
      : existing
        ? existing.purchaseNote || ''
        : '';
  const authenticityNote =
    input.authenticityNote !== undefined
      ? input.authenticityNote
      : existing
        ? existing.authenticityNote || ''
        : '';
  const sourceNote =
    input.sourceNote !== undefined ? input.sourceNote : existing ? existing.sourceNote || '' : '';
  const character = input.character || '熊哥';
  const prizeGrade = String(
    input.prizeGrade !== undefined
      ? input.prizeGrade
      : existing
        ? existing.prizeGrade
        : ''
  ).trim();
  const releaseDay =
    input.releaseDay !== undefined && input.releaseDay !== ''
      ? Number(input.releaseDay) || null
      : existing
        ? existing.releaseDay || null
        : null;
  const sortOrder =
    input.sortOrder !== undefined
      ? parseItemSortOrder(input.sortOrder)
      : existing
        ? existing.sortOrder
        : null;
  db.prepare(
    `INSERT INTO items (
       id, series_id, name, name_ja, item_no, character, characters, category,
       year, release_month, release_day, price_jpy, image, image_status,
       image_type, image_note, source_url, group_image, tags, is_placeholder,
       sort_order, prize_grade, template_id, style_id, origin, status, batch_id,
       purchase_note, authenticity_note, source_note, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       series_id = excluded.series_id,
       name = excluded.name,
       name_ja = excluded.name_ja,
       item_no = excluded.item_no,
       character = excluded.character,
       characters = excluded.characters,
       category = excluded.category,
       year = excluded.year,
       release_month = excluded.release_month,
       release_day = excluded.release_day,
       price_jpy = excluded.price_jpy,
       image = excluded.image,
       image_status = excluded.image_status,
       image_type = excluded.image_type,
       image_note = excluded.image_note,
       source_url = excluded.source_url,
       group_image = excluded.group_image,
       tags = excluded.tags,
       is_placeholder = excluded.is_placeholder,
       sort_order = excluded.sort_order,
       prize_grade = excluded.prize_grade,
       template_id = excluded.template_id,
       style_id = excluded.style_id,
       origin = excluded.origin,
       status = excluded.status,
       batch_id = excluded.batch_id,
       purchase_note = excluded.purchase_note,
       authenticity_note = excluded.authenticity_note,
       source_note = excluded.source_note,
       updated_at = excluded.updated_at`
  ).run(
    id,
    primarySeriesId,
    String(input.name || '').trim(),
    input.nameJa || '',
    input.itemNo || '',
    character,
    character,
    input.category || series.category || '',
    Number(series.year) || null,
    Number(series.releaseMonth) || null,
    releaseDay,
    Number(input.priceJpy) || null,
    input.image || '',
    input.imageStatus || (input.image ? 'official_item' : 'placeholder'),
    input.imageType || (input.image ? 'single_item' : 'placeholder'),
    input.imageNote || '',
    input.sourceUrl || '',
    input.groupImage || '',
    splitList(input.tags).join(','),
    input.isPlaceholder ? 1 : 0,
    sortOrder,
    prizeGrade,
    templateId || '',
    styleId || '',
    origin || 'manual',
    status,
    batchId || '',
    purchaseNote || '',
    authenticityNote || '',
    sourceNote || '',
    existing ? stamp : stamp,
    stamp
  );

  db.prepare('DELETE FROM item_series WHERE item_id = ?').run(id);
  const insertBinding = db.prepare(
    'INSERT OR IGNORE INTO item_series (item_id, series_id) VALUES (?, ?)'
  );
  seriesIds.forEach(function (seriesId) {
    insertBinding.run(id, seriesId);
  });

  return getItem(id);
}

function syncDetailItems(parentItemId, entries) {
  const parent = db
    .prepare('SELECT id, category FROM items WHERE id = ?')
    .get(parentItemId);
  if (!parent) throw new Error('所属单品不存在');
  const list = Array.isArray(entries) ? entries : [];
  if (!isDetailParentCategory(parent.category)) {
    if (list.length) throw new Error('只有大场景或套装单品可以添加详情商品');
    db.prepare('DELETE FROM item_detail_items WHERE parent_item_id = ?').run(parentItemId);
    return [];
  }
  const existingRows = db
    .prepare('SELECT * FROM item_detail_items WHERE parent_item_id = ?')
    .all(parentItemId);
  const existingById = {};
  existingRows.forEach(function (row) {
    existingById[row.id] = row;
  });
  const usedIds = {};
  const keepIds = {};
  const stamp = now();
  const insert = db.prepare(
    `INSERT INTO item_detail_items (
       id, parent_item_id, name, name_ja, image, image_status, image_note,
       source_url, is_placeholder, sort_order, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const update = db.prepare(
    `UPDATE item_detail_items
     SET name = ?, name_ja = ?, image = ?, image_status = ?, image_note = ?,
         source_url = ?, is_placeholder = ?, sort_order = ?, updated_at = ?
     WHERE id = ? AND parent_item_id = ?`
  );

  list.forEach(function (entry, index) {
    const input = entry && typeof entry === 'object' ? entry : {};
    const name = String(input.name || '').trim().slice(0, 160);
    if (!name) throw new Error('详情商品名称不能为空');
    const nameJa = String(input.nameJa || '').trim().slice(0, 160);
    const image = String(input.image || '').trim().slice(0, 500);
    const imageNote = String(input.imageNote || '').trim().slice(0, 300);
    const sourceUrl = String(input.sourceUrl || '').trim().slice(0, 500);
    const isPlaceholder = input.isPlaceholder || !image ? 1 : 0;
    let id = String(input.id || '').trim();
    const existingRow = id && existingById[id] && !usedIds[id] ? existingById[id] : null;
    if (existingRow) {
      const imageStatus =
        existingRow.image === image
          ? existingRow.image_status || (image ? 'official_item' : 'placeholder')
          : image
            ? 'official_item'
            : 'placeholder';
      update.run(
        name,
        nameJa,
        image,
        imageStatus,
        imageNote,
        sourceUrl,
        isPlaceholder,
        index,
        stamp,
        id,
        parentItemId
      );
    } else {
      do {
        id = 'detail-' + Date.now() + '-' + randomHex(3);
      } while (existingById[id] || usedIds[id]);
      insert.run(
        id,
        parentItemId,
        name,
        nameJa,
        image,
        image ? 'official_item' : 'placeholder',
        imageNote,
        sourceUrl,
        isPlaceholder,
        index,
        stamp,
        stamp
      );
    }
    usedIds[id] = true;
    keepIds[id] = true;
  });

  const remove = db.prepare(
    'DELETE FROM item_detail_items WHERE id = ? AND parent_item_id = ?'
  );
  existingRows.forEach(function (row) {
    if (!keepIds[row.id]) remove.run(row.id, parentItemId);
  });
  return listDetailItems(parentItemId);
}

// 父单品与详情子商品一起提交，任一步失败整体回滚。
function saveItemWithDetails(body) {
  const detailEntries =
    body && Array.isArray(body.detailItems) ? body.detailItems : [];
  db.exec('BEGIN IMMEDIATE');
  try {
    const item = saveItem(body);
    syncDetailItems(
      item.id,
      isDetailParentCategory(item.category) ? detailEntries : []
    );
    db.exec('COMMIT');
    return getItem(item.id);
  } catch (err) {
    rollbackQuietly();
    throw err;
  }
}

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString('hex');
}

function rollbackQuietly() {
  try {
    db.exec('ROLLBACK');
  } catch (err) {
    // 事务可能已被 SQLite 自动回滚。
  }
}

function listPendingCandidates() {
  return db
    .prepare('SELECT * FROM pending_candidates ORDER BY confidence ASC, created_at DESC')
    .all()
    .map(toPending);
}

function getPendingCandidate(id) {
  const row = db.prepare('SELECT * FROM pending_candidates WHERE id = ?').get(id);
  return row ? toPending(row) : null;
}

function pendingCount() {
  return db.prepare('SELECT COUNT(*) AS c FROM pending_candidates').get().c;
}

function countPendingBySlug(slug) {
  return db
    .prepare('SELECT COUNT(*) AS c FROM pending_candidates WHERE series_slug = ?')
    .get(String(slug || '')).c;
}

function countPendingBySource(sourceType) {
  return db
    .prepare('SELECT COUNT(*) AS c FROM pending_candidates WHERE source_type = ?')
    .get(String(sourceType || '')).c;
}

function toTopic(row) {
  return {
    slug: row.slug,
    topicId: row.topic_id,
    title: row.title,
    url: row.url,
    publishedAt: row.published_at,
    category: row.category,
    status: row.status,
    candidateCount: row.candidate_count,
    note: row.note,
    releasedAt: row.released_at,
    clearedAt: row.cleared_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function upsertTopicQueue(rows) {
  const stamp = now();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO sanx_topic_queue (
       slug, topic_id, title, url, published_at, category, status, candidate_count,
       note, released_at, cleared_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, '', '', '', ?, ?)`
  );
  const update = db.prepare(
    `UPDATE sanx_topic_queue
     SET topic_id = ?, title = ?, url = ?, published_at = ?, category = ?, updated_at = ?
     WHERE slug = ?`
  );
  let added = 0;
  let updated = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    (rows || []).forEach(function (row) {
      const result = insert.run(
        row.slug,
        Number(row.topicId) || null,
        row.title || '',
        row.url || '',
        Number(row.publishedAt) || null,
        row.category || '',
        stamp,
        stamp
      );
      if (Number(result.changes) > 0) {
        added += 1;
      } else {
        update.run(
          Number(row.topicId) || null,
          row.title || '',
          row.url || '',
          Number(row.publishedAt) || null,
          row.category || '',
          stamp,
          row.slug
        );
        updated += 1;
      }
    });
    db.exec('COMMIT');
  } catch (err) {
    rollbackQuietly();
    throw err;
  }
  return { added: added, updated: updated };
}

function topicQueueCounts() {
  const counts = { total: 0, queued: 0, active: 0, cleared: 0, skipped: 0 };
  db.prepare('SELECT status, COUNT(*) AS c FROM sanx_topic_queue GROUP BY status')
    .all()
    .forEach(function (row) {
      counts.total += row.c;
      if (counts[row.status] !== undefined) counts[row.status] = row.c;
    });
  return counts;
}

function getTopicQueue(slug) {
  const row = db.prepare('SELECT * FROM sanx_topic_queue WHERE slug = ?').get(String(slug || ''));
  return row ? toTopic(row) : null;
}

function getActiveTopic() {
  const row = db
    .prepare("SELECT * FROM sanx_topic_queue WHERE status = 'active' ORDER BY released_at DESC LIMIT 1")
    .get();
  return row ? toTopic(row) : null;
}

function getNextQueuedTopic() {
  const row = db
    .prepare(
      "SELECT * FROM sanx_topic_queue WHERE status = 'queued' ORDER BY published_at DESC, topic_id DESC LIMIT 1"
    )
    .get();
  return row ? toTopic(row) : null;
}

function setTopicStatus(slug, status, extra) {
  const input = extra || {};
  db.prepare(
    `UPDATE sanx_topic_queue
     SET status = ?, candidate_count = ?, note = ?,
         released_at = CASE WHEN ? <> '' THEN ? ELSE released_at END,
         cleared_at = CASE WHEN ? <> '' THEN ? ELSE cleared_at END,
         updated_at = ?
     WHERE slug = ?`
  ).run(
    status,
    Number(input.candidateCount) || 0,
    input.note || '',
    input.releasedAt || '',
    input.releasedAt || '',
    input.clearedAt || '',
    input.clearedAt || '',
    now(),
    String(slug || '')
  );
  return getTopicQueue(slug);
}

function findLedger(sourceKey) {
  return db.prepare('SELECT * FROM sanx_ledger WHERE source_key = ?').get(sourceKey) || null;
}

function markSeriesSeen(input) {
  const stamp = now();
  db.prepare(
    `INSERT INTO sanx_ledger (
       source_key, kind, series_slug, title_ja, source_url, status, payload_hash,
       item_id, note, first_seen_at, last_seen_at, decided_at
     ) VALUES (?, 'series', ?, ?, ?, 'seen', ?, '', ?, ?, ?, '')
     ON CONFLICT(source_key) DO UPDATE SET
       series_slug = excluded.series_slug,
       title_ja = excluded.title_ja,
       source_url = excluded.source_url,
       status = 'seen',
       payload_hash = excluded.payload_hash,
       note = excluded.note,
       last_seen_at = excluded.last_seen_at`
  ).run(
    input.sourceKey,
    input.seriesSlug || '',
    input.titleJa || '',
    input.sourceUrl || '',
    input.payloadHash || '',
    input.note || '',
    stamp,
    stamp
  );
  return findLedger(input.sourceKey);
}

function createPendingCandidate(input) {
  const id = input.id || 'pending-' + Date.now() + '-' + randomHex(4);
  const stamp = now();
  const recognition =
    typeof input.recognition === 'string'
      ? input.recognition
      : input.recognition
        ? JSON.stringify(input.recognition)
        : '';
  const character = String(input.character || '').trim();
  const characters = character;

  db.exec('BEGIN IMMEDIATE');
  try {
    const ledger = db
      .prepare('SELECT source_key FROM sanx_ledger WHERE source_key = ?')
      .get(input.sourceKey);
    if (ledger) {
      rollbackQuietly();
      return null;
    }

    db.prepare(
      `INSERT INTO sanx_ledger (
         source_key, kind, series_slug, title_ja, source_url, status, payload_hash,
         item_id, note, first_seen_at, last_seen_at, decided_at
       ) VALUES (?, 'candidate', ?, ?, ?, 'pending', ?, '', ?, ?, ?, '')`
    ).run(
      input.sourceKey,
      input.seriesSlug || '',
      input.nameJa || '',
      input.sourceUrl || '',
      input.payloadHash || '',
      input.note || '',
      stamp,
      stamp
    );

    db.prepare(
      `INSERT INTO pending_candidates (
         id, source_key, source_type, source_url, series_slug, name, name_ja,
         character, characters, category, series_id, item_no, price_jpy, year,
         release_month, release_day, original_url, original_local, original_sha1,
         original_kind, cutout_local, cutout_warning, upload_local, cover_local,
         cover_source, recognition, confidence, note, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.sourceKey,
      input.sourceType || 'sanx',
      input.sourceUrl || '',
      input.seriesSlug || '',
      input.name || '',
      input.nameJa || '',
      character,
      characters,
      input.category || '',
      input.seriesId || '',
      input.itemNo || '',
      Number(input.priceJpy) || null,
      Number(input.year) || null,
      Number(input.releaseMonth) || null,
      Number(input.releaseDay) || null,
      input.originalUrl || '',
      input.originalLocal || '',
      input.originalSha1 || '',
      input.originalKind || 'group_poster',
      input.cutoutLocal || '',
      input.cutoutWarning || '',
      input.uploadLocal || '',
      input.coverLocal || '',
      input.coverSource || 'placeholder',
      recognition,
      Number(input.confidence) || 0,
      input.note || '',
      stamp,
      stamp
    );

    db.exec('COMMIT');
  } catch (err) {
    rollbackQuietly();
    throw err;
  }
  return getPendingCandidate(id);
}

function updatePendingCandidate(id, fields) {
  const pending = getPendingCandidate(id);
  if (!pending) return null;
  if (
    fields &&
    Object.prototype.hasOwnProperty.call(fields, 'character') &&
    !Object.prototype.hasOwnProperty.call(fields, 'characters')
  ) {
    fields = Object.assign({}, fields, { characters: fields.character });
  }
  const map = {
    name: 'name',
    nameJa: 'name_ja',
    itemNo: 'item_no',
    character: 'character',
    characters: 'characters',
    category: 'category',
    seriesId: 'series_id',
    year: 'year',
    releaseMonth: 'release_month',
    releaseDay: 'release_day',
    priceJpy: 'price_jpy',
    note: 'note'
  };
  const sets = [];
  const values = [];
  Object.keys(map).forEach(function (key) {
    if (!Object.prototype.hasOwnProperty.call(fields || {}, key)) return;
    let value = fields[key];
    if (key === 'characters') value = splitList(value).join(',');
    if (['year', 'releaseMonth', 'releaseDay', 'priceJpy'].indexOf(key) >= 0) {
      value = value === '' || value === null || value === undefined ? null : Number(value) || null;
    }
    sets.push(map[key] + ' = ?');
    values.push(value === undefined ? '' : value);
  });
  if (!sets.length) return pending;
  sets.push('updated_at = ?');
  values.push(now());
  values.push(id);
  db.prepare('UPDATE pending_candidates SET ' + sets.join(', ') + ' WHERE id = ?').run(...values);
  return getPendingCandidate(id);
}

function setPendingCover(id, input) {
  const pending = getPendingCandidate(id);
  if (!pending) return null;
  const map = {
    coverLocal: 'cover_local',
    coverSource: 'cover_source',
    cutoutLocal: 'cutout_local',
    uploadLocal: 'upload_local',
    cutoutWarning: 'cutout_warning'
  };
  const sets = [];
  const values = [];
  Object.keys(map).forEach(function (key) {
    if (!Object.prototype.hasOwnProperty.call(input || {}, key)) return;
    sets.push(map[key] + ' = ?');
    values.push(input[key] === undefined || input[key] === null ? '' : input[key]);
  });
  if (!sets.length) return pending;
  sets.push('updated_at = ?');
  values.push(now());
  values.push(id);
  db.prepare('UPDATE pending_candidates SET ' + sets.join(', ') + ' WHERE id = ?').run(...values);
  return getPendingCandidate(id);
}

function approvePendingCandidate(id, itemInput) {
  const pending = getPendingCandidate(id);
  if (!pending) {
    const err = new Error('待审核记录不存在');
    err.code = 'PENDING_NOT_FOUND';
    throw err;
  }
  const input = itemInput || {};
  const name = String(input.name || pending.name || '').trim();
  const seriesId = input.seriesId || pending.seriesId;
  const character = String(input.character || pending.character || '').trim();

  if (!name) {
    const err = new Error('单品名称不能为空');
    err.code = 'VALIDATION';
    throw err;
  }
  const series = seriesId ? getSeries(seriesId) : null;
  if (!series) {
    const err = new Error('请选择归属系列');
    err.code = 'VALIDATION';
    throw err;
  }
  if (!character) {
    const err = new Error('请选择主角色');
    err.code = 'VALIDATION';
    throw err;
  }

  const category = String(input.category || pending.category || series.category || '').trim();
  if (!category) {
    const err = new Error('请选择商品类型（类型需先在「类型管理」中创建）');
    err.code = 'CATEGORY_REQUIRED';
    throw err;
  }
  if (!categoryExists(category)) {
    const err = new Error('类型「' + category + '」不存在，请先在「类型管理」中创建');
    err.code = 'CATEGORY_NOT_FOUND';
    throw err;
  }

  const placeholder = input.placeholder === true || input.placeholder === 1;
  const coverSource = placeholder ? 'placeholder' : input.coverSource || pending.coverSource || '';
  if (pending.originalKind === 'group_poster' && coverSource === 'auto_cutout') {
    const err = new Error('合集图自动抠图只能预览，不能直接作为单品封面；请上传替换图、重新抠图或使用占位卡');
    err.code = 'GROUP_POSTER_COVER';
    throw err;
  }
  if (!placeholder && !input.image) {
    const err = new Error('审核通过前需要确认封面图，或改为占位卡');
    err.code = 'COVER_REQUIRED';
    throw err;
  }

  const itemId = 'item-' + Date.now() + '-' + randomHex(4);
  const year =
    input.year !== undefined && input.year !== ''
      ? Number(input.year) || null
      : pending.year || series.year || null;
  const releaseMonth =
    input.releaseMonth !== undefined && input.releaseMonth !== ''
      ? Number(input.releaseMonth) || null
      : pending.releaseMonth || null;
  const releaseDay =
    input.releaseDay !== undefined && input.releaseDay !== ''
      ? Number(input.releaseDay) || null
      : pending.releaseDay || null;
  const priceJpy =
    input.priceJpy !== undefined && input.priceJpy !== ''
      ? Number(input.priceJpy) || null
      : pending.priceJpy || null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const item = saveItem({
      id: itemId,
      seriesId: seriesId,
      seriesIds: splitList(input.seriesIds).length ? splitList(input.seriesIds) : [seriesId],
      name: name,
      nameJa: input.nameJa !== undefined ? input.nameJa : pending.nameJa,
      itemNo: input.itemNo !== undefined ? input.itemNo : pending.itemNo,
      character: character,
      characters: character,
      category: category,
      year: year,
      releaseMonth: releaseMonth,
      releaseDay: releaseDay,
      priceJpy: priceJpy,
      image: placeholder ? '' : input.image,
      imageStatus: placeholder ? 'placeholder' : input.imageStatus || 'cutout_approved',
      imageType: placeholder ? 'placeholder' : input.imageType || 'single_item',
      imageNote: placeholder
        ? input.imageNote || '待补单品图'
        : input.imageNote || '审核确认封面',
      sourceUrl: input.sourceUrl !== undefined ? input.sourceUrl : pending.sourceUrl,
      groupImage: '',
      tags: input.tags || [],
      isPlaceholder: placeholder,
      sortOrder: input.sortOrder
    });

    db.prepare(
      `UPDATE sanx_ledger
       SET status = 'approved', item_id = ?, note = ?, decided_at = ?, last_seen_at = ?
       WHERE source_key = ?`
    ).run(itemId, input.note || '', now(), now(), pending.sourceKey);
    db.prepare('DELETE FROM pending_candidates WHERE id = ?').run(id);
    db.exec('COMMIT');
    return item;
  } catch (err) {
    rollbackQuietly();
    throw err;
  }
}

function rejectPendingCandidate(id) {
  const pending = getPendingCandidate(id);
  if (!pending) {
    const err = new Error('待审核记录不存在');
    err.code = 'PENDING_NOT_FOUND';
    throw err;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE sanx_ledger
       SET status = 'rejected', decided_at = ?, last_seen_at = ?
       WHERE source_key = ?`
    ).run(now(), now(), pending.sourceKey);
    db.prepare('DELETE FROM pending_candidates WHERE id = ?').run(id);
    db.exec('COMMIT');
  } catch (err) {
    rollbackQuietly();
    throw err;
  }
  return pending;
}

function deleteSeries(id) {
  const boundItems = db
    .prepare('SELECT item_id FROM item_series WHERE series_id = ?')
    .all(id);
  const findOther = db.prepare(
    'SELECT series_id FROM item_series WHERE item_id = ? AND series_id <> ? LIMIT 1'
  );
  const updatePrimary = db.prepare('UPDATE items SET series_id = ? WHERE id = ?');
  boundItems.forEach(function (row) {
    const other = findOther.get(row.item_id, id);
    if (other) updatePrimary.run(other.series_id, row.item_id);
  });
  db.prepare('DELETE FROM series WHERE id = ?').run(id);
}

function deleteItem(id) {
  db.prepare('DELETE FROM items WHERE id = ?').run(id);
}

function listOcrNameReviews() {
  return db
    .prepare('SELECT * FROM ocr_name_reviews ORDER BY updated_at DESC, id DESC')
    .all();
}

function saveOcrNameReview(input) {
  const body = input && typeof input === 'object' ? input : {};
  const nameJa = String(body.nameJa || body.name_ja || '').trim().slice(0, 160);
  if (!nameJa) {
    const err = new Error('标准日文名不能为空');
    err.code = 'REVIEW_NAME_REQUIRED';
    throw err;
  }
  const nameZh = String(body.nameZh || body.name_zh || '').trim().slice(0, 160);
  const character = String(body.character || '').trim().slice(0, 40);
  const category = String(body.category || '').trim().slice(0, 60);
  const aliases = (Array.isArray(body.aliases) ? body.aliases.join(',') : String(body.aliases || ''))
    .trim()
    .slice(0, 300);
  const source = String(body.source || 'cutout_tool').trim().slice(0, 40);
  const stamp = now();
  const existing = db
    .prepare('SELECT * FROM ocr_name_reviews WHERE name_ja = ? COLLATE NOCASE')
    .get(nameJa);
  if (existing) {
    db.prepare(
      `UPDATE ocr_name_reviews
       SET name_zh = ?, character = ?, category = ?, aliases = ?, source = ?, updated_at = ?
       WHERE id = ?`
    ).run(nameZh || existing.name_zh, character || existing.character, category || existing.category, aliases || existing.aliases, source, stamp, existing.id);
    return db.prepare('SELECT * FROM ocr_name_reviews WHERE id = ?').get(existing.id);
  }
  const info = db
    .prepare(
      `INSERT INTO ocr_name_reviews
       (name_ja, name_zh, character, category, aliases, status, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`
    )
    .run(nameJa, nameZh, character, category, aliases, source, stamp, stamp);
  return db.prepare('SELECT * FROM ocr_name_reviews WHERE id = ?').get(info.lastInsertRowid);
}

// 历史已审核数据：供抠图工具在无法决策时回填中文名/价格/分类/角色（只读现有 SQLite，不新增 JSON）。
function listRecognitionHistory(limit) {
  const n = Math.min(5000, Math.max(1, Math.round(Number(limit) || 2000)));
  let itemRows = [];
  try {
    itemRows = db
      .prepare(
        `SELECT name, name_ja, character, category, price_jpy, status
         FROM items
         WHERE COALESCE(status, 'approved') IN ('', 'approved')
         ORDER BY updated_at DESC, id DESC
         LIMIT ?`
      )
      .all(n);
  } catch (e) {
    itemRows = db
      .prepare(
        `SELECT name, name_ja, character, category, price_jpy, '' AS status
         FROM items
         ORDER BY updated_at DESC, id DESC
         LIMIT ?`
      )
      .all(n);
  }
  let reviewRows = [];
  try {
    reviewRows = db
      .prepare(
        `SELECT name_ja, name_zh, character, category, aliases, status
         FROM ocr_name_reviews
         WHERE COALESCE(status, '') NOT IN ('rejected', 'draft', 'disabled')
         ORDER BY CASE WHEN status = 'approved' THEN 0 ELSE 1 END, updated_at DESC, id DESC
         LIMIT ?`
      )
      .all(n);
  } catch (e) {
    reviewRows = [];
  }
  const entries = [];
  reviewRows.forEach(function (row) {
    const nameJa = String(row.name_ja || '').trim();
    const nameZh = String(row.name_zh || '').trim();
    if (!nameJa && !nameZh) return;
    entries.push({
      name_ja: nameJa,
      name_zh: nameZh,
      character: String(row.character || '').trim(),
      category: String(row.category || '').trim(),
      price_jpy: 0,
      aliases: String(row.aliases || '').trim(),
      source: 'review',
      status: row.status === 'approved' ? 'approved' : 'pending'
    });
  });
  const defaults = {
    character: '',
    category: '',
    priceJpy: 0,
    approvedCount: 0
  };
  const charCounts = new Map();
  const catCounts = new Map();
  const priceCounts = new Map();
  function bump(map, key) {
    if (!key) return;
    map.set(key, (map.get(key) || 0) + 1);
  }
  function topKey(map) {
    let best = '';
    let bestCount = 0;
    map.forEach(function (count, key) {
      if (count > bestCount) {
        best = key;
        bestCount = count;
      }
    });
    return best;
  }
  itemRows.forEach(function (row) {
    const nameJa = String(row.name_ja || '').trim();
    const nameZh = String(row.name || '').trim();
    const character = String(row.character || '').trim();
    const category = String(row.category || '').trim();
    const price = Math.max(0, Math.round(Number(row.price_jpy) || 0));
    defaults.approvedCount += 1;
    bump(charCounts, character);
    bump(catCounts, category);
    if (price > 0) bump(priceCounts, price);
    if (!nameJa && !nameZh) return;
    entries.push({
      name_ja: nameJa,
      name_zh: nameZh,
      character: character,
      category: category,
      price_jpy: price,
      aliases: '',
      source: 'item',
      status: 'approved'
    });
  });
  reviewRows.forEach(function (row) {
    if (row.status !== 'approved') return;
    defaults.approvedCount += 1;
    bump(charCounts, String(row.character || '').trim());
    bump(catCounts, String(row.category || '').trim());
  });
  defaults.character = topKey(charCounts);
  defaults.category = topKey(catCounts);
  defaults.priceJpy = Number(topKey(priceCounts)) || 0;
  return { entries: entries, defaults: defaults };
}

function listCutoutFilterLogs(limit) {
  const n = Math.min(500, Math.max(1, Math.round(Number(limit) || 100)));
  return db
    .prepare('SELECT * FROM cutout_filter_logs ORDER BY id DESC LIMIT ?')
    .all(n);
}

function saveCutoutFilterLogs(input) {
  const body = input && typeof input === 'object' ? input : {};
  const boxes = Array.isArray(body.boxes) ? body.boxes.slice(0, 200) : [];
  if (!boxes.length) return 0;
  const batchId = String(body.batchId || body.batch_id || '').trim().slice(0, 64);
  const filename = String(body.filename || '').trim().slice(0, 160);
  const width = Math.max(0, Math.round(Number(body.width) || 0));
  const height = Math.max(0, Math.round(Number(body.height) || 0));
  const stamp = now();
  const insert = db.prepare(
    `INSERT INTO cutout_filter_logs
     (batch_id, filename, image_width, image_height, box_index, x, y, w, h, area, aspect, reason, ocr_text, ocr_confidence, color_variance, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let count = 0;
  boxes.forEach(function (box) {
    if (!box || typeof box !== 'object') return;
    const variance =
      box.colorVariance === null || box.colorVariance === undefined || box.colorVariance === ''
        ? null
        : Number(box.colorVariance);
    insert.run(
      batchId,
      filename,
      width,
      height,
      Math.round(Number(box.index) || 0),
      Math.round(Number(box.x) || 0),
      Math.round(Number(box.y) || 0),
      Math.round(Number(box.w) || 0),
      Math.round(Number(box.h) || 0),
      Math.round(Number(box.area) || 0),
      Number.isFinite(Number(box.aspect)) ? Number(box.aspect) : 0,
      String(box.reason || '').slice(0, 80),
      String(box.ocrText || '').slice(0, 120),
      Math.round(Number(box.ocrConfidence) || 0),
      variance !== null && Number.isFinite(variance) ? variance : null,
      stamp
    );
    count += 1;
  });
  return count;
}

const RECOGNITION_SAMPLE_LIMIT = 200;

function cleanSampleImageBase64(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const marker = ';base64,';
  const index = raw.indexOf(marker);
  const body = index >= 0 ? raw.slice(index + marker.length) : raw;
  return body.replace(/\s+/g, '');
}

function recognitionSampleRow(row) {
  if (!row) return null;
  let colorSignature = null;
  if (row.color_signature) {
    try {
      colorSignature = JSON.parse(row.color_signature);
    } catch (err) {
      colorSignature = null;
    }
  }
  return {
    id: row.id,
    crop_hash: row.crop_hash,
    name_ja: row.name_ja,
    name_zh: row.name_zh,
    character: row.character,
    category: row.category,
    price_jpy: row.price_jpy,
    ocr_raw: row.ocr_raw,
    color_signature: colorSignature,
    width: row.width,
    height: row.height,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function listRecognitionSamples(limit) {
  const n = Math.min(
    RECOGNITION_SAMPLE_LIMIT,
    Math.max(1, Math.round(Number(limit) || 100))
  );
  return db
    .prepare(
      `SELECT id, crop_hash, name_ja, name_zh, character, category, price_jpy, ocr_raw,
              color_signature, width, height, created_at, updated_at
       FROM recognition_samples
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`
    )
    .all(n)
    .map(recognitionSampleRow);
}

function getRecognitionSampleImage(id) {
  const row = db
    .prepare('SELECT id, image_mime, image_base64 FROM recognition_samples WHERE id = ?')
    .get(id);
  if (!row || !row.image_base64) return null;
  return {
    id: row.id,
    mime: row.image_mime || 'image/jpeg',
    buffer: Buffer.from(row.image_base64, 'base64')
  };
}

function saveRecognitionSample(input) {
  const body = input && typeof input === 'object' ? input : {};
  const imageBase64 = cleanSampleImageBase64(body.imageBase64 || body.image_base64);
  const imageMime = String(body.imageMime || body.image_mime || 'image/jpeg')
    .trim()
    .slice(0, 60) || 'image/jpeg';
  const nameJa = String(body.nameJa || body.name_ja || '').trim().slice(0, 160);
  const nameZh = String(body.nameZh || body.name_zh || '').trim().slice(0, 160);
  const character = String(body.character || '').trim().slice(0, 40);
  const category = String(body.category || '').trim().slice(0, 60);
  const priceJpy = String(body.priceJpy || body.price_jpy || '').trim().slice(0, 40);
  const ocrRaw = String(body.ocrRaw || body.ocr_raw || '').trim().slice(0, 400);
  const colorSignature =
    body.colorSignature === undefined || body.colorSignature === null || body.colorSignature === ''
      ? ''
      : typeof body.colorSignature === 'string'
      ? body.colorSignature.slice(0, 2000)
      : JSON.stringify(body.colorSignature).slice(0, 2000);
  if (!nameJa && !nameZh && !ocrRaw && !character && !imageBase64) {
    const err = new Error('识别样本至少需要裁切图片或校正字段');
    err.code = 'SAMPLE_EMPTY';
    throw err;
  }
  const cropHash =
    String(body.cropHash || body.crop_hash || '').trim().slice(0, 64) ||
    (imageBase64
      ? crypto.createHash('sha256').update(imageBase64).digest('hex').slice(0, 64)
      : crypto
          .createHash('sha256')
          .update([nameJa, nameZh, character, category, priceJpy, ocrRaw].join('|'))
          .digest('hex')
          .slice(0, 64));
  const width = Math.max(0, Math.round(Number(body.width) || 0));
  const height = Math.max(0, Math.round(Number(body.height) || 0));
  const stamp = now();
  const existing = cropHash
    ? db.prepare('SELECT * FROM recognition_samples WHERE crop_hash = ? ORDER BY id DESC LIMIT 1').get(cropHash)
    : null;
  let id;
  if (existing) {
    db.prepare(
      `UPDATE recognition_samples
       SET name_ja = ?, name_zh = ?, character = ?, category = ?, price_jpy = ?, ocr_raw = ?,
           color_signature = ?, image_mime = ?, image_base64 = ?, width = ?, height = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nameJa || existing.name_ja,
      nameZh || existing.name_zh,
      character || existing.character,
      category || existing.category,
      priceJpy || existing.price_jpy,
      ocrRaw || existing.ocr_raw,
      colorSignature || existing.color_signature,
      imageBase64 ? imageMime : existing.image_mime,
      imageBase64 || existing.image_base64,
      width || existing.width,
      height || existing.height,
      stamp,
      existing.id
    );
    id = existing.id;
  } else {
    const info = db
      .prepare(
        `INSERT INTO recognition_samples
         (crop_hash, name_ja, name_zh, character, category, price_jpy, ocr_raw,
          color_signature, image_mime, image_base64, width, height, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        cropHash,
        nameJa,
        nameZh,
        character,
        category,
        priceJpy,
        ocrRaw,
        colorSignature,
        imageMime,
        imageBase64,
        width,
        height,
        stamp,
        stamp
      );
    id = Number(info.lastInsertRowid);
  }
  // 滚动样本库：数量达到上限时自动淘汰最久未更新的旧样本，避免库无限膨胀。
  db.prepare(
    `DELETE FROM recognition_samples
     WHERE id NOT IN (
       SELECT id FROM recognition_samples
       ORDER BY updated_at DESC, id DESC
       LIMIT ?
     )`
  ).run(RECOGNITION_SAMPLE_LIMIT);
  const row = db
    .prepare(
      `SELECT id, crop_hash, name_ja, name_zh, character, category, price_jpy, ocr_raw,
              color_signature, width, height, created_at, updated_at
       FROM recognition_samples WHERE id = ?`
    )
    .get(id);
  return recognitionSampleRow(row);
}

function saveRecognitionSamples(input) {
  const list = Array.isArray(input && input.samples)
    ? input.samples
    : Array.isArray(input)
    ? input
    : [input];
  const entries = [];
  list.slice(0, 100).forEach(function (entry) {
    if (!entry || typeof entry !== 'object') return;
    entries.push(saveRecognitionSample(entry));
  });
  return entries;
}

function allData() {
  return {
    series: listSeries(),
    items: listItems(''),
    categories: listCategories(),
    namePrefixes: listNamePrefixes(),
    characters: listCharacterTypes(),
    historyTopics: listHistoryTopics(),
    pendingCount: pendingCount()
  };
}

// 旧版本单品排序默认写 0；一次性把 0 视为未设置（NULL），之后显式填写 0 仍保留。
if (db.prepare('PRAGMA user_version').get().user_version < 1) {
  db.prepare('UPDATE items SET sort_order = NULL WHERE sort_order = 0').run();
  db.exec('PRAGMA user_version = 1');
}

seedCategories();
seedCharacterTypes();

// 工作台增量表结构 + 一次性旧数据镜像。旧表数据只补空列，不删除、不覆盖。
const workbenchSchema = require('./workbench-schema');
workbenchSchema.ensureWorkbenchSchema(db);
workbenchSchema.runWorkbenchMigrations(db);

module.exports = {
  db,
  DB_FILE,
  ITEM_STATUSES,
  workbenchSchema,
  listSeries,
  listSeriesForPlan,
  getSeries,
  listItems,
  getItem,
  listDetailItems,
  syncDetailItems,
  saveItemWithDetails,
  saveSeries,
  saveItem,
  deleteSeries,
  deleteItem,
  listCategories,
  getCategory,
  categoryExists,
  categoryUsage,
  saveCategory,
  deleteCategory,
  listNamePrefixes,
  getNamePrefix,
  findNamePrefixByName,
  saveNamePrefix,
  deleteNamePrefix,
  listCharacterTypes,
  getCharacterType,
  characterTypeExists,
  saveCharacterType,
  deleteCharacterType,
  listOcrNameReviews,
  saveOcrNameReview,
  listRecognitionHistory,
  listCutoutFilterLogs,
  saveCutoutFilterLogs,
  RECOGNITION_SAMPLE_LIMIT,
  listRecognitionSamples,
  getRecognitionSampleImage,
  saveRecognitionSample,
  saveRecognitionSamples,
  listHistoryTopics,
  getHistoryTopic,
  saveHistoryTopic,
  listTopicIdsForItem,
  bindTopicsByMonth,
  listPendingCandidates,
  getPendingCandidate,
  pendingCount,
  countPendingBySlug,
  countPendingBySource,
  upsertTopicQueue,
  topicQueueCounts,
  getTopicQueue,
  getActiveTopic,
  getNextQueuedTopic,
  setTopicStatus,
  findLedger,
  markSeriesSeen,
  createPendingCandidate,
  updatePendingCandidate,
  setPendingCover,
  approvePendingCandidate,
  rejectPendingCandidate,
  allData
};
