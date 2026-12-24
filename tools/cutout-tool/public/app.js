(function () {
  'use strict';

  const MAX_FILE = 30 * 1024 * 1024;
  const SESSION_KEY = 'mwjCutoutSessionId';

  const state = {
    sessionId: null,
    image: null,
    mode: 'auto',
    candidates: [],
    items: [],
    selected: new Set(),
    warning: '',
    fallback: false,
    filteredList: [],
    canUndoMerge: false,
    mergeUndoCount: 0,
    busy: false,
    exporting: false,
    drawing: false,
    drag: null,
    progressTimer: null,
    startedAt: 0,
    backendCharacters: [],
    backendCategories: [],
    backendNamePrefixes: [],
    fetchedImages: [],
    fetchingPage: false,
    meta: {
      characterMode: 'per-item',
      uniformCharacter: '',
      categoryMode: 'per-item',
      uniformCategory: '',
      namePrefix: '',
      uniformNameSuffix: '',
      uniformPrice: '',
      items: {}
    }
  };

  function byId(id) {
    return document.getElementById(id);
  }

  const els = {
    errorNotice: byId('errorNotice'),
    uploadPanel: byId('uploadPanel'),
    progressPanel: byId('progressPanel'),
    resultsPanel: byId('resultsPanel'),
    dropzone: byId('dropzone'),
    fileInput: byId('fileInput'),
    pageUrlInput: byId('pageUrlInput'),
    fetchPageBtn: byId('fetchPageBtn'),
    fetchPageStatus: byId('fetchPageStatus'),
    fetchedGrid: byId('fetchedGrid'),
    progressText: byId('progressText'),
    progressBar: byId('progressBar'),
    progressHint: byId('progressHint'),
    resultsSummary: byId('resultsSummary'),
    notice: byId('notice'),
    filteredDetails: byId('filteredDetails'),
    exportResult: byId('exportResult'),
    imageWrap: byId('imageWrap'),
    sourceImg: byId('sourceImg'),
    overlay: byId('overlay'),
    drawBox: byId('drawBox'),
    imageHint: byId('imageHint'),
    tileGrid: byId('tileGrid'),
    selectAllBtn: byId('selectAllBtn'),
    selectNoneBtn: byId('selectNoneBtn'),
    manualBtn: byId('manualBtn'),
    mergeBtn: byId('mergeBtn'),
    unmergeBtn: byId('unmergeBtn'),
    resetBtn: byId('resetBtn'),
    exportBtn: byId('exportBtn'),
    backendMetaStatus: byId('backendMetaStatus'),
    uniformCharacterField: byId('uniformCharacterField'),
    uniformCharacter: byId('uniformCharacter'),
    uniformCategoryField: byId('uniformCategoryField'),
    uniformCategory: byId('uniformCategory'),
    namePrefixSelect: byId('namePrefixSelect'),
    namePrefix: byId('namePrefix'),
    namePrefixHint: byId('namePrefixHint'),
    uniformNameSuffix: byId('uniformNameSuffix'),
    uniformPrice: byId('uniformPrice'),
    ocrHint: byId('ocrHint')
  };

  // ---------- basics ----------

  function showPanel(name) {
    els.uploadPanel.classList.toggle('hidden', name !== 'idle');
    els.progressPanel.classList.toggle('hidden', name !== 'progress');
    els.resultsPanel.classList.toggle('hidden', name !== 'results');
  }

  function setError(message) {
    els.errorNotice.textContent = message;
    els.errorNotice.classList.remove('hidden');
  }

  function clearError() {
    els.errorNotice.textContent = '';
    els.errorNotice.classList.add('hidden');
  }

  function setNotice(text) {
    els.notice.textContent = text || '';
    els.notice.classList.toggle('hidden', !text);
  }

  function validateFile(file) {
    if (!file) return '没有选择图片文件';
    if (!/^image\/(jpeg|png|webp)$/.test(file.type || '') && !/\.(jpe?g|png|webp)$/i.test(file.name || '')) {
      return '只支持 JPG / PNG / WebP 图片';
    }
    if (file.size > MAX_FILE) return '图片超过 30MB，请压缩后再试';
    return '';
  }

  // ---------- upload + analyze ----------

  function startAnalyzingUi() {
    els.progressBar.classList.add('indeterminate');
    els.progressText.textContent = 'AI 正在识别商品文字、角色并抠除背景…';
    state.startedAt = Date.now();
    updateElapsed();
    state.progressTimer = setInterval(updateElapsed, 1000);
  }

  function updateElapsed() {
    const seconds = Math.max(1, Math.round((Date.now() - state.startedAt) / 1000));
    els.progressHint.textContent = '正在处理，已用 ' + seconds + ' 秒；商品较多时会稍慢，请稍候';
  }

  function stopAnalyzingUi() {
    if (state.progressTimer) {
      clearInterval(state.progressTimer);
      state.progressTimer = null;
    }
    els.progressBar.classList.remove('indeterminate');
  }

  // ---------- webpage content images ----------

  function renderFetchedImages() {
    if (!els.fetchedGrid) return;
    els.fetchedGrid.textContent = '';
    if (!state.fetchedImages.length) {
      els.fetchedGrid.classList.add('hidden');
      return;
    }
    state.fetchedImages.forEach(function (img) {
      const card = document.createElement('div');
      card.className = 'fetched-card';
      card.draggable = true;
      card.title = '拖到下方抠图框即可开始识别抠图';

      const pic = document.createElement('img');
      pic.src = img.url;
      pic.alt = img.name || '网页内容图片';
      pic.draggable = false;
      pic.loading = 'lazy';

      const size = document.createElement('span');
      size.className = 'fetched-size';
      size.textContent = (img.width || 0) + '×' + (img.height || 0);

      card.appendChild(pic);
      card.appendChild(size);
      card.addEventListener('dragstart', function (e) {
        if (!e.dataTransfer) return;
        const absUrl = new URL(img.url, window.location.href).href;
        e.dataTransfer.setData('application/x-mwj-page-image', img.id);
        // 同时写入标准 URL 数据，拖到后台「新建系列 → 系列海报」上传区时可直接读取上传。
        e.dataTransfer.setData('text/uri-list', absUrl);
        e.dataTransfer.setData('text/plain', absUrl);
        e.dataTransfer.setData('text/html', '<img src="' + absUrl + '" alt="">');
        e.dataTransfer.effectAllowed = 'copy';
        card.classList.add('dragging');
      });
      card.addEventListener('dragend', function () {
        card.classList.remove('dragging');
      });
      els.fetchedGrid.appendChild(card);
    });
    els.fetchedGrid.classList.remove('hidden');
  }

  async function fetchPageImages() {
    if (!els.pageUrlInput || state.fetchingPage) return;
    const rawUrl = els.pageUrlInput.value.trim();
    if (!rawUrl) {
      setError('请先粘贴商品网页地址');
      return;
    }
    clearError();
    state.fetchingPage = true;
    state.fetchedImages = [];
    renderFetchedImages();
    els.fetchPageBtn.disabled = true;
    els.fetchPageStatus.textContent = '正在抓取网页图片（返回页面里的全部图片）…';
    try {
      const res = await fetch('/api/page-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: rawUrl })
      });
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || !data.ok) throw new Error((data && data.error) || '抓取网页图片失败');
      state.fetchedImages = Array.isArray(data.images) ? data.images : [];
      renderFetchedImages();
      const skipped = Number(data.filteredCount) || 0;
      els.fetchPageStatus.textContent = state.fetchedImages.length
        ? '找到 ' + state.fetchedImages.length + ' 张图片' +
          (skipped > 0 ? '（另有 ' + skipped + ' 张重复或无法读取）' : '') +
          '，把图片拖到下方抠图框即可开始识别'
        : '没有找到可读取的图片';
    } catch (err) {
      els.fetchPageStatus.textContent = '';
      renderFetchedImages();
      setError((err && err.message) || '抓取网页图片失败，请检查网址后重试');
    } finally {
      state.fetchingPage = false;
      els.fetchPageBtn.disabled = false;
    }
  }

  function handleDroppedPageImage(id) {
    const meta = state.fetchedImages.find(function (img) {
      return img.id === id;
    });
    if (!meta) {
      setError('这张网页图片已失效，请重新抓取');
      return;
    }
    els.fetchPageStatus.textContent = '正在读取图片…';
    fetch(meta.url)
      .then(function (res) {
        if (!res.ok) throw new Error('图片读取失败');
        return res.blob();
      })
      .then(function (blob) {
        const type = /^image\/(jpeg|png|webp)$/.test(blob.type || '') ? blob.type : 'image/png';
        const ext = type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : 'png';
        let name = meta.name || 'page-image';
        if (!/\.[a-z0-9]+$/i.test(name)) name += '.' + ext;
        els.fetchPageStatus.textContent = '';
        handleFile(new File([blob], name, { type: type }));
      })
      .catch(function () {
        els.fetchPageStatus.textContent = '';
        setError('网页图片读取失败，请重新抓取后再拖入');
      });
  }

  function handleFile(file) {
    const problem = validateFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    clearError();
    els.exportResult.classList.add('hidden');
    setNotice('');
    state.busy = true;
    showPanel('progress');
    els.progressText.textContent = '正在上传图片…';
    els.progressBar.classList.remove('indeterminate');
    els.progressBar.style.width = '0%';
    els.progressHint.textContent = '上传完成后会自动检测、识别并抠图，通常需要几秒到十几秒';

    const xhr = new XMLHttpRequest();
    xhr.open(
      'POST',
      '/api/analyze?filename=' + encodeURIComponent(file.name || 'image') +
        '&mode=' + encodeURIComponent(state.mode === 'manual' ? 'manual' : 'auto')
    );
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable && e.total) {
        els.progressBar.style.width = Math.round((e.loaded / e.total) * 100) + '%';
      }
    };
    xhr.upload.onload = function () {
      startAnalyzingUi();
    };
    xhr.onload = function () {
      stopAnalyzingUi();
      if (xhr.status >= 200 && xhr.status < 300) {
        let data = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch (err) {
          data = null;
        }
        if (data && data.ok) {
          applySession(data);
          return;
        }
        state.busy = false;
        showPanel('idle');
        setError((data && data.error) || '处理失败，请重试');
        return;
      }
      let message = '处理失败，请重试';
      try {
        const data = JSON.parse(xhr.responseText);
        if (data.error) message = data.error;
      } catch (err) {
        // 保持默认提示。
      }
      state.busy = false;
      showPanel('idle');
      setError(message);
    };
    xhr.onerror = function () {
      stopAnalyzingUi();
      state.busy = false;
      showPanel('idle');
      setError('连接已断开，请确认抠图工具仍在运行');
    };
    xhr.send(file);
  }

  function findBackendNamePrefix(value) {
    const target = String(value || '').trim().toLowerCase();
    if (!target) return null;
    return state.backendNamePrefixes.find(function (entry) {
      return String(entry.name || '').trim().toLowerCase() === target;
    }) || null;
  }

  function renderNamePrefixHint() {
    const value = String(state.meta.namePrefix || '').trim();
    els.namePrefixHint.classList.remove('warn');
    if (!value) {
      els.namePrefixHint.textContent = state.backendNamePrefixes.length
        ? '可选择后台配置的前缀选项，或选「自定义前缀」手动填写。'
        : '后台暂无名称前缀选项；可先在后台「类型管理」里添加，或使用自定义前缀。';
      return;
    }
    const matched = findBackendNamePrefix(value);
    if (matched) {
      els.namePrefixHint.textContent = matched.category
        ? '导入后台时将自动归入类型：' + matched.category
        : '该前缀在后台未关联类型，导入后需手动选择类型。';
      if (!matched.category) els.namePrefixHint.classList.add('warn');
    } else {
      els.namePrefixHint.textContent = '自定义前缀未关联后台类型，导入后需手动选择类型。';
      els.namePrefixHint.classList.add('warn');
    }
  }

  function syncNamePrefixUi(value) {
    const raw = value == null ? state.meta.namePrefix : String(value);
    const trimmed = String(raw || '').trim();
    const matched = findBackendNamePrefix(trimmed);
    const selectValue = matched ? matched.name : trimmed ? '__custom__' : '';
    els.namePrefixSelect.value = selectValue;
    if (selectValue === '__custom__') {
      els.namePrefix.classList.remove('hidden');
      els.namePrefix.value = trimmed;
    } else {
      els.namePrefix.classList.add('hidden');
      els.namePrefix.value = '';
    }
    if (matched) state.meta.namePrefix = matched.name;
    renderNamePrefixHint();
  }

  function fillNamePrefixOptions() {
    const select = els.namePrefixSelect;
    select.textContent = '';
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = '不填写（稍后后台补）';
    select.appendChild(empty);
    const groupMap = {};
    state.backendNamePrefixes.forEach(function (entry) {
      const category = entry.category || '未分类';
      if (!groupMap[category]) {
        const group = document.createElement('optgroup');
        group.label = '类型：' + category;
        groupMap[category] = group;
        select.appendChild(group);
      }
      const option = document.createElement('option');
      option.value = entry.name;
      option.textContent = entry.name;
      groupMap[category].appendChild(option);
    });
    const custom = document.createElement('option');
    custom.value = '__custom__';
    custom.textContent = '自定义前缀…';
    select.appendChild(custom);
    syncNamePrefixUi(state.meta.namePrefix);
  }

  function applyAutoMeta(data) {
    const items = data.items || [];
    const count = function (getter) {
      return items.filter(function (item) {
        return !!getter(item);
      }).length;
    };
    const names = count(function (item) {
      return item.name;
    });
    const prices = count(function (item) {
      return item.priceJpy;
    });
    const characters = count(function (item) {
      return item.character;
    });
    const categories = count(function (item) {
      return item.category;
    });
    const parts = [];
    if (names) parts.push(names + ' 个名称');
    if (prices) parts.push(prices + ' 个日元');
    if (characters) parts.push(characters + ' 个角色');
    if (categories) parts.push(categories + ' 个类型');
    if (data.mergedCount) parts.push('已合并 ' + data.mergedCount + ' 个邻近拆分框');
    if (data.filteredCount) parts.push('已过滤 ' + data.filteredCount + ' 个疑似图标/装饰');
    const ocr = data.ocr;
    if (state.mode === 'manual') {
      const activeCount = state.candidates.filter(function (candidate) {
        return candidate.active;
      }).length;
      parts.unshift(
        '手动框选模式：检测到 ' + state.candidates.length + ' 个候选框，已选中 ' + activeCount + ' 个生成卡片'
      );
    }
    if (parts.length) {
      els.ocrHint.textContent = 'AI 自动识别：' + parts.join('，') + '（结果均为草稿，可在下方逐张修改）';
      els.ocrHint.classList.remove('hidden');
    } else if (ocr && ocr.ok === false) {
      els.ocrHint.textContent = '图片文字识别暂不可用，名称、日元、角色与类型请在下方手动填写。';
      els.ocrHint.classList.remove('hidden');
    } else if (ocr && ocr.ok) {
      els.ocrHint.textContent = '未识别到商品名称或价格，请在下方逐张补充（可随时修改）。';
      els.ocrHint.classList.remove('hidden');
    } else {
      els.ocrHint.textContent = '';
      els.ocrHint.classList.add('hidden');
    }
  }

  function applySession(data) {
    stopAnalyzingUi();
    state.sessionId = data.sessionId;
    state.image = data.image;
    els.sourceImg.src = data.image.url;
    state.mode = data.mode === 'manual' ? 'manual' : 'auto';
    const modeRadio = document.querySelector('input[name="workMode"][value="' + state.mode + '"]');
    if (modeRadio) modeRadio.checked = true;
    state.candidates = Array.isArray(data.candidates) ? data.candidates : [];
    state.items = data.items || [];
    state.meta.items = {};
    state.selected = new Set();
    state.items.forEach(function (item) {
      state.meta.items[item.id] = {
        suffix: item.name || '',
        nameJa: '',
        priceJpy: item.priceJpy === null || item.priceJpy === undefined || item.priceJpy === ''
          ? ''
          : String(item.priceJpy),
        character: item.character || '',
        category: item.category || ''
      };
      if (!item.error && item.defaultSelected !== false) state.selected.add(item.id);
    });
    state.filteredList = Array.isArray(data.filteredList) ? data.filteredList : [];
    state.canUndoMerge = !!data.canUndoMerge;
    state.mergeUndoCount = Number(data.mergeUndoCount) || 0;
    applyAutoMeta(data);
    state.warning = data.warning || '';
    state.fallback = !!data.fallback;
    state.busy = false;
    state.exporting = false;
    sessionStorage.setItem(SESSION_KEY, data.sessionId);
    els.exportResult.classList.add('hidden');
    exitDrawingUi();
    renderResults();
    showPanel('results');
  }

  // ---------- results ----------

  function renderResults() {
    const items = state.items;
    const selectedCount = state.selected.size;
    const failed = items.filter(function (item) {
      return !!item.error;
    }).length;
    const warned = items.filter(function (item) {
      return !!item.warning && !item.error;
    }).length;

    let summary;
    if (state.mode === 'manual') {
      const activeCandidates = state.candidates.filter(function (candidate) {
        return candidate.active;
      }).length;
      summary =
        '检测到 ' + state.candidates.length + ' 个候选框，已选中 ' + activeCandidates +
        ' 个生成 ' + items.length + ' 张卡片，待导出 ' + selectedCount + ' 个';
    } else {
      summary = '检测到 ' + items.length + ' 个商品，已选择 ' + selectedCount + ' 个';
    }
    if (warned) summary += ' · ' + warned + ' 个有抠图提示';
    if (failed) summary += ' · ' + failed + ' 个抠图失败';
    els.resultsSummary.textContent = summary;

    setNotice(state.warning ? state.warning + '。可以点「手动补框」逐件框选商品。' : '');
    renderFilteredDetails();
    if (!state.drawing) els.imageHint.textContent = defaultImageHint();

    renderOverlay();
    renderTiles();
    updateExportBar();
    updateMergeButton();
  }

  function defaultImageHint() {
    return state.mode === 'manual'
      ? '手动框选模式：点击候选框才会在右侧生成商品卡片；选中 2 个以上候选框后可点「合并区块」，合并错了可点「撤销合并」恢复'
      : '带编号的框是识别到的区域，点击右侧方块勾选要导出的商品';
  }

  function renderFilteredDetails() {
    const details = els.filteredDetails;
    if (!details) return;
    details.textContent = '';
    if (!state.filteredList.length) {
      details.classList.add('hidden');
      return;
    }
    const summary = document.createElement('summary');
    summary.textContent = '查看已过滤区域明细（' + state.filteredList.length + ' 个）';
    details.appendChild(summary);
    const list = document.createElement('ul');
    state.filteredList.forEach(function (entry) {
      const li = document.createElement('li');
      const reason = entry.reason || '疑似图标/装饰';
      const note = reason.indexOf('文本信息区块') === 0 ? '（仅用于表单 OCR 回填，不生成商品）' : '';
      li.textContent =
        '区域 ' + entry.index + '：' + reason + note +
        '（x=' + entry.x + ', y=' + entry.y + ', ' + entry.w + '×' + entry.h + '）';
      list.appendChild(li);
    });
    details.appendChild(list);
    details.classList.remove('hidden');
  }

  function renderOverlay() {
    els.overlay.textContent = '';
    if (!state.image) return;
    const width = state.image.width;
    const height = state.image.height;
    if (state.mode === 'manual') {
      els.overlay.classList.add('manual');
      state.candidates.forEach(function (candidate) {
        const box = document.createElement('div');
        box.className = 'region-box candidate';
        const activeItem = candidate.itemId
          ? state.items.find(function (item) {
              return item.id === candidate.itemId;
            })
          : null;
        if (candidate.active) box.classList.add('selected');
        if (candidate.merged) box.classList.add('merged');
        if (activeItem && activeItem.error) box.classList.add('failed');
        box.style.left = (candidate.x / width) * 100 + '%';
        box.style.top = (candidate.y / height) * 100 + '%';
        box.style.width = (candidate.w / width) * 100 + '%';
        box.style.height = (candidate.h / height) * 100 + '%';
        box.title = candidate.active
          ? '已选中：点击取消该候选框卡片'
          : '点击选中该候选框并生成右侧商品卡片';
        const num = document.createElement('span');
        num.className = 'region-num';
        num.textContent = String(candidate.seq);
        box.appendChild(num);
        const toggle = document.createElement('span');
        toggle.className = 'region-toggle';
        toggle.textContent = candidate.active ? '✓' : '+';
        box.appendChild(toggle);
        box.addEventListener('click', function (e) {
          e.stopPropagation();
          toggleCandidate(candidate.id);
        });
        els.overlay.appendChild(box);
      });
      return;
    }
    els.overlay.classList.remove('manual');
    state.items.forEach(function (item) {
      const box = document.createElement('div');
      box.className = 'region-box';
      if (state.selected.has(item.id)) box.classList.add('selected');
      if (item.fallback) box.classList.add('fallback');
      if (item.error) box.classList.add('failed');
      box.style.left = (item.x / width) * 100 + '%';
      box.style.top = (item.y / height) * 100 + '%';
      box.style.width = (item.w / width) * 100 + '%';
      box.style.height = (item.h / height) * 100 + '%';
      const num = document.createElement('span');
      num.className = 'region-num';
      num.textContent = String(item.seq);
      box.appendChild(num);
      els.overlay.appendChild(box);
    });
  }

  function metaFromItem(item) {
    return {
      suffix: item.name || '',
      nameJa: '',
      priceJpy: item.priceJpy === null || item.priceJpy === undefined || item.priceJpy === ''
        ? ''
        : String(item.priceJpy),
      character: item.character || '',
      category: item.category || ''
    };
  }

  function applyItemsPayload(data, options) {
    const opts = options || {};
    const nextItems = Array.isArray(data.items) ? data.items : state.items;
    const removed = new Set(
      (data.removedItemIds || opts.removedItemIds || []).map(String)
    );
    const present = new Set(
      nextItems.map(function (item) {
        return item.id;
      })
    );
    removed.forEach(function (id) {
      delete state.meta.items[id];
      state.selected.delete(id);
    });
    Object.keys(state.meta.items).forEach(function (id) {
      if (!present.has(id)) delete state.meta.items[id];
    });
    Array.from(state.selected).forEach(function (id) {
      if (!present.has(id)) state.selected.delete(id);
    });
    const added = new Set(
      (opts.newItemIds || data.addedItemIds || []).map(String)
    );
    nextItems.forEach(function (item) {
      if (!state.meta.items[item.id] || added.has(item.id)) {
        state.meta.items[item.id] = metaFromItem(item);
      }
      if (added.has(item.id) && !item.error) state.selected.add(item.id);
    });
    state.items = nextItems;
    if (Array.isArray(data.candidates)) state.candidates = data.candidates;
    if (Object.prototype.hasOwnProperty.call(data, 'canUndoMerge')) {
      state.canUndoMerge = !!data.canUndoMerge;
    }
    if (Object.prototype.hasOwnProperty.call(data, 'mergeUndoCount')) {
      state.mergeUndoCount = Number(data.mergeUndoCount) || 0;
    }
    renderResults();
  }

  function updateMergeButton() {
    if (els.mergeBtn) {
      const manual = state.mode === 'manual';
      els.mergeBtn.classList.toggle('hidden', !manual);
      const active = state.candidates.filter(function (candidate) {
        return candidate.active && candidate.itemId;
      }).length;
      els.mergeBtn.textContent = '合并区块' + (active ? '（' + active + '）' : '');
      els.mergeBtn.disabled = state.busy || active < 2;
    }
    if (els.unmergeBtn) {
      const manual = state.mode === 'manual';
      els.unmergeBtn.classList.toggle('hidden', !manual);
      els.unmergeBtn.textContent =
        '撤销合并' + (state.mergeUndoCount > 0 ? '（' + state.mergeUndoCount + '）' : '');
      els.unmergeBtn.disabled = state.busy || state.drawing || !state.canUndoMerge;
    }
  }

  async function toggleCandidate(candidateId) {
    if (!state.sessionId || state.busy || state.drawing) return;
    const candidate = state.candidates.find(function (entry) {
      return entry.id === candidateId;
    });
    if (!candidate) return;
    state.busy = true;
    updateMergeButton();
    try {
      const action = candidate.active ? 'deactivate' : 'activate';
      const res = await fetch(
        '/api/sessions/' + encodeURIComponent(state.sessionId) + '/' + action,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [candidate.id] })
        }
      );
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || (candidate.active ? '取消卡片失败' : '生成卡片失败'));
      }
      applyItemsPayload(data, {
        newItemIds: data.addedItemIds || []
      });
      clearError();
    } catch (err) {
      setError(err.message || '操作失败，请重试');
    } finally {
      finishBusy();
    }
  }

  async function mergeActiveCandidates() {
    if (!state.sessionId || state.mode !== 'manual' || state.busy || state.drawing) return;
    const active = state.candidates.filter(function (candidate) {
      return candidate.active && candidate.itemId;
    });
    if (active.length < 2) {
      setError('请先点击选中至少两个候选框，再执行合并区块');
      return;
    }
    state.busy = true;
    updateMergeButton();
    try {
      const res = await fetch(
        '/api/sessions/' + encodeURIComponent(state.sessionId) + '/merge',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ids: active.map(function (candidate) {
              return candidate.id;
            })
          })
        }
      );
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || data.ok === false) throw new Error(data.error || '合并区块失败');
      applyItemsPayload(data, {
        newItemIds: data.item ? [data.item.id] : []
      });
      clearError();
      if (data.item) {
        els.imageHint.textContent =
          '已合并 ' + active.length + ' 个候选框为第 ' + data.item.seq + ' 个商品，请核对';
      }
    } catch (err) {
      setError(err.message || '合并区块失败');
    } finally {
      finishBusy();
    }
  }

  async function unmergeLast() {
    if (!state.sessionId || state.mode !== 'manual' || state.busy || state.drawing) return;
    if (!state.canUndoMerge) return;
    state.busy = true;
    updateMergeButton();
    try {
      const res = await fetch(
        '/api/sessions/' + encodeURIComponent(state.sessionId) + '/unmerge',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        }
      );
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || data.ok === false) throw new Error(data.error || '撤销合并失败');
      applyItemsPayload(data, {
        newItemIds: data.restoredItemIds || []
      });
      clearError();
      const restoredCandidates = Array.isArray(data.restoredCandidateIds)
        ? data.restoredCandidateIds.length
        : 0;
      const restoredItems = Array.isArray(data.restoredItemIds) ? data.restoredItemIds.length : 0;
      els.imageHint.textContent =
        '已撤销上一次合并，恢复 ' + restoredCandidates + ' 个候选框' +
        (restoredItems ? '与 ' + restoredItems + ' 张已选卡片' : '');
    } catch (err) {
      setError(err.message || '撤销合并失败');
    } finally {
      finishBusy();
    }
  }

  function finishBusy() {
    state.busy = false;
    if (state.sessionId && state.items.length) renderTiles();
    updateExportBar();
    updateMergeButton();
  }

  function metaForItem(id) {
    if (!state.meta.items[id]) {
      state.meta.items[id] = {
        suffix: '',
        nameJa: '',
        priceJpy: '',
        character: '',
        category: ''
      };
    }
    return state.meta.items[id];
  }

  function appendOption(select, value, label) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label || value;
    select.appendChild(option);
  }

  function fillMetaCharacterOptions(select, value, emptyLabel) {
    select.textContent = '';
    appendOption(select, '', emptyLabel || '不填写');
    const names = state.backendCharacters.slice();
    if (value && names.indexOf(value) < 0) names.push(value);
    names.forEach(function (name) {
      appendOption(select, name);
    });
    select.value = value || '';
  }

  function fillMetaCategoryOptions(select, value, emptyLabel) {
    select.textContent = '';
    appendOption(select, '', emptyLabel || '选择类型');
    const names = state.backendCategories.slice();
    if (value && names.indexOf(value) < 0) names.push(value);
    names.forEach(function (name) {
      appendOption(select, name);
    });
    select.value = value || '';
  }

  function syncCharacterModeUi() {
    const perItem = state.meta.characterMode === 'per-item';
    els.uniformCharacterField.classList.toggle('hidden', perItem);
  }

  function syncCategoryModeUi() {
    const perItem = state.meta.categoryMode === 'per-item';
    els.uniformCategoryField.classList.toggle('hidden', perItem);
  }

  function loadBackendMeta() {
    els.backendMetaStatus.textContent = '正在读取后台角色与名称前缀选项…';
    els.backendMetaStatus.classList.remove('error');
    fetch('/api/backend-meta')
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        state.backendCharacters = (data && Array.isArray(data.characters) ? data.characters : []);
        state.backendCategories = (data && Array.isArray(data.categories) ? data.categories : [])
          .filter(Boolean);
        state.backendNamePrefixes = (data && Array.isArray(data.namePrefixes) ? data.namePrefixes : [])
          .filter(function (entry) {
            return entry && entry.name;
          });
        if (data && data.ok) {
          const characterText = state.backendCharacters.length
            ? '已读取后台角色：' + state.backendCharacters.join('、')
            : '后台角色库为空';
          const prefixText = '名称前缀选项 ' + state.backendNamePrefixes.length + ' 个';
          const categoryText = '类型选项 ' + state.backendCategories.length + ' 个';
          els.backendMetaStatus.textContent = characterText + '；' + prefixText + '；' + categoryText;
          els.backendMetaStatus.classList.remove('error');
        } else {
          els.backendMetaStatus.textContent = (data && data.error) || '无法读取后台角色库';
          els.backendMetaStatus.classList.add('error');
        }
        fillMetaCharacterOptions(
          els.uniformCharacter,
          state.meta.uniformCharacter,
          '不填写（稍后后台补）'
        );
        fillMetaCategoryOptions(
          els.uniformCategory,
          state.meta.uniformCategory,
          '不填写（稍后后台补）'
        );
        fillNamePrefixOptions();
        if (state.sessionId) renderResults();
      })
      .catch(function () {
        els.backendMetaStatus.textContent = '无法连接本地服务读取后台角色与名称前缀';
        els.backendMetaStatus.classList.add('error');
        fillMetaCharacterOptions(
          els.uniformCharacter,
          state.meta.uniformCharacter,
          '不填写（稍后后台补）'
        );
        fillMetaCategoryOptions(
          els.uniformCategory,
          state.meta.uniformCategory,
          '不填写（稍后后台补）'
        );
        fillNamePrefixOptions();
      });
  }

  function saveItemToDict(item, meta, button) {
    const nameJa = String(meta.nameJa || '').trim();
    if (!nameJa) {
      setError('第 ' + item.seq + ' 个商品请先填写标准日文名，再回填词库');
      return;
    }
    button.disabled = true;
    button.textContent = '保存中…';
    fetch('/api/ocr-dict', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: state.sessionId || '',
        itemId: item.id || '',
        nameJa: nameJa,
        nameZh: meta.suffix || '',
        character: meta.character || '',
        category: meta.category || '',
        priceJpy: String(meta.priceJpy || '').trim()
      })
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            return { ok: res.ok, data: data };
          });
      })
      .then(function (result) {
        if (!result.ok || !result.data || result.data.ok === false) {
          throw new Error((result.data && result.data.error) || '回填词库失败');
        }
        item.nameJa = nameJa;
        item.name = meta.suffix || '';
        item.nameSource = 'review_dict';
        button.disabled = false;
        button.textContent = result.data.sampleSaved ? '已回填·样本已存' : '已回填';
        clearError();
      })
      .catch(function (err) {
        button.disabled = false;
        button.textContent = '回填词库';
        setError(err.message || '回填词库失败');
      });
  }

  function characterHintText(item, meta) {
    const role = String(meta.character || '').trim();
    if (!role) {
      return item.characterSource === 'image' ? '颜色特征模糊，请手动选' : '';
    }
    if (item.characterSource === 'image') {
      return '角色：' + role + '（图像颜色推测，请核对）';
    }
    if (item.characterSource === 'text' || item.characterSource === 'review_dict') {
      return '角色：' + role + '（文本识别）';
    }
    if (item.characterSource === 'sample_lib') {
      return '角色：' + role + '（识别样本推测，请核对）';
    }
    if (item.characterSource === 'manual') {
      return '角色：' + role + '（手动选择）';
    }
    if (item.characterSource === 'history') {
      return '角色：' + role + '（历史审核数据，请核对）';
    }
    if (item.characterSource === 'history_default') {
      return '角色：' + role + '（历史默认值兜底，请核对）';
    }
    if (item.characterSource === 'default') {
      return '角色：' + role + '（默认兜底，请核对）';
    }
    return '';
  }

  async function setPreserveBase(item, checkbox) {
    if (!state.sessionId || state.busy) return;
    const wanted = checkbox.checked;
    state.busy = true;
    checkbox.disabled = true;
    updateExportBar();
    try {
      const res = await fetch(
        '/api/sessions/' + encodeURIComponent(state.sessionId) +
          '/items/' + encodeURIComponent(item.id) + '/preserve-base',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ preserveBase: wanted })
        }
      );
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || '切换保留底色失败');
      }
      applyItemsPayload(data);
      clearError();
      if (data.item && data.item.error) {
        setError('第 ' + data.item.seq + ' 个商品' + data.item.error);
      } else if (data.item && data.item.preserveBase) {
        els.imageHint.textContent = '第 ' + data.item.seq + ' 个商品已保留内部底色（外部背景仍抠透明）';
      } else if (data.item) {
        els.imageHint.textContent = '第 ' + data.item.seq + ' 个商品已取消保留内部底色（改为普通透明抠图）';
      }
    } catch (err) {
      checkbox.checked = !wanted;
      checkbox.disabled = false;
      setError(err.message || '切换保留底色失败');
    } finally {
      finishBusy();
    }
  }

  function renderTiles() {
    els.tileGrid.textContent = '';
    state.items.forEach(function (item) {
      const tile = document.createElement('div');
      tile.className = 'tile';
      if (state.selected.has(item.id)) tile.classList.add('selected');
      if (item.error) tile.classList.add('failed');

      const thumb = document.createElement('div');
      thumb.className = 'tile-thumb';

      const img = document.createElement('img');
      const thumbBase = item.previewUrl || item.cropUrl || '';
      img.src = thumbBase ? thumbBase + '?v=' + (item.renderVersion || 0) : '';
      img.alt = '商品 ' + item.seq;
      img.loading = 'lazy';
      thumb.appendChild(img);

      const num = document.createElement('span');
      num.className = 'tile-num';
      num.textContent = String(item.seq);
      thumb.appendChild(num);

      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'tile-check';
      check.checked = state.selected.has(item.id);
      check.disabled = !!item.error;
      check.addEventListener('click', function (e) {
        e.stopPropagation();
      });
      check.addEventListener('change', function () {
        toggleSelect(item);
      });
      thumb.appendChild(check);

      if (item.error) {
        const badge = document.createElement('span');
        badge.className = 'tile-badge fail';
        badge.textContent = '抠图失败';
        badge.title = item.error;
        thumb.appendChild(badge);
      } else if (item.warning) {
        const badge = document.createElement('span');
        badge.className = 'tile-badge warn';
        badge.textContent = '检查边缘';
        badge.title = item.warning;
        thumb.appendChild(badge);
      }
      tile.appendChild(thumb);

      if (state.selected.has(item.id) && !item.error) {
        const meta = metaForItem(item.id);
        const metaBox = document.createElement('div');
        metaBox.className = 'tile-meta';
        metaBox.addEventListener('click', function (e) {
          e.stopPropagation();
        });
        const keepLabel = document.createElement('label');
        keepLabel.className = 'meta-keep-base';
        const keepCheck = document.createElement('input');
        keepCheck.type = 'checkbox';
        keepCheck.checked = !!item.preserveBase;
        keepCheck.disabled = state.busy;
        keepCheck.addEventListener('change', function (e) {
          e.stopPropagation();
          setPreserveBase(item, keepCheck);
        });
        const keepText = document.createElement('span');
        keepText.textContent = '保留商品内部底色';
        keepLabel.title = '默认开启：外部背景仍抠透明，只保留商品内部印刷底色；适合带印刷底色的周边';
        keepLabel.appendChild(keepCheck);
        keepLabel.appendChild(keepText);
        metaBox.appendChild(keepLabel);

        const more = document.createElement('details');
        more.className = 'meta-more';
        const moreSummary = document.createElement('summary');
        moreSummary.textContent = '识别详情 / 更多（点击展开）';
        more.appendChild(moreSummary);
        const moreBody = document.createElement('div');
        moreBody.className = 'meta-more-body';
        more.appendChild(moreBody);

        const badges = [];
        if (item.preserveBase) badges.push({ text: '已保留内部底色', cls: 'title' });
        if (item.merged) {
          badges.push({ text: '自动合并多区域单品，请核对是否拆分错误', cls: 'merged' });
        }
        if (item.isSet) badges.push({ text: '疑似套装·类型请手选', cls: 'set' });
        if (item.priceConflict) {
          const options = Array.isArray(item.priceOptions) ? item.priceOptions.join(' / ') : '';
          badges.push({ text: '检测到多个价格（' + options + '），请选择', cls: 'conflict' });
        }
        if (item.priceSource === 'row_shared') badges.push({ text: '同行共享价', cls: 'shared' });
        if (item.priceSource === 'global_set') badges.push({ text: '全局/整套价', cls: 'shared' });
        if (item.priceSource === 'nearest_group') badges.push({ text: '价格来自就近文本区块', cls: 'shared' });
        if (item.priceSource === 'image_text') badges.push({ text: '价格来自图片文字', cls: 'shared' });
        if (item.priceSource === 'sample_lib') badges.push({ text: '价格来自识别样本库', cls: 'title' });
        if (item.priceSource === 'history') badges.push({ text: '价格来自历史审核数据', cls: 'shared' });
        if (item.priceSource === 'history_default') badges.push({ text: '价格为历史默认值', cls: 'shared' });
        if (item.priceSource === 'default') badges.push({ text: '价格默认兜底', cls: 'low' });
        if (item.nameSource === 'review_dict') badges.push({ text: '来自人工校正词库', cls: 'title' });
        if (item.nameSource === 'global_title') badges.push({ text: '名称来自全局标题', cls: 'title' });
        if (item.nameSource === 'group_text') badges.push({ text: '名称来自就近文本区块', cls: 'shared' });
        if (item.nameSource === 'image_text') badges.push({ text: '名称来自图片文字', cls: 'shared' });
        if (item.nameSource === 'sample_lib') badges.push({ text: '名称来自识别样本库', cls: 'title' });
        if (item.nameSource === 'history') badges.push({ text: '名称来自历史审核数据', cls: 'shared' });
        if (item.nameZhSource === 'translation') badges.push({ text: '中文名来自翻译兜底', cls: 'title' });
        if (item.nameZhSource === 'history') badges.push({ text: '中文名来自历史审核数据', cls: 'shared' });
        if (item.nameZhSource === 'history_default') badges.push({ text: '中文名由历史默认值生成', cls: 'shared' });
        if (item.nameZhSource === 'default') badges.push({ text: '中文名默认兜底', cls: 'low' });
        if (item.categorySource === 'image_text') badges.push({ text: '类型来自图片文字', cls: 'shared' });
        if (item.categorySource === 'history') badges.push({ text: '类型来自历史审核数据', cls: 'shared' });
        if (item.categorySource === 'history_default') badges.push({ text: '类型为历史默认值', cls: 'shared' });
        if (item.categorySource === 'default') badges.push({ text: '类型默认兜底', cls: 'low' });
        if (item.characterSource === 'image') badges.push({ text: '角色按图像判断', cls: 'image' });
        else if (item.characterSource === 'review_dict') badges.push({ text: '角色来自人工校正词库', cls: 'title' });
        else if (item.characterSource === 'sample_lib') badges.push({ text: '角色来自识别样本库', cls: 'title' });
        else if (item.characterSource === 'history') badges.push({ text: '角色来自历史审核数据', cls: 'shared' });
        else if (item.characterSource === 'history_default') badges.push({ text: '角色为历史默认值', cls: 'shared' });
        else if (item.characterSource === 'default') badges.push({ text: '角色默认兜底', cls: 'low' });
        if (item.textInfoSuspected) badges.push({ text: '疑似文本信息区块', cls: 'low' });
        if (item.ocrLowConfidence) badges.push({ text: 'OCR置信度低·请核对', cls: 'low' });
        if (item.defaultSelected === false) {
          badges.push({ text: '无文字/无价格·默认不选', cls: 'low' });
        }
        if (badges.length) {
          const badgeRow = document.createElement('div');
          badgeRow.className = 'meta-badges';
          badges.forEach(function (info) {
            const span = document.createElement('span');
            span.className = 'meta-badge ' + info.cls;
            span.textContent = info.text;
            badgeRow.appendChild(span);
          });
          moreBody.appendChild(badgeRow);
        }
        if (item.ocrRaw || item.translationRef) {
          const refBox = document.createElement('div');
          refBox.className = 'meta-ocr-ref';
          if (item.ocrLowConfidence) refBox.classList.add('low');
          if (item.ocrRaw) {
            const rawLine = document.createElement('div');
            rawLine.textContent = 'OCR原文：' + item.ocrRaw;
            rawLine.title = item.ocrRaw;
            refBox.appendChild(rawLine);
          }
          if (item.translationRef) {
            const refLine = document.createElement('div');
            refLine.textContent = '翻译参考（仅供看懂）：' + item.translationRef;
            refLine.title = item.translationRef;
            refBox.appendChild(refLine);
          }
          moreBody.appendChild(refBox);
        }
        if (state.meta.characterMode === 'per-item') {
          const charSelect = document.createElement('select');
          fillMetaCharacterOptions(charSelect, meta.character, '选择角色');
          const charHint = document.createElement('div');
          charHint.className = 'meta-ocr-label meta-char-hint';
          charHint.textContent = characterHintText(item, meta);
          charSelect.addEventListener('change', function () {
            meta.character = charSelect.value;
            item.character = charSelect.value;
            item.characterSource = charSelect.value ? 'manual' : '';
            item.characterAmbiguous = !charSelect.value;
            charHint.textContent = characterHintText(item, meta);
            charHint.classList.toggle('hidden', !charHint.textContent);
          });
          metaBox.appendChild(charSelect);
          charHint.classList.toggle('hidden', !charHint.textContent);
          moreBody.appendChild(charHint);
        }
        if (state.meta.categoryMode !== 'uniform') {
          const categorySelect = document.createElement('select');
          fillMetaCategoryOptions(categorySelect, meta.category, '选择类型');
          categorySelect.addEventListener('change', function () {
            meta.category = categorySelect.value;
          });
          metaBox.appendChild(categorySelect);
        }

        if (!String(state.meta.uniformNameSuffix || '').trim()) {
          const nameInput = document.createElement('input');
          nameInput.type = 'text';
          nameInput.maxLength = 80;
          nameInput.placeholder = '中文名（可修改）';
          nameInput.title = '入库中文名；写入 manifest 并在后台导入时预填';
          nameInput.value = meta.suffix || '';
          nameInput.addEventListener('input', function () {
            meta.suffix = nameInput.value;
          });
          metaBox.appendChild(nameInput);
        }

        const jaLabel = document.createElement('div');
        jaLabel.className = 'meta-ocr-label';
        jaLabel.textContent = '单品名（标准日文，暂不自动填写，可手动补）';
        moreBody.appendChild(jaLabel);
        const jaRow = document.createElement('div');
        jaRow.className = 'meta-dict-row';
        const jaInput = document.createElement('input');
        jaInput.type = 'text';
        jaInput.maxLength = 160;
        jaInput.placeholder = '日语原名（暂不填写）';
        jaInput.title = '最终导出到 manifest 的 nameJa；默认留空，可手动补充';
        jaInput.value = meta.nameJa || '';
        jaInput.addEventListener('input', function () {
          meta.nameJa = jaInput.value;
          item.nameJa = jaInput.value;
        });
        jaRow.appendChild(jaInput);
        const dictBtn = document.createElement('button');
        dictBtn.type = 'button';
        dictBtn.className = 'btn btn-mini';
        dictBtn.textContent = '回填词库';
        dictBtn.title = '把这条人工校正后的标准日文 + 中文名/角色/类型存入后台待审核词库，供后续 OCR 模糊匹配';
        dictBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          saveItemToDict(item, meta, dictBtn);
        });
        jaRow.appendChild(dictBtn);
        moreBody.appendChild(jaRow);

        const conflictPrices =
          item.priceConflict && Array.isArray(item.priceOptions)
            ? item.priceOptions.map(String).filter(Boolean)
            : [];
        if (new Set(conflictPrices).size > 1) {
          const priceSelect = document.createElement('select');
          priceSelect.title = '商品框附近识别到多个不同价格，请人工选择正确价格';
          appendOption(priceSelect, '', '检测到多个价格，请选择');
          conflictPrices.forEach(function (price) {
            appendOption(priceSelect, price, '¥' + price);
          });
          priceSelect.value = conflictPrices.indexOf(String(meta.priceJpy || '')) >= 0 ? String(meta.priceJpy) : '';
          priceSelect.addEventListener('change', function () {
            meta.priceJpy = priceSelect.value;
            if (priceSelect.value) {
              item.priceConflict = false;
              renderResults();
            }
          });
          metaBox.appendChild(priceSelect);
        } else {
          const priceInput = document.createElement('input');
          priceInput.type = 'number';
          priceInput.min = '0';
          priceInput.step = '1';
          const uniformPrice = String(state.meta.uniformPrice || '').trim();
          priceInput.placeholder = uniformPrice
            ? '日元（留空用 ' + uniformPrice + '）'
            : '日元';
          priceInput.value = meta.priceJpy || '';
          priceInput.addEventListener('input', function () {
            meta.priceJpy = priceInput.value;
          });
          metaBox.appendChild(priceInput);
        }
        metaBox.appendChild(more);
        tile.appendChild(metaBox);
      }

      tile.addEventListener('click', function () {
        if (state.drawing || state.busy) return;
        toggleSelect(item);
      });
      els.tileGrid.appendChild(tile);
    });
  }

  function toggleSelect(item) {
    if (item.error) {
      setError('第 ' + item.seq + ' 个商品抠图失败，无法导出');
      return;
    }
    if (state.selected.has(item.id)) state.selected.delete(item.id);
    else state.selected.add(item.id);
    clearError();
    renderResults();
  }

  function updateExportBar() {
    const count = state.selected.size;
    if (state.exporting) {
      els.exportBtn.textContent = '正在生成 PNG…';
      els.exportBtn.disabled = true;
      return;
    }
    els.exportBtn.textContent = '导出 ' + count + ' 张 PNG';
    els.exportBtn.disabled = count === 0 || state.busy;
  }

  // ---------- manual box ----------

  function imageRect() {
    return els.sourceImg.getBoundingClientRect();
  }

  function clampPoint(x, y, rect) {
    return {
      x: Math.min(rect.right, Math.max(rect.left, x)),
      y: Math.min(rect.bottom, Math.max(rect.top, y))
    };
  }

  function enterDrawing() {
    if (!state.sessionId || state.busy) return;
    state.drawing = true;
    els.imageWrap.classList.add('drawing');
    els.manualBtn.classList.add('active');
    els.imageHint.textContent = '在原图上按住并拖动，框住漏掉的商品；按 Esc 取消';
    clearError();
  }

  function exitDrawingUi() {
    state.drawing = false;
    state.drag = null;
    els.imageWrap.classList.remove('drawing');
    els.manualBtn.classList.remove('active');
    els.drawBox.classList.add('hidden');
    els.drawBox.style.left = '0px';
    els.drawBox.style.top = '0px';
    els.drawBox.style.width = '0px';
    els.drawBox.style.height = '0px';
    els.imageHint.textContent = defaultImageHint();
  }

  function paintDrawBox(cx, cy) {
    const drag = state.drag;
    if (!drag) return;
    const rect = drag.rect;
    const left = Math.min(drag.startX, cx);
    const top = Math.min(drag.startY, cy);
    els.drawBox.style.left = left - rect.left + 'px';
    els.drawBox.style.top = top - rect.top + 'px';
    els.drawBox.style.width = Math.abs(cx - drag.startX) + 'px';
    els.drawBox.style.height = Math.abs(cy - drag.startY) + 'px';
  }

  async function submitManualBox(box) {
    state.busy = true;
    els.imageHint.textContent = '正在抠图，请稍候…';
    try {
      const res = await fetch('/api/sessions/' + encodeURIComponent(state.sessionId) + '/regions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(box)
      });
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || '补框失败，请重试');
      }
      if (state.mode === 'manual' && data.candidate) {
        const existingIndex = state.candidates.findIndex(function (candidate) {
          return candidate.id === data.candidate.id;
        });
        if (existingIndex >= 0) state.candidates[existingIndex] = data.candidate;
        else state.candidates.push(data.candidate);
      }
      if (Array.isArray(data.items) && data.items.length) {
        applyItemsPayload(data, { newItemIds: [data.item.id] });
      } else {
        state.items.push(data.item);
        state.meta.items[data.item.id] = metaFromItem(data.item);
        state.selected.add(data.item.id);
        renderResults();
      }
      state.busy = false;
      exitDrawingUi();
      clearError();
      renderResults();
      els.imageHint.textContent = '已补上第 ' + data.item.seq + ' 个商品';
    } catch (err) {
      state.busy = false;
      setError(err.message || '补框失败，请重试');
      els.drawBox.classList.add('hidden');
      els.imageHint.textContent = '在原图上按住并拖动，框住漏掉的商品；按 Esc 取消';
    }
  }

  // ---------- export ----------

  async function exportSelected() {
    if (!state.sessionId || !state.selected.size || state.busy) return;
    const checked = document.querySelector('input[name="bg"]:checked');
    const background = checked ? checked.value : 'transparent';
    const selectedItems = state.items
      .filter(function (item) {
        return state.selected.has(item.id);
      })
      .sort(function (a, b) {
        return a.seq - b.seq;
      });
    const ids = selectedItems.map(function (item) {
      return item.id;
    });
    const uniformPrice = String(state.meta.uniformPrice || '').trim();
    if (uniformPrice && !/^\d+$/.test(uniformPrice)) {
      setError('统一日元必须是 0 以上的整数');
      return;
    }
    for (const item of selectedItems) {
      const meta = metaForItem(item.id);
      const price = String(meta.priceJpy || '').trim();
      if (price && !/^\d+$/.test(price)) {
        setError('第 ' + item.seq + ' 张的日元必须是 0 以上的整数');
        return;
      }
    }
    const metadata = {
      namePrefix: state.meta.namePrefix,
      characterMode: state.meta.characterMode,
      uniformCharacter: state.meta.uniformCharacter,
      categoryMode: state.meta.categoryMode,
      uniformCategory: state.meta.uniformCategory,
      uniformNameSuffix: state.meta.uniformNameSuffix,
      uniformPriceJpy: uniformPrice,
      items: selectedItems.map(function (item) {
        const meta = metaForItem(item.id);
        return {
          id: item.id,
          suffix: meta.suffix || '',
          nameJa: meta.nameJa || '',
          priceJpy: String(meta.priceJpy || '').trim(),
          character: meta.character || '',
          category: meta.category || ''
        };
      })
    };

    state.exporting = true;
    clearError();
    els.exportResult.classList.add('hidden');
    updateExportBar();
    try {
      const res = await fetch('/api/sessions/' + encodeURIComponent(state.sessionId) + '/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ids, background: background, metadata: metadata })
      });
      const data = await res.json().catch(function () {
        return {};
      });
      if (!res.ok || data.ok === false) throw new Error(data.error || '导出失败');
      showExportResult(data);
    } catch (err) {
      setError(err.message || '导出失败');
    } finally {
      state.exporting = false;
      updateExportBar();
    }
  }

  function showExportResult(data) {
    els.exportResult.textContent = '';
    const title = document.createElement('div');
    title.className = 'notice-title';
    title.textContent =
      '已导出 ' + data.count + ' 张 PNG（' +
      (data.format === 'white' ? '白色背景' : '透明背景') + '）';
    const folder = document.createElement('div');
    folder.className = 'notice-path';
    folder.textContent = data.folder;
    const files = document.createElement('div');
    files.className = 'muted';
    files.textContent = data.files
      .map(function (file) {
        return file.name;
      })
      .concat(data.manifest || 'manifest.json')
      .join('、');
    const hint = document.createElement('div');
    hint.className = 'muted';
    hint.textContent = '可在后台「待审核 → 抠图工具导入」读取这个导出包；导入时会重新抠图并只生成待审核草稿。';
    els.exportResult.appendChild(title);
    els.exportResult.appendChild(folder);
    els.exportResult.appendChild(files);
    els.exportResult.appendChild(hint);
    els.exportResult.classList.remove('hidden');
  }

  // ---------- reset / restore ----------

  function resetAll() {
    const sid = state.sessionId;
    if (sid) {
      fetch('/api/sessions/' + encodeURIComponent(sid), { method: 'DELETE' }).catch(function () {
        // 会话不存在也不影响。
      });
    }
    sessionStorage.removeItem(SESSION_KEY);
    state.sessionId = null;
    state.image = null;
    els.sourceImg.removeAttribute('src');
    state.items = [];
    state.candidates = [];
    const checkedMode = document.querySelector('input[name="workMode"]:checked');
    state.mode = checkedMode && checkedMode.value === 'manual' ? 'manual' : 'auto';
    els.overlay.classList.remove('manual');
    state.meta.items = {};
    state.selected = new Set();
    state.warning = '';
    state.fallback = false;
    state.filteredList = [];
    state.canUndoMerge = false;
    state.mergeUndoCount = 0;
    if (els.filteredDetails) els.filteredDetails.classList.add('hidden');
    state.busy = false;
    state.exporting = false;
    stopAnalyzingUi();
    els.fileInput.value = '';
    els.exportResult.classList.add('hidden');
    els.ocrHint.textContent = '';
    els.ocrHint.classList.add('hidden');
    setNotice('');
    clearError();
    exitDrawingUi();
    showPanel('idle');
  }

  async function restoreSession() {
    const sid = sessionStorage.getItem(SESSION_KEY);
    if (!sid) return;
    try {
      const res = await fetch('/api/sessions/' + encodeURIComponent(sid));
      const data = await res.json().catch(function () {
        return {};
      });
      if (res.ok && data.ok !== false && data.sessionId) {
        applySession(data);
        return;
      }
    } catch (err) {
      // 转到下面的清理逻辑。
    }
    sessionStorage.removeItem(SESSION_KEY);
    setError('上次的处理结果已失效，请重新上传图片。');
  }

  // ---------- events ----------

  els.dropzone.addEventListener('click', function () {
    els.fileInput.click();
  });
  els.dropzone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  els.fileInput.addEventListener('change', function () {
    const file = els.fileInput.files && els.fileInput.files[0];
    if (file) handleFile(file);
    els.fileInput.value = '';
  });
  ['dragenter', 'dragover'].forEach(function (name) {
    els.dropzone.addEventListener(name, function (e) {
      e.preventDefault();
      els.dropzone.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach(function (name) {
    els.dropzone.addEventListener(name, function (e) {
      e.preventDefault();
      els.dropzone.classList.remove('dragover');
    });
  });
  els.dropzone.addEventListener('drop', function (e) {
    const dt = e.dataTransfer;
    const pageImageId = dt && dt.getData ? dt.getData('application/x-mwj-page-image') : '';
    if (pageImageId) {
      handleDroppedPageImage(pageImageId);
      return;
    }
    const file = dt && dt.files && dt.files[0];
    if (file) {
      handleFile(file);
      return;
    }
    const urlText = dt && dt.getData
      ? String(dt.getData('text/uri-list') || dt.getData('text/plain') || '').trim().split(/\r?\n/)[0]
      : '';
    if (/^https?:\/\//i.test(urlText)) {
      els.pageUrlInput.value = urlText;
      fetchPageImages();
    }
  });

  if (els.fetchPageBtn) {
    els.fetchPageBtn.addEventListener('click', fetchPageImages);
    els.pageUrlInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        fetchPageImages();
      }
    });
  }

  els.selectAllBtn.addEventListener('click', function () {
    state.selected = new Set(
      state.items
        .filter(function (item) {
          return !item.error;
        })
        .map(function (item) {
          return item.id;
        })
    );
    renderResults();
  });
  els.selectNoneBtn.addEventListener('click', function () {
    state.selected.clear();
    renderResults();
  });
  els.manualBtn.addEventListener('click', function () {
    if (state.drawing) exitDrawingUi();
    else enterDrawing();
  });
  els.resetBtn.addEventListener('click', resetAll);
  els.exportBtn.addEventListener('click', exportSelected);
  if (els.mergeBtn) els.mergeBtn.addEventListener('click', mergeActiveCandidates);
  if (els.unmergeBtn) els.unmergeBtn.addEventListener('click', unmergeLast);

  document.querySelectorAll('input[name="workMode"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (!radio.checked) return;
      state.mode = radio.value === 'manual' ? 'manual' : 'auto';
    });
  });

  document.querySelectorAll('input[name="characterMode"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (!radio.checked) return;
      state.meta.characterMode = radio.value === 'per-item' ? 'per-item' : 'uniform';
      syncCharacterModeUi();
      if (state.items.length) renderTiles();
    });
  });
  els.uniformCharacter.addEventListener('change', function () {
    state.meta.uniformCharacter = els.uniformCharacter.value;
  });
  document.querySelectorAll('input[name="categoryMode"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (!radio.checked) return;
      state.meta.categoryMode = radio.value === 'per-item' ? 'per-item' : 'uniform';
      syncCategoryModeUi();
      if (state.items.length) renderTiles();
    });
  });
  els.uniformCategory.addEventListener('change', function () {
    state.meta.uniformCategory = els.uniformCategory.value;
  });
  els.uniformNameSuffix.addEventListener('input', function () {
    const wasActive = !!String(state.meta.uniformNameSuffix || '').trim();
    state.meta.uniformNameSuffix = els.uniformNameSuffix.value;
    const isActive = !!String(els.uniformNameSuffix.value || '').trim();
    if (wasActive !== isActive && state.items.length) renderTiles();
  });
  els.namePrefixSelect.addEventListener('change', function () {
    const value = els.namePrefixSelect.value;
    if (value === '__custom__') {
      els.namePrefix.classList.remove('hidden');
      els.namePrefix.value = findBackendNamePrefix(state.meta.namePrefix) ? '' : state.meta.namePrefix;
      state.meta.namePrefix = els.namePrefix.value;
      els.namePrefix.focus();
    } else {
      els.namePrefix.classList.add('hidden');
      els.namePrefix.value = '';
      state.meta.namePrefix = value;
    }
    renderNamePrefixHint();
  });
  els.namePrefix.addEventListener('input', function () {
    state.meta.namePrefix = els.namePrefix.value;
    renderNamePrefixHint();
  });
  els.uniformPrice.addEventListener('input', function () {
    state.meta.uniformPrice = els.uniformPrice.value;
  });

  els.imageWrap.addEventListener('pointerdown', function (e) {
    if (!state.drawing || state.busy) return;
    const rect = imageRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
      return;
    }
    e.preventDefault();
    const point = clampPoint(e.clientX, e.clientY, rect);
    state.drag = { rect: rect, startX: point.x, startY: point.y };
    try {
      els.imageWrap.setPointerCapture(e.pointerId);
    } catch (err) {
      // 不支持捕获时仍可通过 window 监听拖动。
    }
    els.drawBox.classList.remove('hidden');
    paintDrawBox(point.x, point.y);
  });

  window.addEventListener('pointermove', function (e) {
    if (!state.drag) return;
    const point = clampPoint(e.clientX, e.clientY, state.drag.rect);
    paintDrawBox(point.x, point.y);
  });

  window.addEventListener('pointerup', function (e) {
    if (!state.drag) return;
    const drag = state.drag;
    state.drag = null;
    const rect = drag.rect;
    const point = clampPoint(e.clientX, e.clientY, rect);
    const left = Math.min(drag.startX, point.x);
    const top = Math.min(drag.startY, point.y);
    const cssW = Math.abs(point.x - drag.startX);
    const cssH = Math.abs(point.y - drag.startY);

    if (cssW < 8 || cssH < 8) {
      els.drawBox.classList.add('hidden');
      setError('框选区域太小，请重新画一个更大的框');
      return;
    }
    const scaleX = state.image.width / rect.width;
    const scaleY = state.image.height / rect.height;
    submitManualBox({
      x: Math.round((left - rect.left) * scaleX),
      y: Math.round((top - rect.top) * scaleY),
      w: Math.round(cssW * scaleX),
      h: Math.round(cssH * scaleY)
    });
  });

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.drawing) exitDrawingUi();
  });
  // 切回抠图工具页面时刷新后台角色与名称前缀选项，避免刚在后台添加后还要手动刷新。
  window.addEventListener('focus', loadBackendMeta);

  syncCharacterModeUi();
  syncCategoryModeUi();
  fillMetaCharacterOptions(els.uniformCharacter, '', '不填写（稍后后台补）');
  fillMetaCategoryOptions(els.uniformCategory, '', '不填写（稍后后台补）');
  fillNamePrefixOptions();
  loadBackendMeta();
  showPanel('idle');
  restoreSession();
})();
