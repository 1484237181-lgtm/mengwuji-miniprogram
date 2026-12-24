// 工作台 API：挂到 server.js 的 handleApi 前部。
// 只做人工触发的读写；没有任何定时器或自动确认入口。
const fs = require('fs');
const path = require('path');

const db = require('./db');
const workbench = require('./workbench-db');
const naming = require('./naming');
const classify = require('./classify-plan');
const packFlow = require('./pack-flow');
const bridge = require('./legacy-bridge');

const ADMIN_DIR = __dirname;
const PACKS_ROOT = path.resolve(path.join(ADMIN_DIR, 'packs'));
const UPLOADS_ROOT = path.resolve(path.join(ADMIN_DIR, 'uploads'));

function inside(root, full) {
  return full === root || full.indexOf(root + path.sep) === 0;
}

function assetFilePath(asset) {
  const full = path.resolve(ADMIN_DIR, asset.pathLocal || '');
  if (!inside(PACKS_ROOT, full) && !inside(UPLOADS_ROOT, full)) {
    const err = new Error('资产路径不合法');
    err.code = 'ASSET_FORBIDDEN';
    throw err;
  }
  return full;
}

function assetWithPreview(asset) {
  return Object.assign({}, asset, {
    previewUrl: asset.id ? '/api/workbench/asset?id=' + encodeURIComponent(asset.id) : ''
  });
}

function errorStatus(err) {
  const code = err.code || '';
  if (
    [
      'PLAN_NOT_FOUND',
      'TEMPLATE_NOT_FOUND',
      'STYLE_NOT_FOUND',
      'PACK_NOT_FOUND',
      'REGION_NOT_FOUND',
      'BINDING_NOT_FOUND',
      'ASSET_NOT_FOUND',
      'ISSUE_NOT_FOUND',
      'SERIES_NOT_FOUND',
      'TOPIC_QUEUE_EMPTY'
    ].indexOf(code) >= 0
  ) {
    return 404;
  }
  if (code === 'ASSET_FORBIDDEN') return 403;
  if (
    [
      'PACK_NOT_CLEARED',
      'PACK_RUNNING',
      'BACKLOG_RUNNING',
      'TOPIC_NOT_CLEARED',
      'DUPLICATE_STYLE_CODE',
      'SAME_AS_ORIGINAL',
      'PLAN_HAS_CHILDREN'
    ].indexOf(code) >= 0
  ) {
    return 409;
  }
  if (code === 'TRANSPARENT_INPUT' || code === 'COVER_SOURCE_INVALID') return 422;
  if (code === 'CONFIRM_REQUIRED' || code === 'REGION_INVALID' || code === 'PLAN_UNDECIDED') {
    return 400;
  }
  return 400;
}

function sendError(ctx, res, err) {
  ctx.sendJson(res, errorStatus(err), {
    ok: false,
    error: err.message,
    code: err.code || '',
    work: err.work || null
  });
}

function confirmedStatus(input, existing) {
  const data = input || {};
  if (data.status === 'confirmed' && data.confirm !== true) {
    return existing ? existing.status : 'draft';
  }
  return data.status !== undefined ? data.status : existing ? existing.status : 'draft';
}

