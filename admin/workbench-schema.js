// 工作台增量表结构 + 旧数据镜像迁移。
// 只新增表/列（本轮新增列可重命名），不改写旧表已有业务数据。
function now() {
  return new Date().toISOString();
}

function hasColumn(db, table, column) {
  return db
    .prepare('PRAGMA table_info(' + table + ')')
    .all()
    .some(function (row) {
      return row.name === column;
    });
}

function addColumn(db, table, column, ddl) {
  if (!hasColumn(db, table, column)) {
    db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + ddl);
  }
}

function ensureWorkbenchSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT DEFAULT '',
      applied_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      name TEXT DEFAULT '',
      name_ja TEXT DEFAULT '',
      name_gloss TEXT DEFAULT '',
      name_confidence INTEGER DEFAULT 0,
      name_reason TEXT DEFAULT '',
      official_no TEXT DEFAULT '',
      year INTEGER,
      release_month INTEGER,
      release_day INTEGER,
      kind TEXT DEFAULT 'undecided',
      tags TEXT DEFAULT '',
      classification_confidence INTEGER DEFAULT 0,
      classification_reason TEXT DEFAULT '',
      parent_id TEXT DEFAULT '',
      status TEXT DEFAULT 'draft',
      source_type TEXT DEFAULT 'manual',
      source_slug TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      note TEXT DEFAULT '',
      legacy_series_id TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_plans_kind ON plans(kind, status);
    CREATE INDEX IF NOT EXISTS idx_plans_parent ON plans(parent_id);
    CREATE INDEX IF NOT EXISTS idx_plans_legacy_series ON plans(legacy_series_id);

    CREATE TABLE IF NOT EXISTS plan_relations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_plan_id TEXT NOT NULL,
      to_plan_id TEXT NOT NULL,
      relation TEXT NOT NULL,
      confidence INTEGER DEFAULT 0,
      evidence TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT '',
      UNIQUE (from_plan_id, to_plan_id, relation)
    );

    CREATE INDEX IF NOT EXISTS idx_plan_rel_to ON plan_relations(to_plan_id);
    CREATE INDEX IF NOT EXISTS idx_plan_rel_type ON plan_relations(relation, confidence);

    CREATE TABLE IF NOT EXISTS product_templates (
      id TEXT PRIMARY KEY,
      plan_id TEXT DEFAULT '',
      parent_template_id TEXT DEFAULT '',
      name TEXT DEFAULT '',
      name_ja TEXT DEFAULT '',
      name_gloss TEXT DEFAULT '',
      name_confidence INTEGER DEFAULT 0,
      name_reason TEXT DEFAULT '',
      subline TEXT DEFAULT '',
      category TEXT DEFAULT '',
      character TEXT DEFAULT '',
      characters TEXT DEFAULT '',
      year INTEGER,
      release_month INTEGER,
      release_day INTEGER,
      price_jpy INTEGER,
      specs TEXT DEFAULT '',
      size TEXT DEFAULT '',
      material TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      note TEXT DEFAULT '',
      status TEXT DEFAULT 'draft',
      confidence INTEGER DEFAULT 0,
      legacy_item_id TEXT DEFAULT '',
      legacy_series_id TEXT DEFAULT '',
      origin_pack_id TEXT DEFAULT '',
      origin_region_id TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_templates_plan ON product_templates(plan_id, status);
    CREATE INDEX IF NOT EXISTS idx_templates_parent ON product_templates(parent_template_id);
    CREATE INDEX IF NOT EXISTS idx_templates_legacy_item ON product_templates(legacy_item_id);
    CREATE INDEX IF NOT EXISTS idx_templates_pack ON product_templates(origin_pack_id);

    CREATE TABLE IF NOT EXISTS styles (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL,
      name TEXT DEFAULT '',
      name_ja TEXT DEFAULT '',
      name_gloss TEXT DEFAULT '',
      name_confidence INTEGER DEFAULT 0,
      name_reason TEXT DEFAULT '',
      pattern_name TEXT DEFAULT '',
      pattern_name_ja TEXT DEFAULT '',
      style_code TEXT DEFAULT '',
      item_no TEXT DEFAULT '',
      image TEXT DEFAULT '',
      image_asset_id TEXT DEFAULT '',
      region_id TEXT DEFAULT '',
      owned_status TEXT DEFAULT 'unknown',
      price_jpy_override INTEGER,
      specs_override TEXT DEFAULT '',
      size_override TEXT DEFAULT '',
      material_override TEXT DEFAULT '',
      overrides_json TEXT DEFAULT '',
      note TEXT DEFAULT '',
      status TEXT DEFAULT 'draft',
      confidence INTEGER DEFAULT 0,
      legacy_item_id TEXT DEFAULT '',
      origin_pack_id TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT '',
      FOREIGN KEY (template_id) REFERENCES product_templates(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_styles_template ON styles(template_id, status);
    CREATE INDEX IF NOT EXISTS idx_styles_item_no ON styles(item_no);
    CREATE INDEX IF NOT EXISTS idx_styles_legacy_item ON styles(legacy_item_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_styles_template_code
      ON styles(template_id, style_code) WHERE style_code <> '';

    CREATE TABLE IF NOT EXISTS image_assets (
      id TEXT PRIMARY KEY,
      subject_type TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      difficulty TEXT DEFAULT 'unknown',
      cutout_engine TEXT DEFAULT 'flood_fill',
      path_local TEXT DEFAULT '',
      url TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      sha1 TEXT DEFAULT '',
      width INTEGER,
      height INTEGER,
      region_json TEXT DEFAULT '',
      status TEXT DEFAULT 'draft',
      is_exportable INTEGER DEFAULT 0,
      note TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_assets_subject ON image_assets(subject_type, subject_id);
    CREATE INDEX IF NOT EXISTS idx_assets_kind ON image_assets(kind, status);
    CREATE INDEX IF NOT EXISTS idx_assets_sha1 ON image_assets(sha1);
    CREATE INDEX IF NOT EXISTS idx_assets_exportable ON image_assets(is_exportable, status);

    CREATE TABLE IF NOT EXISTS image_regions (
      id TEXT PRIMARY KEY,
      image_asset_id TEXT NOT NULL,
      x INTEGER NOT NULL,
      y INTEGER NOT NULL,
      w INTEGER NOT NULL,
      h INTEGER NOT NULL,
      area_ratio REAL DEFAULT 0,
      order_index INTEGER DEFAULT 0,
      detected_by TEXT DEFAULT 'sharp_cc',
      detection_confidence INTEGER DEFAULT 0,
      detection_stats TEXT DEFAULT '',
      status TEXT DEFAULT 'detected',
      crop_asset_id TEXT DEFAULT '',
      note TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT '',
      FOREIGN KEY (image_asset_id) REFERENCES image_assets(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_regions_asset ON image_regions(image_asset_id, order_index);
    CREATE INDEX IF NOT EXISTS idx_regions_status ON image_regions(status);

    CREATE TABLE IF NOT EXISTS candidate_bindings (
      id TEXT PRIMARY KEY,
      subject_type TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      evidence_asset_id TEXT DEFAULT '',
      template_id TEXT DEFAULT '',
      style_id TEXT DEFAULT '',
      confidence INTEGER DEFAULT 0,
      evidence TEXT DEFAULT '',
      alternatives TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      coordinates TEXT DEFAULT '',
      status TEXT DEFAULT 'suggested',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_bindings_subject ON candidate_bindings(subject_type, subject_id);
    CREATE INDEX IF NOT EXISTS idx_bindings_template ON candidate_bindings(template_id);
    CREATE INDEX IF NOT EXISTS idx_bindings_style ON candidate_bindings(style_id);
    CREATE INDEX IF NOT EXISTS idx_bindings_status ON candidate_bindings(status);

    CREATE TABLE IF NOT EXISTS topic_packs (
      id TEXT PRIMARY KEY,
      queue_slug TEXT UNIQUE,
      plan_id TEXT DEFAULT '',
      title TEXT DEFAULT '',
      title_ja TEXT DEFAULT '',
      official_no TEXT DEFAULT '',
      source_url TEXT DEFAULT '',
      published_at INTEGER,
      category TEXT DEFAULT '',
      status TEXT DEFAULT 'draft',
      release_mode TEXT DEFAULT 'pack',
      candidate_count INTEGER DEFAULT 0,
      evidence_count INTEGER DEFAULT 0,
      region_count INTEGER DEFAULT 0,
      template_count INTEGER DEFAULT 0,
      style_count INTEGER DEFAULT 0,
      confirmed_count INTEGER DEFAULT 0,
      check_count INTEGER DEFAULT 0,
      unlocated_count INTEGER DEFAULT 0,
      issue_count INTEGER DEFAULT 0,
      open_issue_count INTEGER DEFAULT 0,
      released_at TEXT DEFAULT '',
      cleared_at TEXT DEFAULT '',
      note TEXT DEFAULT '',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_packs_status ON topic_packs(status);

    CREATE TABLE IF NOT EXISTS topic_pack_issues (
      id TEXT PRIMARY KEY,
      pack_id TEXT DEFAULT '',
      image_asset_id TEXT DEFAULT '',
      region_id TEXT DEFAULT '',
      binding_id TEXT DEFAULT '',
      type TEXT NOT NULL,
      severity TEXT DEFAULT 'warn',
      message TEXT DEFAULT '',
      status TEXT DEFAULT 'open',
      created_at TEXT DEFAULT '',
      updated_at TEXT DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_pack_issues_pack ON topic_pack_issues(pack_id, status);
    CREATE INDEX IF NOT EXISTS idx_pack_issues_type ON topic_pack_issues(type, status);
  `);

  addColumn(db, 'series', 'plan_id', "TEXT DEFAULT ''");
  addColumn(db, 'series', 'origin', "TEXT DEFAULT 'legacy'");
  // 系列发售月份：单品的发售年份和月份自动继承所属系列。
  addColumn(db, 'series', 'release_month', 'INTEGER DEFAULT NULL');
  // 系列专区层级：专题 → 系列 → 商品；专题是固定的历史专题，可为空。
  addColumn(db, 'series', 'history_topic_id', "INTEGER DEFAULT NULL");
  // 抽赏专区：同一批系列数据多一条浏览路径，商品大类与抽赏信息全部人工填写。
  addColumn(db, 'series', 'product_type', "TEXT DEFAULT 'goods'");
  addColumn(db, 'series', 'lottery_line', "TEXT DEFAULT ''");
  addColumn(db, 'series', 'lottery_part', "TEXT DEFAULT ''");
  // 主题：所有系列都可选历年专题或手填自定义主题；有历年专题时以专题为准。
  // activity_theme 是旧的「活动主题」列，改名为 custom_theme 以覆盖全部商品大类。
  if (!hasColumn(db, 'series', 'custom_theme')) {
    if (hasColumn(db, 'series', 'activity_theme')) {
      db.exec('ALTER TABLE series RENAME COLUMN activity_theme TO custom_theme');
    } else {
      db.exec("ALTER TABLE series ADD COLUMN custom_theme TEXT DEFAULT ''");
    }
  }
  // 弹数：普通商品、活动 / 快闪店 / 联名 / 景品 / 授权 / 门店限定共用；抽赏使用 lottery_part。
  // activity_part 是旧的「活动弹数」列，改名为 series_part 以覆盖普通商品。
  if (!hasColumn(db, 'series', 'series_part')) {
    if (hasColumn(db, 'series', 'activity_part')) {
      db.exec('ALTER TABLE series RENAME COLUMN activity_part TO series_part');
    } else {
      db.exec("ALTER TABLE series ADD COLUMN series_part TEXT DEFAULT ''");
    }
  }
  // 系列详情页轮播：第一张仍是 banner，附加海报按上传顺序追加，JSON 数组。
  addColumn(db, 'series', 'posters', "TEXT DEFAULT '[]'");
  // 多专区：主商品大类之外，一个系列可以勾选附加专区，JSON 数组；专区页面按并集展示。
  addColumn(db, 'series', 'extra_product_types', "TEXT DEFAULT '[]'");
  // 多主题展示：按商品大类指定该专区显示的主题；留空回退到历年专题 / 自定义主题。
  addColumn(db, 'series', 'theme_by_type', "TEXT DEFAULT '{}'");
  addColumn(db, 'items', 'prize_grade', "TEXT DEFAULT ''");
  addColumn(db, 'items', 'template_id', "TEXT DEFAULT ''");
  addColumn(db, 'items', 'style_id', "TEXT DEFAULT ''");
  addColumn(db, 'items', 'origin', "TEXT DEFAULT 'legacy'");
  // 单品审核状态与批量新增：旧数据一律视为已上架；批量生成的单品先待审核。
  addColumn(db, 'items', 'status', "TEXT DEFAULT 'approved'");
  addColumn(db, 'items', 'batch_id', "TEXT DEFAULT ''");
  addColumn(db, 'items', 'purchase_note', "TEXT DEFAULT ''");
  addColumn(db, 'items', 'authenticity_note', "TEXT DEFAULT ''");
  addColumn(db, 'items', 'source_note', "TEXT DEFAULT ''");
  addColumn(db, 'sanx_topic_queue', 'pack_id', "TEXT DEFAULT ''");
  addColumn(db, 'sanx_topic_queue', 'release_mode', "TEXT DEFAULT 'legacy'");

  // 企划关系网：角色/IP、官网分区、联动标签/合作方、结构化分类结果。
  addColumn(db, 'plans', 'character', "TEXT DEFAULT ''");
  addColumn(db, 'plans', 'source_section', "TEXT DEFAULT ''");
  addColumn(db, 'plans', 'collab_tags', "TEXT DEFAULT ''");
  addColumn(db, 'plans', 'collab_parties', "TEXT DEFAULT ''");
  addColumn(db, 'plans', 'classification_json', "TEXT DEFAULT ''");

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_plans_character ON plans(character);
    CREATE INDEX IF NOT EXISTS idx_plans_source_section ON plans(source_section);
    CREATE INDEX IF NOT EXISTS idx_series_history_topic ON series(history_topic_id);
  `);
}

function syncLegacyMirror(db) {
  const stamp = now();
  const result = { plans: 0, templates: 0, styles: 0, packs: 0 };

  const insertPlan = db.prepare(
    `INSERT OR IGNORE INTO plans (
       id, name, name_ja, name_gloss, name_confidence, name_reason,
       official_no, year, release_month, release_day, kind, tags,
       classification_confidence, classification_reason, parent_id, status,
       source_type, source_slug, source_url, note, legacy_series_id,
       created_at, updated_at
     ) VALUES (?, ?, ?, '', 100, '旧系列名', '', ?, NULL, NULL,
       'product_line', '', 0, '旧系列镜像，未重新分类', '', 'confirmed',
       'legacy', '', ?, ?, ?, ?, ?)`
  );
  const updateSeriesPlan = db.prepare(
    "UPDATE series SET plan_id = ? WHERE id = ? AND plan_id = ''"
  );

  db.prepare('SELECT * FROM series').all().forEach(function (series) {
    const planId = 'plan-legacy-' + series.id;
    const info = insertPlan.run(
      planId,
      series.name || '',
      series.name_ja || '',
      series.year || null,
      series.source_url || '',
      series.note || '',
      series.id,
      stamp,
      stamp
    );
    if (Number(info.changes) > 0) result.plans += 1;
    updateSeriesPlan.run(planId, series.id);
  });

  const insertTemplate = db.prepare(
    `INSERT OR IGNORE INTO product_templates (
       id, plan_id, parent_template_id, name, name_ja, name_gloss,
       name_confidence, name_reason, subline, category, character, characters,
       year, release_month, release_day, price_jpy, specs, size, material,
       source_url, note, status, confidence, legacy_item_id, legacy_series_id,
       origin_pack_id, origin_region_id, created_at, updated_at
     ) VALUES (?, ?, '', ?, ?, '', 100, '旧单品名', '', ?, ?, ?, ?, ?, ?, ?, '', '', '',
       ?, ?, 'confirmed', 100, ?, ?, '', '', ?, ?)`
  );
  const insertStyle = db.prepare(
    `INSERT OR IGNORE INTO styles (
       id, template_id, name, name_ja, name_gloss, name_confidence, name_reason,
       pattern_name, pattern_name_ja, style_code, item_no, image, image_asset_id,
       region_id, owned_status, price_jpy_override, specs_override, size_override,
       material_override, overrides_json, note, status, confidence,
       legacy_item_id, origin_pack_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, '', 100, '旧单品名', '', '', '', ?, ?, '', '',
       'unknown', NULL, '', '', '', '', ?, 'confirmed', 100, ?, '', ?, ?)`
  );
  const updateItemMirror = db.prepare(
    "UPDATE items SET template_id = ?, style_id = ? WHERE id = ? AND (template_id = '' OR style_id = '')"
  );

  db.prepare(
    `SELECT i.*, s.plan_id AS series_plan_id
     FROM items i
     LEFT JOIN series s ON s.id = i.series_id`
  )
    .all()
    .forEach(function (item) {
      const templateId = 'tpl-legacy-' + item.id;
      const styleId = 'style-legacy-' + item.id;
      const planId = item.series_plan_id || (item.series_id ? 'plan-legacy-' + item.series_id : '');
      const templateInfo = insertTemplate.run(
        templateId,
        planId,
        item.name || '',
        item.name_ja || '',
        item.category || '',
        item.character || '',
        item.characters || '',
        item.year || null,
        item.release_month || null,
        item.release_day || null,
        item.price_jpy || null,
        item.source_url || '',
        item.note || '',
        item.id,
        item.series_id || '',
        stamp,
        stamp
      );
      if (Number(templateInfo.changes) > 0) result.templates += 1;

      const styleInfo = insertStyle.run(
        styleId,
        templateId,
        item.name || '',
        item.name_ja || '',
        item.item_no || '',
        item.image || '',
        item.note || '',
        item.id,
        stamp,
        stamp
      );
      if (Number(styleInfo.changes) > 0) result.styles += 1;

      updateItemMirror.run(templateId, styleId, item.id);
    });

  const active = db
    .prepare("SELECT * FROM sanx_topic_queue WHERE status = 'active' ORDER BY released_at DESC LIMIT 1")
    .get();
  if (active) {
    const pending = db
      .prepare('SELECT COUNT(*) AS c FROM pending_candidates WHERE series_slug = ?')
      .get('topic-' + active.slug).c;
    const packId = 'pack-' + active.slug;
    const packInfo = db
      .prepare(
        `INSERT OR IGNORE INTO topic_packs (
           id, queue_slug, plan_id, title, title_ja, official_no, source_url,
           published_at, category, status, release_mode, candidate_count,
           evidence_count, region_count, template_count, style_count,
           confirmed_count, check_count, unlocated_count, issue_count,
           open_issue_count, released_at, cleared_at, note, created_at, updated_at
         ) VALUES (?, ?, '', ?, ?, '', ?, ?, ?, 'legacy_active', 'legacy', ?,
           0, 0, 0, 0, 0, 0, 0, 0, 0, ?, '', ?, ?, ?)`
      )
      .run(
        packId,
        active.slug,
        active.title || '',
        active.title || '',
        active.url || '',
        active.published_at || null,
        active.category || '',
        Number(pending) || 0,
        active.released_at || '',
        '旧版专题包：草稿仍在旧待审核池',
        stamp,
        stamp
      );
    if (Number(packInfo.changes) > 0) result.packs += 1;
    db.prepare(
      "UPDATE sanx_topic_queue SET pack_id = ?, release_mode = 'legacy' WHERE slug = ? AND pack_id = ''"
    ).run(packId, active.slug);
  }

  return result;
}

function runWorkbenchMigrations(db) {
  const applied = db
    .prepare('SELECT version FROM schema_migrations WHERE version = 1')
    .get();
  if (applied) return { applied: false };

  db.exec('BEGIN IMMEDIATE');
  try {
    const result = syncLegacyMirror(db);
    db.prepare(
      'INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (1, ?, ?)'
    ).run('workbench-mirror', now());
    db.exec('COMMIT');
    return { applied: true, mirror: result };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (rollbackErr) {
      // 事务可能已被 SQLite 自动回滚。
    }
    throw err;
  }
}

module.exports = {
  ensureWorkbenchSchema: ensureWorkbenchSchema,
  syncLegacyMirror: syncLegacyMirror,
  runWorkbenchMigrations: runWorkbenchMigrations,
  hasColumn: hasColumn
};
