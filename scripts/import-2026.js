// 把 D:\Amwjqsx\2026 里已经整理好的官方商品图导入本地后台数据库。
// 用法：node scripts/import-2026.js
// 图片会复制到 admin/uploads/2026/<系列>/，原文件不动。
const fs = require('fs');
const path = require('path');
const db = require('../admin/db');

const SOURCE_ROOT = 'D:\\Amwjqsx\\2026';
const UPLOADS = path.join(__dirname, '..', 'admin', 'uploads');

const SERIES = [
  {
    id: 's-2026-10-toy-photo',
    name: '玩偶写真系列',
    nameJa: 'ぬいぐるみ写真シリーズ',
    year: 2026,
    month: 10,
    category: '杂货',
    banner: '10月/玩偶写真系列/1.webp',
    sortOrder: 10,
    note: '本地导入：2026 年 10 月官方商品图。',
    items: [
      ['02', '2.webp', '迷你收纳包系列 · 轻松熊', 'ミニポーチコレクション リラックマ', '熊哥', '', '杂货'],
      ['03', '3.webp', '秘密便签 · 角落生物', 'シークレットメモ すみっコぐらし', '熊哥', '', '文具'],
      ['04', '4.webp', '茶小熊钥匙扣', 'チャイロイコグマキーホルダー', '茶小熊', '', '挂件'],
      ['05', '5.webp', '迷你托特包', 'ミニトートバッグ', '熊哥', '', '杂货'],
      ['06', '6.webp', '迷你索引收纳 · 贴纸', 'ミニインデックスホルダー シール', '熊哥', '', '文具'],
      ['07', '7.webp', '迷你收纳包系列 · 角落生物', 'ミニポーチコレクション すみっコぐらし', '熊哥', '', '杂货'],
      ['08', '8.webp', '熊妹 & 鼻孔鸡钥匙扣', 'コリラックマキーホルダー キイロイトリキーホルダー', '熊妹', '熊妹,鼻孔鸡', '挂件'],
      ['09', '9.webp', '发夹系列 · 角落生物', 'ヘアクリップコレクション すみっコぐらし', '熊哥', '', '杂货'],
      ['10', '10.webp', '发夹系列 · 轻松熊', 'ヘアクリップコレクション リラックマ', '熊哥', '', '杂货'],
      ['11', '11.webp', '透明文件夹', 'クリアホルダー', '熊哥', '', '文具'],
      ['12', '12.webp', '秘密便签 · 轻松熊', 'シークレットメモ リラックマ', '熊哥', '', '文具'],
      ['13', '13.webp', '软乎乎贴纸', 'ふにふにシール', '熊哥', '', '文具']
    ]
  },
  {
    id: 's-2026-10-card-collection',
    name: '角色大合集收藏卡片 第三弹',
    nameJa: 'あつめてカードコレクション 第3弾',
    year: 2026,
    month: 10,
    category: '文具',
    banner: '10月/角色大合集收藏卡片第三弹/10.webp',
    sortOrder: 20,
    note: '本地导入：卡片第 3 弹及配套收纳用品。',
    items: [
      ['01', '1.webp', '毛绒风多卡收纳册', 'ふわふわマルチコレクションホルダー', '熊哥', '熊哥,熊妹,茶小熊,鼻孔鸡', '文具', 1760],
      ['02', '2.webp', '收集卡片活页夹', 'あつめてカードバインダー', '熊哥', '', '文具', 1540],
      ['03', '3.webp', '收集卡片收藏 第 3 弹', 'あつめてカードコレクション 第3弾', '熊哥', '', '文具', 418],
      ['04', '4.webp', '硬质卡套', '硬質カードケース', '熊哥', '熊哥,熊妹', '文具', 550]
    ]
  },
  {
    id: 's-2026-10-chiyoda',
    name: '轻松熊 × 千代田区观光协会',
    nameJa: 'リラックマ × 千代田区観光協会',
    year: 2026,
    month: 10,
    category: '挂件',
    banner: '10月/轻松熊 × 千代田区观光协会/1.webp',
    sortOrder: 30,
    note: '本地导入：千代田区设计井盖纪念挂件。',
    items: [
      ['01', '2.webp', '千代田区观光协会 樱花徽章毛绒挂件', 'ぶらさげぬいぐるみ', '熊哥', '熊哥,熊妹', '挂件', 2640]
    ]
  },
  {
    id: 's-2026-10-tokyo-station',
    name: '东京站新店翻新纪念徽章',
    nameJa: 'リラックマストア東京駅 リニューアル記念',
    year: 2026,
    month: 10,
    category: '挂件',
    banner: '',
    sortOrder: 40,
    note: '本地导入：东京站店翻新纪念金属挂饰。',
    items: [
      ['01', '3.webp', '东京站新店翻新纪念 金属挂饰（轻松熊/角落生物）', 'リニューアル記念 メタルチャーム', '熊哥', '熊哥', '挂件']
    ]
  },
  {
    id: 's-2026-10-eyewear',
    name: '轻松熊 & 哇哇猫 猫咪套装眼镜布',
    nameJa: 'リラックマとアワネコ メガネ拭き',
    year: 2026,
    month: 10,
    category: '杂货',
    banner: '',
    sortOrder: 50,
    note: '本地导入：猫咪装联名眼镜布。',
    items: [
      ['01', '7.webp', '轻松熊 & 哇哇猫 猫咪装眼镜布', 'リラックマとアワネコ メガネ拭き', '熊哥', '熊哥,熊妹,茶小熊,鼻孔鸡', '杂货']
    ]
  },
  {
    id: 's-2026-10-store-manager',
    name: '轻松熊店长系列',
    nameJa: 'リラックマストア店長シリーズ',
    year: 2026,
    month: 10,
    category: '杂货',
    banner: '10月/轻松熊店长系列/2.webp',
    sortOrder: 60,
    note: '本地导入：店长系列。2 号为系列合照，只作系列海报。',
    items: [
      ['01', '1.webp', '霓虹店长 证明写真风贴纸 & 交易卡套装', '証明写真風シール・トレーディングカードセット ネオン店長', '鼻孔鸡', '鼻孔鸡', '杂货', 836],
      ['03', '3.webp', '2027 年 A2 海报日历', 'ポスターカレンダー2027', '熊哥', '熊哥,熊妹,茶小熊,鼻孔鸡', '文具', 660],
      ['04', '4.webp', '轻松熊店长扑克牌', 'トランプ', '熊哥', '熊哥,熊妹,茶小熊,鼻孔鸡', '杂货', 1650],
      ['05', '5.webp', '店长围裙挂饰（盲盒）', 'エプロンチャーム（ランダム）', '熊哥', '熊哥,熊妹,茶小熊,鼻孔鸡', '挂件', 1100],
      ['06', '6.webp', '证明写真风贴纸 & 交易卡 再贩套装', '証明写真風シール・トレーディングカード（再販）', '熊哥', '熊哥,熊妹,茶小熊,鼻孔鸡', '杂货', 638]
    ]
  },
  {
    id: 's-2026-10-mini-goods',
    name: '迷你小物系列',
    nameJa: 'ぷちりんこシリーズ',
    year: 2026,
    month: 10,
    category: '挂件',
    banner: '10月/迷你小物系列/2.webp',
    sortOrder: 70,
    note: '本地导入：迷你小物系列。2 号为系列图。',
    items: [
      ['01', '1.webp', '迷你轻松熊毛绒钥匙扣', 'ぷちりんこぬいぐるみキーホルダー', '熊哥', '熊哥', '挂件'],
      ['03', '3.webp', '迷你轻松熊贴纸', 'ぷちりんこシール', '熊哥', '熊哥', '文具'],
      ['04', '4.webp', '迷你植绒吉祥物', 'ぷちフロッキーマスコット', '熊哥', '熊哥', '挂件']
    ]
  },
  {
    id: 's-2026-10-envelope',
    name: '信封 + 贴纸',
    nameJa: 'ポチ袋・シール',
    year: 2026,
    month: 10,
    category: '文具',
    banner: '10月/信封+贴纸/1.webp',
    sortOrder: 80,
    note: '本地导入：红包袋与贴纸。1 号为系列图。',
    items: [
      ['02', '2.webp', '宽版红包袋', 'ポチ袋ワイド', '熊哥', '', '文具'],
      ['03', '3.webp', '蓬松极光贴纸', 'ぷくっとオーロラシール', '熊哥', '', '文具'],
      ['04', '4.webp', '模切红包袋', 'ダイカットポチ袋', '熊哥', '', '文具'],
      ['05', '5.webp', '红包袋', 'ポチ袋', '熊哥', '', '文具']
    ]
  },
  {
    id: 's-2026-11-stamp',
    name: '印章市集：迷你浸透印章',
    nameJa: 'スタンプマーケット',
    year: 2026,
    month: 11,
    category: '文具',
    banner: '11月/印章市集：迷你浸透印章/1.webp',
    sortOrder: 90,
    note: '本地导入：迷你浸透印章。1 号为系列图。',
    items: [
      ['01', '2.webp', '迷你浸透印章套装', 'ぽんぽんミニスタンプセット', '熊哥', '', '文具']
    ]
  },
  {
    id: 's-2026-11-magnet',
    name: '磁铁收藏系列 膨膨立体冰箱贴',
    nameJa: 'ぷっくりマグネット',
    year: 2026,
    month: 11,
    category: '杂货',
    banner: '',
    sortOrder: 100,
    note: '本地导入：膨膨立体冰箱贴。',
    items: [
      ['01', '1.webp', '膨膨立体冰箱贴', 'ぷっくりマグネット', '熊哥', '熊哥,熊妹,茶小熊,鼻孔鸡', '杂货']
    ]
  },
  {
    id: 's-2026-11-strawberry',
    name: '草莓圣诞限定',
    nameJa: 'いちごクリスマス',
    year: 2026,
    month: 11,
    category: '毛绒玩偶',
    banner: '11月/草莓圣诞限定/2.webp',
    sortOrder: 110,
    note: '本地导入：草莓圣诞限定。2 号为系列图。',
    items: [
      ['01', '1.webp', '圣诞限定 Tenori 毛绒玩偶', 'クリスマス限定 てのりぬいぐるみ', '熊哥', '熊哥,熊妹', '毛绒玩偶']
    ]
  },
  {
    id: 's-2026-11-pilot',
    name: '百乐 × 轻松熊 FRIXION 三色可擦笔',
    nameJa: 'フリクションボールスリム3C',
    year: 2026,
    month: 11,
    category: '文具',
    banner: '',
    sortOrder: 120,
    note: '本地导入：百乐联名三色可擦笔。',
    items: [
      ['01', '1.webp', '百乐 FRIXION BALL 3 Slim 三色可擦笔', 'フリクションボールスリム3C', '熊哥', '熊哥', '文具', 1320]
    ]
  },
  {
    id: 's-2026-09-maison',
    name: 'Maison de FLEUR × 轻松熊 第 7 弹联名',
    nameJa: 'Maison de FLEUR × RILAKKUMA',
    year: 2026,
    month: 9,
    category: '杂货',
    banner: '9月/Maison de FLEUR × 轻松熊 第 7 弹联名/5.webp',
    sortOrder: 130,
    note: '本地导入：Maison de FLEUR 第 7 弹联名。',
    items: [
      ['01', '1.webp', 'Maison de FLEUR 联名毛绒玩偶（5 款）', 'ぬいぐるみ', '熊哥', '熊哥,熊妹,茶小熊', '毛绒玩偶'],
      ['02', '2.webp', 'Maison de FLEUR 联名系列（包袋/杂货多款）', '雑貨ラインアップ', '熊哥', '熊哥,熊妹,茶小熊', '杂货']
    ]
  },
  {
    id: 's-2026-11-knit',
    name: '日本基础款针织',
    nameJa: 'BASIC RILAKKUMA ニットセレクション',
    year: 2026,
    month: 11,
    category: '杂货',
    banner: '11月/日本基础款针织/6.png',
    sortOrder: 140,
    note: '本地导入：BASIC RILAKKUMA 针织系列。6 号为系列图。',
    items: [
      ['01', '1.png', '6 孔多用途活页夹', 'マルチバインダー', '熊哥', '熊哥', '杂货', 3080],
      ['02', '2.png', '针织造型毛绒挂件（4 款）', 'ぶらさげぬいぐるみ', '熊哥', '熊哥,熊妹,茶小熊,鼻孔鸡', '挂件', 2420],
      ['03', '3.png', '针织毛绒玩偶（2 款）', 'ぬいぐるみ', '熊哥', '熊哥,熊妹', '毛绒玩偶', 2970],
      ['04a', '4.png', '毛毡贴纸（2 款）', 'フェルトシール', '熊哥', '熊哥,熊妹', '文具', 440],
      ['04b', '4.png', '针织平口袋（2 款）', 'ニットフラットポーチ', '熊哥', '熊哥', '杂货', 1980],
      ['04c', '4.png', '脸型小包', 'フェイスポーチ', '熊哥', '熊哥', '杂货', 2200],
      ['05', '5.png', '钩针玩偶钥匙扣（2 款）', 'あみぐるみキーホルダー', '熊哥', '熊哥,熊妹', '挂件', 1650],
      ['07a', '7.png', '针织包', 'ニットバッグ', '熊哥', '熊哥', '杂货', 2200],
      ['07b', '7.png', '托特包', 'トートバッグ', '熊哥', '熊哥', '杂货', 3080]
    ]
  }
];

