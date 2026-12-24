// 本地企划分类建议：只返回候选、证据、置信度，不写数据库、不自动确认、不自动设父级。
// 规则以 San-X 官网分区为准：只有明确「テーマ」才算官方主题；只有グッズ情報则独立商品企划；
// 露营/甜点/户外等题材词本身不是联动，必须有外部品牌或明确联动词才进入 collab 候选。
const OWN_CHARACTERS = [
  'リラックマ',
  'コリラックマ',
  'キイロイトリ',
  'チャイロイコグマ',
  'すみっコぐらし',
  'すみっこぐらし',
  'San-X Universe',
  'サンエックスユニバース',
  'San-Xユニバース'
];

const SELF_CROSS_TERMS = [
  'すみっコぐらし',
  'すみっこぐらし',
  'San-X Universe',
  'サンエックスユニバース',
  'San-Xユニバース'
];

const EXTERNAL_PARTIES = [
  { name: '鬼滅の刃', aliases: ['鬼滅の刃'], tags: ['external_ip'] },
  { name: 'くら寿司', aliases: ['くら寿司', '無添くら寿司'], tags: ['brand', 'food_channel'] },
  { name: 'Coleman', aliases: ['Coleman', 'コールマン'], tags: ['brand'] },
  { name: 'Maison de FLEUR', aliases: ['Maison de FLEUR', 'メゾン ド フルール'], tags: ['brand'] },
  { name: 'SPINNS', aliases: ['SPINNS', 'スピンズ'], tags: ['brand'] },
  { name: 'Tabelog', aliases: ['Tabelog', '食べログ'], tags: ['food_channel'] }
];

const SECTION_PRIORITY = [
  'collaboration',
  'official_theme',
  'special_page',
  'event',
  'store',
  'goods_info',
  'advance_info',
  'blog',
  'unknown'
];

const SECTION_LABELS = {
  collaboration: '联动合作',
  official_theme: '官方主题',
  special_page: '特设页',
  event: '活动 / 宣传',
  store: '店铺限定 / 店铺博客',
  goods_info: '商品信息',
  advance_info: '先行情报',
  blog: '新闻 / 博客',
  unknown: '未知分区'
};

const SEQUEL_RE = /第\s*\d+\s*弾|Part\s*\d+|続編|新シリーズ/i;
const COLLAB_RE = /コラボ|コラボレーション|タイアップ/i;
const CAMPAIGN_RE = /キャンペーン|フェア|プレゼント|抽選会|抽選販売|イベント/i;
const STORE_RE = /ストア限定|店舗限定|限定販売|店頭限定/i;
const BASIC_RE = /BASIC|ベーシック|定番/i;
const THEME_RE = /テーマ/;
const GENERIC_TOKENS = [
  'テーマ',
  'グッズ',
  '商品',
  '情報',
  '新作',
  '限定',
  '販売',
  '発売',
  '予約',
  '特設',
  'ページ',
  'コラボ',
  'フェア',
  'キャンペーン',
  'イベント',
  'リラックマ',
  'San-X',
  'サンエックス',
  'グッズ情報',
  '商品情報'
];

function normalize(value) {
  return String(value || '').normalize('NFKC');
}

function collapse(value) {
  return normalize(value).replace(/\s+/g, ' ').trim();
}

function hasStandaloneCross(title) {
  return /[×✕✖]/.test(title) || /(^|[\s　])[xX]([\s　]|$)/.test(title);
}

function splitCsv(value) {
  return String(value || '')
    .split(',')
    .map(function (part) {
      return part.trim();
    })
    .filter(Boolean);
}

// 最长匹配优先 + 占用区间：避免「コリラックマ」同时命中「リラックマ」。
function findOwnCharacters(text) {
  const source = normalize(text);
  const names = OWN_CHARACTERS.slice().sort(function (a, b) {
    return b.length - a.length;
  });
  const occupied = [];
  const found = [];
  names.forEach(function (name) {
    let from = 0;
    while (from < source.length) {
      const index = source.indexOf(name, from);
      if (index < 0) break;
      let overlaps = false;
      for (let i = index; i < index + name.length; i += 1) {
        if (occupied[i]) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        found.push({ name: name, index: index });
        for (let i = index; i < index + name.length; i += 1) occupied[i] = true;
      }
      from = index + name.length;
    }
  });
  return found
    .sort(function (a, b) {
      return a.index - b.index;
    })
    .map(function (item) {
      return item.name;
    });
}

