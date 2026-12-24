// 抠图工具导出包导入：只读取 tools/cutout-tool/output 下的 manifest.json，
// 逐张在后端重新抠图，只生成待审核草稿；不自动通过、不写正式库。
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const db = require('./db');
const { cutoutBuffer } = require('./cutout');

const FORMAT = 'mengwuji-cutout-export';
const MAX_IMPORT = 30;
const MAX_TEXT = 120;
const FOLDER_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;
const DEFAULT_OUTPUT_ROOT = path.resolve(
  __dirname,
  '..',
  'tools',
  'cutout-tool',
  'output'
);

function importError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function outputRoot(options) {
  return path.resolve(
    (options && options.outputRoot) ||
      process.env.MWJ_CUTOUT_OUTPUT_DIR ||
      DEFAULT_OUTPUT_ROOT
  );
}

function pendingRoot(options) {
  return path.resolve((options && options.pendingDir) || path.join(__dirname, 'pending'));
}

function safeSlug(value) {
  return (
    String(value || 'unknown')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/^_+|_+$/g, '') || 'unknown'
  );
}

function cleanText(value, max) {
  return String(value == null ? '' : value)
    .trim()
    .slice(0, max || MAX_TEXT);
}

function normalizePrice(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 9999999) return null;
  return n;
}

function loadManifest(folder, options) {
  const name = String(folder || '');
  if (!FOLDER_RE.test(name)) {
    throw importError(400, '导出包名称不合法');
  }
  const root = outputRoot(options);
  const dir = path.join(root, name);
  if (dir.indexOf(root + path.sep) !== 0) {
    throw importError(400, '导出包路径不合法');
  }
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath) || !fs.statSync(manifestPath).isFile()) {
    throw importError(404, '导出包不存在或缺少 manifest.json');
  }
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    throw importError(400, '导出包 manifest.json 无法解析');
  }
  if (!manifest || manifest.format !== FORMAT || Number(manifest.version) !== 1) {
    throw importError(400, '导出包格式不受支持');
  }
  if (!Array.isArray(manifest.items) || !manifest.items.length) {
    throw importError(400, '导出包里没有图片');
  }
  return { name: name, dir: dir, manifest: manifest };
}

function importedCount(folder) {
  try {
    const prefix = 'cutout-tool:' + folder + ':';
    const row = db.db
      .prepare('SELECT COUNT(*) AS c FROM sanx_ledger WHERE substr(source_key, 1, ?) = ?')
      .get(prefix.length, prefix);
    return row ? Number(row.c) || 0 : 0;
  } catch (err) {
    return 0;
  }
}

function listPackages(options) {
  const root = outputRoot(options);
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (err) {
    return [];
  }
  const packages = [];
  entries.forEach(function (entry) {
    if (!entry.isDirectory() || !FOLDER_RE.test(entry.name)) return;
    let loaded;
    try {
      loaded = loadManifest(entry.name, options);
    } catch (err) {
      return;
    }
    const manifest = loaded.manifest;
    const manifestPrefix = cleanText(manifest.namePrefix, 60);
    const matchedPrefix = manifestPrefix ? db.findNamePrefixByName(manifestPrefix) : null;
    const prefixCategory =
      matchedPrefix && db.categoryExists(matchedPrefix.category) ? matchedPrefix.category : '';
    let modifiedAt = '';
    try {
      modifiedAt = fs.statSync(loaded.dir).mtime.toISOString();
    } catch (err) {
      modifiedAt = '';
    }
    packages.push({
      folder: loaded.name,
      exportedAt: cleanText(manifest.exportedAt, 40),
      modifiedAt: modifiedAt,
      background: manifest.background === 'white' ? 'white' : 'transparent',
      count: manifest.items.length,
      namePrefix: manifestPrefix,
      prefixCategory: prefixCategory,
      characterMode: manifest.characterMode === 'per-item' ? 'per-item' : 'uniform',
      uniformCharacter: cleanText(manifest.uniformCharacter, 40),
      uniformPriceJpy: normalizePrice(manifest.uniformPriceJpy),
      importedCount: importedCount(loaded.name),
      previewItems: manifest.items.slice(0, 6).map(function (item) {
        return {
          file: cleanText(item && item.file, 80),
          name: cleanText(item && item.name, MAX_TEXT),
          character: cleanText(item && item.character, 40),
          category: cleanText(item && item.category, 60),
          priceJpy: normalizePrice(item && item.priceJpy)
        };
      })
    });
  });
  packages.sort(function (a, b) {
    return String(b.exportedAt || b.modifiedAt).localeCompare(
      String(a.exportedAt || a.modifiedAt)
    );
  });
  return packages;
}