const FOLDER_BY_ID = {
  's-2026-10-toy-photo': '10月/玩偶写真系列',
  's-2026-10-card-collection': '10月/角色大合集收藏卡片第三弹',
  's-2026-10-chiyoda': '10月/轻松熊 × 千代田区观光协会',
  's-2026-10-tokyo-station': '10月/东京站新店翻新纪念徽章',
  's-2026-10-eyewear': '10月/轻松熊 & 哇哇猫猫咪套装眼镜布',
  's-2026-10-store-manager': '10月/轻松熊店长系列',
  's-2026-10-mini-goods': '10月/迷你小物系列',
  's-2026-10-envelope': '10月/信封+贴纸',
  's-2026-11-stamp': '11月/印章市集：迷你浸透印章',
  's-2026-11-magnet': '11月/磁铁收藏系列膨膨立体冰箱贴',
  's-2026-11-strawberry': '11月/草莓圣诞限定',
  's-2026-11-pilot': '11月/百乐×轻松熊 FRIXION 三色可擦笔',
  's-2026-09-maison': '9月/Maison de FLEUR × 轻松熊 第 7 弹联名',
  's-2026-11-knit': '11月/日本基础款针织'
};

SERIES.forEach(function (series) {
  series.folder = FOLDER_BY_ID[series.id];
});