async function handle(req, res, url, ctx) {
  const route = url.pathname;
  const method = req.method;
  let matched = false;
  try {
    /* ---------- 工作台 ---------- */
    if (route === '/api/workbench/summary' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        summary: workbench.workbenchSummary(),
        release: packFlow.releaseState()
      });
    }

    if (route === '/api/workbench/pending-groups' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, Object.assign({ ok: true }, workbench.pendingGroups()));
    }

    if (route === '/api/workbench/asset' && method === 'GET') {
      matched = true;
      const asset = workbench.getAsset(url.searchParams.get('id'));
      if (!asset) {
        const err = new Error('资产不存在');
        err.code = 'ASSET_NOT_FOUND';
        throw err;
      }
      const full = assetFilePath(asset);
      if (!fs.existsSync(full)) {
        const err = new Error('资产文件不存在');
        err.code = 'ASSET_NOT_FOUND';
        throw err;
      }
      ctx.sendFile(res, full, true);
      return true;
    }

    /* ---------- 企划 ---------- */
    if (route === '/api/plans' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        plans: workbench.listPlans({
          kind: url.searchParams.get('kind') || '',
          status: url.searchParams.get('status') || '',
          character: url.searchParams.get('character') || '',
          sourceSection: url.searchParams.get('sourceSection') || '',
          parentId: url.searchParams.has('parentId') ? url.searchParams.get('parentId') : undefined
        })
      });
    }

    if (route === '/api/plans' && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        const data = Object.assign({}, body);
        if (data.id) {
          const existing = workbench.getPlan(data.id);
          if (!existing) {
            const err = new Error('企划不存在');
            err.code = 'PLAN_NOT_FOUND';
            throw err;
          }
          data.status = confirmedStatus(data, existing);
        } else {
          data.status = data.status === 'confirmed' && data.confirm === true ? 'confirmed' : 'draft';
        }
        return ctx.sendJson(res, 200, { ok: true, plan: workbench.savePlan(data) });
      });
    }

    if (route === '/api/plans' && method === 'DELETE') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        result: workbench.deletePlan(url.searchParams.get('id'))
      });
    }

    if (route === '/api/plans/classify' && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        return ctx.sendJson(res, 200, {
          ok: true,
          suggestion: classify.classifyPlan({
            title: body.title || body.titleJa || body.nameJa || '',
            text: body.text || body.description || '',
            topicCategory: body.topicCategory || '',
            url: body.url || '',
            hasGoodsInfo: body.hasGoodsInfo === true,
            hasCandidates: body.hasCandidates === true,
            hasThemePage: body.hasThemePage === true,
            plans: workbench.listPlans()
          })
        });
      });
    }

    const planClassifyMatch = route.match(/^\/api\/plans\/([^/]+)\/classify$/);
    if (planClassifyMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        const plan = workbench.getPlan(decodeURIComponent(planClassifyMatch[1]));
        if (!plan) {
          const err = new Error('企划不存在');
          err.code = 'PLAN_NOT_FOUND';
          throw err;
        }
        const stored = plan.classification || {};
        const rawSections = body.topicCategory
          ? String(body.topicCategory).split(',')
          : Array.isArray(stored.rawSections)
            ? stored.rawSections
            : [];
        const suggestion = classify.classifyPlan({
          title: body.title || plan.nameJa || plan.name,
          text: body.text || plan.note || '',
          topicCategory: rawSections.join(','),
          url: body.url || plan.sourceUrl || '',
          hasGoodsInfo:
            body.hasGoodsInfo === true ||
            rawSections.indexOf('Goods') >= 0 ||
            rawSections.indexOf('GoodsInformation') >= 0,
          hasCandidates: body.hasCandidates === true,
          hasThemePage: body.hasThemePage === true,
          plans: workbench.listPlans()
        });
        // 默认只给建议；人工点击“应用”后才写库，且不自动确认。
        if (body.apply !== true) {
          return ctx.sendJson(res, 200, { ok: true, plan: plan, suggestion: suggestion });
        }
        const updated = workbench.savePlan(
          Object.assign({}, plan, {
            kind: body.kind || suggestion.kind,
            classificationConfidence:
              body.confidence !== undefined ? body.confidence : suggestion.confidence,
            classificationReason: suggestion.reason,
            character: body.character !== undefined ? body.character : plan.character || suggestion.character,
            sourceSection: suggestion.sourceSection || plan.sourceSection,
            collabTags:
              body.collabTags !== undefined
                ? body.collabTags
                : plan.collabTags.length
                  ? plan.collabTags
                  : suggestion.collabTags,
            collabParties:
              body.collabParties !== undefined
                ? body.collabParties
                : plan.collabParties.length
                  ? plan.collabParties
                  : suggestion.collabParties,
            classification: suggestion,
            parentId:
              body.parentId !== undefined
                ? body.parentId
                : body.applyParent === true && suggestion.parentSuggestion
                  ? suggestion.parentSuggestion.planId
                  : plan.parentId
          })
        );
        return ctx.sendJson(res, 200, { ok: true, plan: updated, suggestion: suggestion });
      });
    }

    if (route === '/api/plans/relations' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        relations: workbench.listPlanRelations(url.searchParams.get('planId') || '')
      });
    }

    if (route === '/api/plans/relations' && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        return ctx.sendJson(res, 200, {
          ok: true,
          relation: workbench.savePlanRelation(body)
        });
      });
    }

    if (route === '/api/plans/relations' && method === 'DELETE') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        result: workbench.deletePlanRelation(url.searchParams.get('id'))
      });
    }

    const planDetailMatch = route.match(/^\/api\/plans\/([^/]+)$/);
    if (planDetailMatch && method === 'GET') {
      matched = true;
      const detail = workbench.getPlanDetail(decodeURIComponent(planDetailMatch[1]));
      if (!detail) {
        const err = new Error('企划不存在');
        err.code = 'PLAN_NOT_FOUND';
        throw err;
      }
      return ctx.sendJson(res, 200, Object.assign({ ok: true }, detail));
    }

    const planConfirmMatch = route.match(/^\/api\/plans\/([^/]+)\/confirm$/);
    if (planConfirmMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        if (body.confirm !== true) {
          const err = new Error('确认企划需要 confirm:true');
          err.code = 'CONFIRM_REQUIRED';
          throw err;
        }
        const plan = workbench.confirmPlan(decodeURIComponent(planConfirmMatch[1]));
        // 导出失败不回滚人工确认，只把错误带回界面。
        let build = null;
        let buildError = '';
        try {
          build = ctx.autoBuild();
        } catch (err) {
          buildError = err.message || String(err);
        }
        return ctx.sendJson(res, 200, {
          ok: true,
          plan: plan,
          build: build,
          buildError: buildError
        });
      });
    }

    /* ---------- 商品模板 ---------- */
    if (route === '/api/templates' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        templates: workbench.listTemplates({
          planId: url.searchParams.get('planId') || '',
          status: url.searchParams.get('status') || '',
          packId: url.searchParams.get('packId') || ''
        })
      });
    }

    if (route === '/api/templates' && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        const data = Object.assign({}, body);
        if (data.id) {
          const existing = workbench.getTemplate(data.id);
          if (!existing) {
            const err = new Error('模板不存在');
            err.code = 'TEMPLATE_NOT_FOUND';
            throw err;
          }
          data.status = confirmedStatus(data, existing);
        } else {
          data.status = data.status === 'confirmed' && data.confirm === true ? 'confirmed' : 'draft';
        }
        return ctx.sendJson(res, 200, { ok: true, template: workbench.saveTemplate(data) });
      });
    }

    if (route === '/api/templates' && method === 'DELETE') {
      matched = true;
      const id = url.searchParams.get('id');
      const cascade = url.searchParams.get('cascade') === '1';
      return ctx.sendJson(res, 200, { ok: true, result: workbench.deleteTemplate(id, cascade) });
    }

    if (route === '/api/templates/similar' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        similar: workbench.similarTemplates({
          excludeId: url.searchParams.get('excludeId') || '',
          planId: url.searchParams.get('planId') || '',
          category: url.searchParams.get('category') || '',
          priceJpy: url.searchParams.get('priceJpy') || '',
          name: url.searchParams.get('name') || ''
        })
      });
    }

    const templateMatch = route.match(/^\/api\/templates\/([^/]+)$/);
    if (templateMatch && method === 'GET') {
      matched = true;
      const template = workbench.getTemplate(decodeURIComponent(templateMatch[1]));
      if (!template) {
        const err = new Error('模板不存在');
        err.code = 'TEMPLATE_NOT_FOUND';
        throw err;
      }
      return ctx.sendJson(res, 200, {
        ok: true,
        template: template,
        resolved: workbench.resolveTemplateFields(template.id),
        styles: workbench.listStyles({ templateId: template.id }),
        similar: workbench.similarTemplates(template)
      });
    }

    const templateDuplicateMatch = route.match(/^\/api\/templates\/([^/]+)\/duplicate$/);
    if (templateDuplicateMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        return ctx.sendJson(res, 200, {
          ok: true,
          template: workbench.duplicateTemplate(decodeURIComponent(templateDuplicateMatch[1]), body)
        });
      });
    }

    const templateStylesMatch = route.match(/^\/api\/templates\/([^/]+)\/styles$/);
    if (templateStylesMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        return ctx.sendJson(res, 200, {
          ok: true,
          style: workbench.createStyleFromTemplate(decodeURIComponent(templateStylesMatch[1]), body)
        });
      });
    }

    const templateBatchMatch = route.match(/^\/api\/templates\/([^/]+)\/styles\/batch$/);
    if (templateBatchMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        const templateId = decodeURIComponent(templateBatchMatch[1]);
        let inputs = Array.isArray(body.items) ? body.items : [];
        if (Array.isArray(body.regionIds) && body.regionIds.length) {
          inputs = body.regionIds.map(function (regionId) {
            const region = workbench.getRegion(regionId);
            if (!region) {
              const err = new Error('候选矩形不存在：' + regionId);
              err.code = 'REGION_NOT_FOUND';
              throw err;
            }
            return Object.assign({}, body.defaults || {}, {
              imageAssetId: region.imageAssetId,
              regionId: region.id,
              name: (body.defaults && body.defaults.name) || '',
              note: '从矩形 ' + region.id + ' 人工批量生成'
            });
          });
        }
        return ctx.sendJson(res, 200, {
          ok: true,
          styles: workbench.createStylesFromTemplateBatch(templateId, inputs)
        });
      });
    }

    const templateApplyMatch = route.match(/^\/api\/templates\/([^/]+)\/apply-fields$/);
    if (templateApplyMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        return ctx.sendJson(res, 200, {
          ok: true,
          result: workbench.applyTemplateFields(
            decodeURIComponent(templateApplyMatch[1]),
            body.fields || body,
            body.scope,
            body.styleId
          )
        });
      });
    }

    /* ---------- 款式 ---------- */
    if (route === '/api/styles' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        styles: workbench.listStyles({
          templateId: url.searchParams.get('templateId') || '',
          packId: url.searchParams.get('packId') || '',
          status: url.searchParams.get('status') || ''
        })
      });
    }

    if (route === '/api/styles' && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        const data = Object.assign({}, body);
        if (data.id) {
          const existing = workbench.getStyle(data.id);
          if (!existing) {
            const err = new Error('款式不存在');
            err.code = 'STYLE_NOT_FOUND';
            throw err;
          }
          data.status = confirmedStatus(data, existing);
        } else {
          data.status = data.status === 'confirmed' && data.confirm === true ? 'confirmed' : 'draft';
        }
        return ctx.sendJson(res, 200, { ok: true, style: workbench.saveStyle(data) });
      });
    }

    const styleMatch = route.match(/^\/api\/styles\/([^/]+)$/);
    if (styleMatch && method === 'GET') {
      matched = true;
      const style = workbench.getStyle(decodeURIComponent(styleMatch[1]));
      if (!style) {
        const err = new Error('款式不存在');
        err.code = 'STYLE_NOT_FOUND';
        throw err;
      }
      return ctx.sendJson(res, 200, {
        ok: true,
        style: style,
        resolved: workbench.resolveStyleFields(style.id)
      });
    }

    const styleDuplicateMatch = route.match(/^\/api\/styles\/([^/]+)\/duplicate$/);
    if (styleDuplicateMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        return ctx.sendJson(res, 200, {
          ok: true,
          style: workbench.duplicateStyle(decodeURIComponent(styleDuplicateMatch[1]), body)
        });
      });
    }

    const styleConfirmMatch = route.match(/^\/api\/styles\/([^/]+)\/confirm$/);
    if (styleConfirmMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(async function (body) {
        const result = await bridge.confirmStyle(decodeURIComponent(styleConfirmMatch[1]), body);
        let buildResult = null;
        let buildError = '';
        if (!result.alreadyConfirmed) {
          try {
            await ctx.optimizeAll();
            buildResult = ctx.autoBuild();
          } catch (err) {
            buildError = err.message;
          }
          if (result.style.originPackId) {
            try {
              workbench.recountPack(result.style.originPackId);
            } catch (err) {
              // 计数失败不影响已确认的单品。
            }
          }
        }
        return ctx.sendJson(res, 200, {
          ok: true,
          item: result.item,
          style: result.style,
          template: result.template,
          alreadyConfirmed: result.alreadyConfirmed,
          build: buildResult,
          buildError: buildError
        });
      });
    }

    const styleSimilarMatch = route.match(/^\/api\/styles\/([^/]+)\/similar$/);
    if (styleSimilarMatch && method === 'GET') {
      matched = true;
      const style = workbench.getStyle(decodeURIComponent(styleSimilarMatch[1]));
      if (!style) {
        const err = new Error('款式不存在');
        err.code = 'STYLE_NOT_FOUND';
        throw err;
      }
      return ctx.sendJson(res, 200, {
        ok: true,
        similar: workbench.similarStyles(style.templateId, style)
      });
    }

    /* ---------- 图片资产 / 矩形 ---------- */
    if (route === '/api/assets' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        assets: workbench
          .listAssets({
            subjectType: url.searchParams.get('subjectType') || '',
            subjectId: url.searchParams.get('subjectId') || '',
            kind: url.searchParams.get('kind') || '',
            status: url.searchParams.get('status') || '',
            difficulty: url.searchParams.get('difficulty') || ''
          })
          .map(assetWithPreview)
      });
    }

    if (route === '/api/assets' && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        return ctx.sendJson(res, 200, { ok: true, asset: assetWithPreview(workbench.saveAsset(body)) });
      });
    }

    if (route === '/api/assets' && method === 'DELETE') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        result: workbench.deleteAsset(url.searchParams.get('id'))
      });
    }

    const assetMatch = route.match(/^\/api\/assets\/([^/]+)$/);
    if (assetMatch && method === 'GET') {
      matched = true;
      const asset = workbench.getAsset(decodeURIComponent(assetMatch[1]));
      if (!asset) {
        const err = new Error('资产不存在');
        err.code = 'ASSET_NOT_FOUND';
        throw err;
      }
      return ctx.sendJson(res, 200, {
        ok: true,
        asset: assetWithPreview(asset),
        regions: workbench.listRegions(asset.id)
      });
    }

    const assetRegionsMatch = route.match(/^\/api\/assets\/([^/]+)\/crop-regions$/);
    if (assetRegionsMatch && method === 'POST') {
      matched = true;
      const asset = workbench.getAsset(decodeURIComponent(assetRegionsMatch[1]));
      if (!asset) {
        const err = new Error('资产不存在');
        err.code = 'ASSET_NOT_FOUND';
        throw err;
      }
      if (asset.subjectType !== 'pack' || !asset.subjectId) {
        const err = new Error('只有专题证据图可以自动拆框');
        err.code = 'REGION_INVALID';
        throw err;
      }
      return await packFlow.detectPackRegions(asset.subjectId).then(function (result) {
        return ctx.sendJson(res, 200, { ok: true, pack: result.pack, added: result.regions });
      });
    }

    if (route === '/api/regions' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        regions: workbench.listRegions(url.searchParams.get('assetId') || '')
      });
    }

    const regionCropMatch = route.match(/^\/api\/regions\/([^/]+)\/crop$/);
    if (regionCropMatch && method === 'POST') {
      matched = true;
      return await packFlow.cropRegionNow(decodeURIComponent(regionCropMatch[1])).then(function (result) {
        return ctx.sendJson(res, 200, Object.assign({ ok: true }, result));
      });
    }

    const regionCutoutMatch = route.match(/^\/api\/regions\/([^/]+)\/cutout$/);
    if (regionCutoutMatch && method === 'POST') {
      matched = true;
      return await packFlow.cutoutRegion(decodeURIComponent(regionCutoutMatch[1])).then(function (result) {
        return ctx.sendJson(res, 200, Object.assign({ ok: true }, result));
      });
    }

    const regionConfirmMatch = route.match(/^\/api\/regions\/([^/]+)\/confirm$/);
    if (regionConfirmMatch && method === 'POST') {
      matched = true;
      return await packFlow.confirmRegion(decodeURIComponent(regionConfirmMatch[1])).then(function (region) {
        return ctx.sendJson(res, 200, { ok: true, region: region });
      });
    }

    const regionBindMatch = route.match(/^\/api\/regions\/([^/]+)\/bind$/);
    if (regionBindMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        const region = workbench.getRegion(decodeURIComponent(regionBindMatch[1]));
        if (!region) {
          const err = new Error('候选矩形不存在');
          err.code = 'REGION_NOT_FOUND';
          throw err;
        }
        const existing = workbench
          .listBindings({ subjectType: 'region', subjectId: region.id })
          .find(function (item) {
            return item.status === 'suggested';
          });
        const payload = Object.assign(
          {
            subjectType: 'region',
            subjectId: region.id,
            evidenceAssetId: region.imageAssetId,
            confidence: 100,
            evidence: '人工指定模板/款式',
            sourceUrl: '',
            coordinates: region,
            status: 'accepted'
          },
          existing || {},
          body,
          { subjectType: 'region', subjectId: region.id, status: 'accepted' }
        );
        const binding = workbench.saveBinding(payload);
        const asset = workbench.getAsset(region.imageAssetId);
        if (asset && asset.subjectType === 'pack') workbench.recountPack(asset.subjectId);
        return ctx.sendJson(res, 200, { ok: true, binding: binding });
      });
    }

    if (route === '/api/bindings' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        bindings: workbench.listBindings({
          subjectType: url.searchParams.get('subjectType') || '',
          status: url.searchParams.get('status') || '',
          templateId: url.searchParams.get('templateId') || ''
        })
      });
    }

    const bindingActionMatch = route.match(/^\/api\/bindings\/([^/]+)\/(accept|reject|unlocate)$/);
    if (bindingActionMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        const map = { accept: 'accepted', reject: 'rejected', unlocate: 'unlocated' };
        return ctx.sendJson(res, 200, {
          ok: true,
          binding: workbench.setBindingStatus(
            decodeURIComponent(bindingActionMatch[1]),
            map[bindingActionMatch[2]],
            body
          )
        });
      });
    }

    /* ---------- 专题包 ---------- */
    if (route === '/api/packs' && method === 'GET') {
      matched = true;
      const status = url.searchParams.get('status') || '';
      return ctx.sendJson(res, 200, {
        ok: true,
        packs: workbench.listPacks(status ? { status: status } : {})
      });
    }

    if (route === '/api/packs/release-next' && method === 'POST') {
      matched = true;
      return await packFlow.releaseNextPack().then(function (result) {
        return ctx.sendJson(res, 200, Object.assign({ ok: true }, result));
      });
    }

    const packDetectMatch = route.match(/^\/api\/packs\/([^/]+)\/detect-regions$/);
    if (packDetectMatch && method === 'POST') {
      matched = true;
      return await packFlow.detectPackRegions(decodeURIComponent(packDetectMatch[1])).then(function (result) {
        return ctx.sendJson(res, 200, { ok: true, pack: result.pack, added: result.regions });
      });
    }

    const packClearMatch = route.match(/^\/api\/packs\/([^/]+)\/clear$/);
    if (packClearMatch && method === 'POST') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        pack: packFlow.clearPack(decodeURIComponent(packClearMatch[1]))
      });
    }

    const packMatch = route.match(/^\/api\/packs\/([^/]+)$/);
    if (packMatch && method === 'GET') {
      matched = true;
      const detail = workbench.getPackDetail(decodeURIComponent(packMatch[1]));
      if (!detail) {
        const err = new Error('专题包不存在');
        err.code = 'PACK_NOT_FOUND';
        throw err;
      }
      return ctx.sendJson(res, 200, Object.assign({ ok: true }, detail));
    }

    /* ---------- 问题 / 命名 ---------- */
    if (route === '/api/issues' && method === 'GET') {
      matched = true;
      return ctx.sendJson(res, 200, {
        ok: true,
        issues: workbench.listIssues({
          packId: url.searchParams.get('packId') || '',
          status: url.searchParams.get('status') || '',
          severity: url.searchParams.get('severity') || ''
        })
      });
    }

    const issueResolveMatch = route.match(/^\/api\/issues\/([^/]+)\/resolve$/);
    if (issueResolveMatch && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        return ctx.sendJson(res, 200, {
          ok: true,
          issue: workbench.resolveIssue(
            decodeURIComponent(issueResolveMatch[1]),
            body.status || 'resolved'
          )
        });
      });
    }

    if (route === '/api/naming/suggest' && method === 'POST') {
      matched = true;
      return await ctx.readJson(req).then(function (body) {
        return ctx.sendJson(res, 200, {
          ok: true,
          suggestion: naming.suggestName(body.text || body.nameJa || '')
        });
      });
    }

    return false;
  } catch (err) {
    if (!matched) return false;
    sendError(ctx, res, err);
    return true;
  }
}

module.exports = {
  handle: handle,
  errorStatus: errorStatus
};