function rawSectionMap(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (key === 'thema') return 'official_theme';
  if (key === 'goods' || key === 'goodsinformation') return 'goods_info';
  if (key === 'event' || key === 'specialtravelingevent') return 'event';
  if (key === 'specialsite') return 'special_page';
  if (key === 'collaboration') return 'collaboration';
  if (key === 'rirakkumastore') return 'store';
  if (key === 'advanceinfo') return 'advance_info';
  if (key === 'secretstory') return 'blog';
  return '';
}

function urlSection(url) {
  const value = String(url || '');
  if (/\/ja\/special\//i.test(value)) return 'special_page';
  if (/\/ja\/store-blogs\//i.test(value)) return 'store';
  if (/\/ja\/blog\//i.test(value)) return 'blog';
  return '';
}

function primarySection(sections) {
  for (let i = 0; i < SECTION_PRIORITY.length; i += 1) {
    if (sections.indexOf(SECTION_PRIORITY[i]) >= 0) return SECTION_PRIORITY[i];
  }
  return 'unknown';
}

function evidence(type, text, value) {
  return { type: type, text: text, value: value || '' };
}

function candidate(kind, confidence, reason, items) {
  return {
    kind: kind,
    confidence: confidence,
    reason: reason,
    evidence: items || []
  };
}

function detectParties(source) {
  const parties = [];
  const tags = [];
  EXTERNAL_PARTIES.forEach(function (party) {
    const hit = party.aliases.some(function (alias) {
      return source.indexOf(alias) >= 0;
    });
    if (!hit) return;
    parties.push(party.name);
    party.tags.forEach(function (tag) {
      if (tags.indexOf(tag) < 0) tags.push(tag);
    });
  });
  return { parties: parties, tags: tags };
}

function hasSelfCrossTerm(source) {
  return SELF_CROSS_TERMS.some(function (term) {
    return source.indexOf(term) >= 0;
  });
}

function unverifiedParties(title, own, knownParties) {
  if (!hasStandaloneCross(title)) return [];
  const parts = normalize(title)
    .split(/[×✕✖]|(?:^|[\s　])[xX](?:[\s　]|$)/)
    .map(function (part) {
      return part
        .replace(/[【】\[\]（）()「」『』、,，.。!！?？:：\-—–]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    })
    .filter(Boolean);
  const out = [];
  parts.forEach(function (part) {
    let cleaned = part;
    own.concat(knownParties).forEach(function (name) {
      cleaned = cleaned.split(name).join(' ');
    });
    GENERIC_TOKENS.forEach(function (token) {
      cleaned = cleaned.split(token).join(' ');
    });
    cleaned
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .forEach(function (token) {
        if (token.length >= 2 && out.indexOf(token) < 0 && !/^\d+$/.test(token)) {
          out.push(token);
        }
      });
  });
  return out.slice(0, 3);
}

function sequelBase(title) {
  return normalize(title)
    .replace(SEQUEL_RE, ' ')
    .replace(/[（(].*?[）)]/g, ' ')
    .replace(/[【】\[\]「」『』]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function suggestParent(title, plans) {
  if (!Array.isArray(plans)) return null;
  const base = sequelBase(title);
  if (!base) return null;
  const matches = plans.filter(function (plan) {
    const names = [plan.name, plan.nameJa].filter(Boolean);
    return names.some(function (name) {
      const value = String(name);
      return value.indexOf(base) >= 0 || base.indexOf(value) >= 0;
    });
  });
  if (matches.length !== 1) return null;
  return {
    planId: matches[0].id,
    confidence: 65,
    reason: '续篇基础名唯一匹配「' + (matches[0].nameJa || matches[0].name) + '」，仅作建议'
  };
}

function classifyPlan(input) {
  const data = input || {};
  const title = collapse(data.title || data.titleJa || '');
  const body = collapse(data.text || data.description || '');
  const source = [title, body].filter(Boolean).join('\n');
  const rawSections = splitCsv(data.topicCategory || data.category || '');
  const sections = [];
  rawSections.forEach(function (raw) {
    const section = rawSectionMap(raw);
    if (section && sections.indexOf(section) < 0) sections.push(section);
  });
  const byUrl = urlSection(data.url || data.sourceUrl || '');
  const urlClass = byUrl || 'unknown';
  if (byUrl && sections.indexOf(byUrl) < 0) sections.push(byUrl);

  const own = findOwnCharacters(source);
  const selfCross = hasSelfCrossTerm(source) || own.length >= 2;
  const detected = detectParties(source);
  const knownParties = detected.parties;
  const collabTags = detected.tags.slice();
  if (selfCross && collabTags.indexOf('self_cross_character') < 0) {
    collabTags.push('self_cross_character');
  }
  const unknownParties = unverifiedParties(title, own, knownParties);
  const hasCross = hasStandaloneCross(title);
  const hasCollabWord = COLLAB_RE.test(source);
  const hasTheme =
    sections.indexOf('official_theme') >= 0 || THEME_RE.test(title) || data.hasThemePage === true;
  const hasGoodsInfo = data.hasGoodsInfo === true || sections.indexOf('goods_info') >= 0;
  const hasCandidates = data.hasCandidates === true;
  const hasEvent = sections.indexOf('event') >= 0;
  const hasStore = sections.indexOf('store') >= 0;
  const hasSpecial = sections.indexOf('special_page') >= 0;
  const hasCollabSection = sections.indexOf('collaboration') >= 0;

  const sectionEvidence = [];
  rawSections.forEach(function (raw) {
    const mapped = rawSectionMap(raw);
    sectionEvidence.push(
      evidence('section', '官网分区：' + raw + (mapped ? ' → ' + SECTION_LABELS[mapped] : ''), raw)
    );
  });
  if (byUrl) {
    sectionEvidence.push(evidence('url', 'URL 形态：' + SECTION_LABELS[byUrl], byUrl));
  }

  const candidates = [];
  const add = function (item) {
    const existing = candidates.find(function (c) {
      return c.kind === item.kind;
    });
    if (existing) {
      if (item.confidence > existing.confidence) {
        existing.confidence = item.confidence;
        existing.reason = item.reason;
        existing.evidence = item.evidence;
      }
      return;
    }
    candidates.push(item);
  };

  // 联动：从硬到软。只有明确外部品牌/联动词/联动分区才给高置信度。
  const collabEvidence = [];
  if (knownParties.length) {
    collabEvidence.push(evidence('party', '识别到外部合作方：' + knownParties.join('、'), knownParties.join(',')));
  }
  if (hasCollabWord) {
    collabEvidence.push(evidence('keyword', '出现「コラボ / コラボレーション / タイアップ」', 'collab'));
  }
  if (hasCross) {
    collabEvidence.push(evidence('keyword', '标题出现「×」分隔', 'cross'));
  }
  if (hasCollabSection) {
    collabEvidence.push(evidence('section', '官网分类含 Collaboration', 'Collaboration'));
  }
  if (knownParties.length && (hasCollabWord || hasCross)) {
    add(candidate('collab', 92, '已知外部合作方 + 联动信号：' + knownParties.join('、'), collabEvidence));
  } else if (hasCollabWord) {
    add(
      candidate(
        'collab',
        90,
        knownParties.length
          ? '明确联动词，合作方：' + knownParties.join('、')
          : '明确联动词；合作方未识别，需人工确认',
        collabEvidence
      )
    );
  } else if (hasCollabSection) {
    add(
      candidate(
        'collab',
        knownParties.length ? 92 : 80,
        knownParties.length
          ? '官网 Collaboration 分区，合作方：' + knownParties.join('、')
          : '官网 Collaboration 分区；合作方待确认',
        collabEvidence
      )
    );
  } else if (knownParties.length && hasSpecial) {
    add(candidate('collab', 78, '特设页出现已知外部合作方：' + knownParties.join('、'), collabEvidence));
  } else if (hasCross && own.length && unknownParties.length) {
    add(
      candidate(
        'collab',
        58,
        '标题出现「×」，但合作方未确认：' + unknownParties.join('、'),
        collabEvidence.concat([evidence('warning', '未知合作方只作疑似联动，不自动归类', unknownParties.join(','))])
      )
    );
  } else if (hasSpecial && !hasCollabWord) {
    add(
      candidate(
        'collab',
        60,
        '特设页但没有明确联动词或合作方，可能是联动也可能是普通特设，需人工确认',
        collabEvidence.length ? collabEvidence : [evidence('section', '官网分类含 SpecialSite', 'SpecialSite')]
      )
    );
  }

  // 自家跨角色：多角色同框、且没有外部合作方时才是 cross_character；有外部方时只作候选。
  if (own.length >= 2 || (selfCross && knownParties.length === 0 && own.length >= 1)) {
    add(
      candidate(
        'cross_character',
        knownParties.length ? 75 : 90,
        '同一官方体系多角色 / 跨角色合集：' + own.join(' / '),
        [evidence('characters', '识别到自家角色：' + own.join('、'), own.join(','))]
      )
    );
  } else if (selfCross && own.length === 1) {
    add(
      candidate('cross_character', 78, '出现跨角色合集词：' + own[0], [
        evidence('characters', '跨角色合集词：' + own[0], own[0])
      ])
    );
  }

  if (hasTheme) {
    add(
      candidate('official_theme', 88, '官网明确标注「テーマ」或来自主题分区', [
        evidence('section', '官网明确「テーマ」主题', 'Thema')
      ])
    );
  }
  if (SEQUEL_RE.test(title + ' ' + body)) {
    add(
      candidate('sequel', 86, '出现「第N弾 / Part N / 続編 / 新シリーズ」续篇信号', [
        evidence('keyword', '续篇关键词', 'Part / 第N弾')
      ])
    );
  }
  if (hasStore || STORE_RE.test(source)) {
    add(
      candidate('store_limited', 86, '出现店铺限定 / 限定贩卖 / 店铺博客信号', [
        evidence('section', '店铺限定或店铺分区', 'store')
      ])
    );
  }
  if (BASIC_RE.test(source)) {
    add(candidate('basic', 86, '出现 BASIC / ベーシック / 定番基础常驻信号', [
      evidence('keyword', '基础常驻关键词', 'BASIC')
    ]));
  }
  if (hasEvent || CAMPAIGN_RE.test(source)) {
    add(
      candidate('campaign', 85, '出现活动 / 宣传 / 抽选 / 赠品企划信号', [
        evidence('section', '活动或宣传分区', 'Event')
      ])
    );
  }
  if (hasGoodsInfo) {
    add(candidate('product_line', 72, '官方 Goods Info 独立商品列表，没有主题页证据', [
      evidence('section', '官方商品信息分区', 'GoodsInformation')
    ]));
  } else if (hasCandidates) {
    add(candidate('product_line', 55, '专题页解析到商品条目，但没有官方 Goods Info 分区证据', [
      evidence('parse', '页面解析到商品条目', 'candidates')
    ]));
  }

  // 题材词不是联动：只有出现露营/甜点/户外等词且没有任何联动证据时，留一条反向证据。
  const motif = /キャンプ|キャンピング|アウトドア|ピクニック|スイーツ|デザート|カフェ|パンケーキ/i.test(source);
  const motifEvidence = [];
  if (motif && !hasCollabWord && !knownParties.length && !hasCollabSection) {
    motifEvidence.push(
      evidence('negative', '仅为题材词（露营/甜点/户外等），未识别到外部品牌，不作为合作企划', 'motif')
    );
  }

  const sorted = candidates.slice().sort(function (a, b) {
    return b.confidence - a.confidence;
  });
  const fallback = [
    candidate('product_line', 35, '没有明确主题/联动/续篇证据，可能是独立商品企划'),
    candidate('official_theme', 30, '也可能属于某个官网主题，需人工核对主题页'),
    candidate('undecided', 25, '证据不足，暂不归类')
  ];
  // 始终给人工 2–3 个候选；已命中的候选优先，不足时补兜底候选。
  const pool = sorted.slice();
  fallback.forEach(function (item) {
    if (
      pool.length < 3 &&
      !pool.some(function (existing) {
        return existing.kind === item.kind;
      })
    ) {
      pool.push(item);
    }
  });
  const alternatives = pool.slice(0, 3);

  let kind = sorted.length ? sorted[0].kind : 'undecided';
  let confidence = sorted.length ? sorted[0].confidence : 0;
  let reason = sorted.length
    ? sorted[0].reason
    : '没有命中明确的官网主题、联动、续篇、活动或商品线证据，已进入待判定';
  let ambiguous = false;

  if (!sorted.length) {
    kind = 'undecided';
    confidence = 0;
  } else {
    const top = sorted[0];
    const second = sorted[1];
    if (top.confidence < 70) {
      kind = 'undecided';
      confidence = Math.min(60, top.confidence);
      reason = '最高候选置信度低于 70，不能自动确定：' + top.kind + '(' + top.confidence + ')';
      ambiguous = true;
    } else if (second && top.confidence - second.confidence < 10 && top.confidence < 85) {
      kind = 'undecided';
      confidence = Math.min(60, top.confidence);
      reason =
        '多个信号接近，不能自动确定：' +
        alternatives
          .map(function (item) {
            return item.kind + '(' + item.confidence + ')';
          })
          .join(' / ');
      ambiguous = true;
    }
  }

  const parentSuggestion = kind === 'sequel' ? suggestParent(title, data.plans) : null;
  const evidenceList = [];
  alternatives.forEach(function (item) {
    (item.evidence || []).forEach(function (item) {
      if (
        !evidenceList.some(function (existing) {
          return existing.type === item.type && existing.text === item.text;
        })
      ) {
        evidenceList.push(item);
      }
    });
  });
  sectionEvidence.forEach(function (item) {
    if (
      !evidenceList.some(function (existing) {
        return existing.type === item.type && existing.text === item.text;
      })
    ) {
      evidenceList.push(item);
    }
  });
  motifEvidence.forEach(function (item) {
    evidenceList.push(item);
  });

  return {
    kind: kind,
    confidence: confidence,
    reason: reason,
    ambiguous: ambiguous,
    character: own.join(','),
    characters: own,
    sourceSection: primarySection(sections),
    sections: sections,
    rawSections: rawSections,
    urlClass: urlClass,
    collabTags: collabTags.filter(function (tag) {
      return ['external_ip', 'brand', 'food_channel', 'self_cross_character'].indexOf(tag) >= 0;
    }),
    collabParties: knownParties,
    alternatives: alternatives.map(function (item) {
      return {
        kind: item.kind,
        confidence: item.confidence,
        reason: item.reason,
        evidence: item.evidence || []
      };
    }),
    evidence: evidenceList,
    parentSuggestion: parentSuggestion,
    signals: {
      ownCharacters: own,
      knownParties: knownParties,
      unverifiedParties: unknownParties,
      sequelBase: sequelBase(title),
      keywords: [
        hasCollabWord ? 'collab' : '',
        hasCross ? 'cross' : '',
        hasTheme ? 'theme' : '',
        SEQUEL_RE.test(title + ' ' + body) ? 'sequel' : '',
        hasStore ? 'store' : '',
        BASIC_RE.test(source) ? 'basic' : '',
        hasEvent ? 'event' : '',
        hasGoodsInfo ? 'goods' : ''
      ].filter(Boolean)
    }
  };
}

module.exports = {
  classifyPlan: classifyPlan,
  ownCharacters: function (text) {
    return findOwnCharacters(text);
  }
};