function copyImage(rel, slug, name) {
  if (!rel) return '';
  const src = path.join(SOURCE_ROOT, rel);
  if (!fs.existsSync(src)) {
    console.warn('[import-2026] 缺少图片：' + rel);
    return '';
  }
  const ext = path.extname(src).toLowerCase();
  const dir = path.join(UPLOADS, '2026', slug);
  fs.mkdirSync(dir, { recursive: true });
  const fileName = name + ext;
  fs.copyFileSync(src, path.join(dir, fileName));
  return '/uploads/2026/' + slug + '/' + fileName;
}

function preserveManual(existing, fallback) {
  if (
    existing &&
    existing.image &&
    existing.image.indexOf('/uploads/2026/') !== 0
  ) {
    return {
      image: existing.image,
      imageStatus: existing.imageStatus,
      imageType: existing.imageType,
      imageNote: existing.imageNote
    };
  }
  return fallback;
}

function runImport() {
  let seriesCount = 0;
  let itemCount = 0;

  SERIES.forEach(function (series) {
    const slug = series.id.replace(/^s-/, '');
    const oldSeries = db.getSeries(series.id);
    const banner = copyImage(series.banner, slug, 'banner');
    const oldBanner = preserveManual(
      { image: oldSeries && oldSeries.banner, imageStatus: 'series-banner' },
      { image: banner, imageStatus: banner ? 'series-banner' : 'placeholder' }
    );

    db.saveSeries({
      id: series.id,
      name: series.name,
      nameJa: series.nameJa,
      year: series.year,
      category: series.category,
      banner: oldBanner.image,
      note: series.note,
      sortOrder: series.sortOrder
    });
    seriesCount++;

    series.items.forEach(function (row, index) {
      const key = row[0];
      const file = row[1];
      const name = row[2];
      const nameJa = row[3];
      const character = row[4];
      const characters = row[5];
      const category = row[6];
      const priceJpy = row[7] || 0;
      const id = series.id.replace(/^s-/, 'item-') + '-' + key;
      const existing = db.getItem(id);
      const image = copyImage(series.folder + '/' + file, slug, key);
      const oldImage = preserveManual(existing, {
        image: image,
        imageStatus: image ? 'official_item' : 'placeholder',
        imageType: image ? 'single_item' : 'placeholder',
        imageNote: image ? '本地导入官方商品图' : '待补单品图'
      });

      db.saveItem({
        id: id,
        seriesId: series.id,
        name: name,
        nameJa: nameJa,
        itemNo: '',
        character: character,
        characters: characters || character,
        category: category,
        year: series.year,
        releaseMonth: series.month,
        releaseDay: '',
        priceJpy: priceJpy,
        image: oldImage.image,
        imageStatus: oldImage.imageStatus,
        imageType: oldImage.imageType,
        imageNote: oldImage.imageNote,
        sourceUrl: '',
        tags: ['2026', series.name, category],
        isPlaceholder: false,
        sortOrder: index
      });
      itemCount++;
    });
  });

  console.log(
    '[import-2026] 已导入 ' + seriesCount + ' 个系列 / ' + itemCount + ' 个单品'
  );
  return { series: seriesCount, items: itemCount };
}

if (require.main === module) {
  runImport();
}

module.exports = { runImport: runImport };