async function removeQuietly(filePaths) {
  for (const filePath of filePaths) {
    if (!filePath) continue;
    try {
      await fsp.rm(filePath, { force: true });
    } catch (err) {
      // 清理失败不影响导入结果。
    }
  }
}

async function importPackage(folder, options) {
  const loaded = loadManifest(folder, options);
  const manifest = loaded.manifest;
  const manifestPrefix = cleanText(manifest.namePrefix, 60);
  const matchedPrefix = manifestPrefix ? db.findNamePrefixByName(manifestPrefix) : null;
  const prefixCategory =
    matchedPrefix && db.categoryExists(matchedPrefix.category) ? matchedPrefix.category : '';
  if (manifest.items.length > MAX_IMPORT) {
    throw importError(
      400,
      '单个导出包最多导入 ' + MAX_IMPORT + ' 张，请在抠图工具中分批导出'
    );
  }
  const root = pendingRoot(options);
  const slug = safeSlug('cutout-' + loaded.name);
  const dir = path.join(root, slug);
  const results = [];
  let created = 0;
  let skipped = 0;
  let failed = 0;

  for (let index = 0; index < manifest.items.length; index += 1) {
    const entry = manifest.items[index] || {};
    const fileName = String(entry.file || '');
    const label = fileName || '第 ' + (index + 1) + ' 张';
    let written = [];
    try {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.png$/i.test(fileName)) {
        throw new Error('图片文件名不合法');
      }
      const sourcePath = path.join(loaded.dir, fileName);
      if (
        path.basename(fileName) !== fileName ||
        sourcePath.indexOf(loaded.dir + path.sep) !== 0
      ) {
        throw new Error('图片路径不合法');
      }
      if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) {
        throw new Error('找不到图片文件 ' + fileName);
      }
      const buffer = await fsp.readFile(sourcePath);
      let flattened;
      try {
        flattened = await sharp(buffer)
          .rotate()
          .flatten({ background: '#ffffff' })
          .png()
          .toBuffer();
      } catch (err) {
        throw new Error('图片无法解析');
      }
      // 后台统一重新抠图：只去掉与画框边缘连通的外部背景，商品内部底色（preserveBase）随原图保留。
      const cut = await cutoutBuffer(flattened, { maxSide: 2000 });

      const id =
        'pending-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
      const sourceName = id + '-tool-source.png';
      const cutName = id + '-tool-cutout.png';
      const sourceDest = path.join(dir, sourceName);
      const cutDest = path.join(dir, cutName);
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(sourceDest, buffer);
      await fsp.writeFile(cutDest, cut.buffer);
      written = [sourceDest, cutDest];

      const relSource = path.posix.join('pending', slug, sourceName);
      const relCut = path.posix.join('pending', slug, cutName);
      const name = cleanText(entry.name, MAX_TEXT);
      const nameJa = cleanText(entry.nameJa, 160);
      const requestedCharacter = cleanText(entry.character, 40);
      const character =
        requestedCharacter && db.characterTypeExists(requestedCharacter)
          ? requestedCharacter
          : '';
      const requestedCategory = cleanText(entry.category, 60);
      const itemCategory =
        requestedCategory && db.categoryExists(requestedCategory) ? requestedCategory : '';
      const category = itemCategory || prefixCategory;
      const priceJpy = normalizePrice(entry.priceJpy);
      const fields = {};
      const warnings = [];
      if (name) {
        fields.name = {
          value: name,
          confidence: 100,
          reason: '抠图工具导出元数据'
        };
      } else {
        warnings.push('导出包未填写单品名，请审核前补充');
      }
      if (character) {
        fields.character = {
          value: character,
          confidence: 100,
          reason: '抠图工具导出元数据'
        };
      } else if (requestedCharacter) {
        warnings.push('角色「' + requestedCharacter + '」不在后台角色库，已留空');
      } else {
        warnings.push('导出包未指定角色，请审核前选择');
      }
      if (priceJpy !== null) {
        fields.priceJpy = {
          value: String(priceJpy),
          confidence: 100,
          reason: '抠图工具导出元数据'
        };
      }
      if (requestedCategory && !itemCategory) {
        warnings.push(
          '类型「' + requestedCategory + '」不在后台类型库' +
            (prefixCategory ? '，已改用名称前缀关联类型' : '，已留空')
        );
      }
      if (itemCategory) {
        fields.category = {
          value: itemCategory,
          confidence: 100,
          reason: '抠图工具导出元数据'
        };
      } else if (prefixCategory) {
        fields.category = {
          value: prefixCategory,
          confidence: 100,
          reason: '名称前缀「' + matchedPrefix.name + '」关联类型'
        };
      } else if (manifestPrefix) {
        warnings.push('名称前缀「' + manifestPrefix + '」未关联类型，请审核前选择商品类型');
      }
      if (cut.warning) {
        warnings.push('后端重新抠图提示：' + cut.warning);
      }

      const pending = db.createPendingCandidate({
        id: id,
        sourceKey: 'cutout-tool:' + loaded.name + ':' + fileName,
        sourceType: 'cutout_tool',
        sourceUrl: '',
        seriesSlug: slug,
        name: name,
        nameJa: nameJa,
        character: character,
        characters: character,
        category: category,
        seriesId: '',
        itemNo: '',
        priceJpy: priceJpy,
        year: null,
        releaseMonth: null,
        releaseDay: null,
        originalUrl: '',
        originalLocal: relSource,
        originalSha1: '',
        originalKind: 'tool_export',
        cutoutLocal: relCut,
        cutoutWarning: cut.warning || '',
        uploadLocal: '',
        coverLocal: relCut,
        coverSource: 'manual_cutout',
        recognition: {
          source: 'cutout-tool',
          fields: fields,
          warnings: warnings
        },
        confidence: 85,
        note: '来自抠图工具导出包 ' + loaded.name + ' / ' + fileName
      });
      if (!pending) {
        await removeQuietly(written);
        skipped += 1;
        results.push({
          file: fileName,
          ok: false,
          skipped: true,
          message: '已导入过，跳过'
        });
        continue;
      }
      created += 1;
      results.push({
        file: fileName,
        ok: true,
        id: pending.id,
        name: pending.name,
        warning: cut.warning || ''
      });
    } catch (err) {
      await removeQuietly(written);
      failed += 1;
      results.push({
        file: label,
        ok: false,
        error: err.message || '导入失败'
      });
    }
  }

  return {
    ok: true,
    folder: loaded.name,
    total: manifest.items.length,
    created: created,
    skipped: skipped,
    failed: failed,
    results: results,
    pendingCount: db.pendingCount()
  };
}

function deletePackage(folder, options) {
  const name = String(folder || '');
  if (!FOLDER_RE.test(name)) {
    throw importError(400, '导出包名称不合法');
  }
  const loaded = loadManifest(name, options);
  if (importedCount(name) <= 0) {
    throw importError(400, '这个导出包还没有导入，不能在这里删除');
  }
  const root = outputRoot(options);
  const dir = path.resolve(loaded.dir);
  if (dir.indexOf(root + path.sep) !== 0) {
    throw importError(400, '导出包路径不合法');
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return { ok: true, folder: name, deleted: true };
}

module.exports = {
  FORMAT: FORMAT,
  MAX_IMPORT: MAX_IMPORT,
  listPackages: listPackages,
  importPackage: importPackage,
  deletePackage: deletePackage
};
