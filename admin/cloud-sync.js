// 后台自动把已导出图片增量同步到腾讯云 COS。
// 用子进程跑 scripts/publish-cloud.js：SecretId / SecretKey 只由子进程从 admin/.env 读取，
// 主进程不解析、不保存，也不通过接口返回。
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'publish-cloud.js');

function createCloudSync(options) {
  const opts = options || {};
  const debounceMs = opts.debounceMs || 1200;
  const enabled = !!opts.enabled;
  const state = {
    phase: enabled ? 'idle' : 'disabled',
    lastFinishedAt: '',
    lastError: '',
    uploaded: 0,
    skipped: 0,
    lastReason: '',
    runs: 0
  };
  let timer = null;
  let running = false;
  let dirty = false;
  let followUp = null;

  function snapshot() {
    return {
      enabled: enabled,
      phase: state.phase,
      running: running,
      lastFinishedAt: state.lastFinishedAt,
      lastError: state.lastError,
      uploaded: state.uploaded,
      skipped: state.skipped,
      lastReason: state.lastReason,
      runs: state.runs
    };
  }

  function schedule(reason) {
    if (!enabled) return snapshot();
    if (reason) state.lastReason = reason;
    dirty = true;
    if (running) return snapshot();
    if (timer) clearTimeout(timer);
    state.phase = 'scheduled';
    timer = setTimeout(function () {
      timer = null;
      run();
    }, debounceMs);
    if (timer.unref) timer.unref();
    return snapshot();
  }

  function spawnPublish() {
    return new Promise(function (resolve) {
      let stdout = '';
      let stderr = '';
      const child = spawn(
        process.execPath,
        [SCRIPT, '--skip-optimize', '--no-build'],
        { cwd: ROOT, env: process.env, windowsHide: true }
      );
      child.stdout.on('data', function (chunk) {
        stdout += chunk;
      });
      child.stderr.on('data', function (chunk) {
        stderr += chunk;
      });
      child.on('error', function (err) {
        resolve({ code: -1, stdout: stdout, stderr: stderr + String(err.message || err) });
      });
      child.on('close', function (code) {
        resolve({ code: code, stdout: stdout, stderr: stderr });
      });
    });
  }

  function run() {
    if (!enabled) return Promise.resolve(snapshot());
    if (running) {
      dirty = true;
      return Promise.resolve(snapshot());
    }
    if (!dirty) return Promise.resolve(snapshot());
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    dirty = false;
    running = true;
    state.phase = 'running';
    state.runs += 1;

    followUp = spawnPublish().then(function (result) {
      running = false;
      state.lastFinishedAt = new Date().toISOString();
      const match = /上传\s*(\d+)\s*张，跳过\s*(\d+)\s*张/.exec(result.stdout || '');
      if (match) {
        state.uploaded = Number(match[1]);
        state.skipped = Number(match[2]);
      }
      if (result.code === 0) {
        state.phase = 'ok';
        state.lastError = '';
        if (typeof opts.onSuccess === 'function') {
          try {
            opts.onSuccess();
          } catch (err) {
            console.error('[cloud-sync] 重建导出文件失败：' + err.message);
          }
        }
      } else {
        state.phase = 'error';
        const detail = String(result.stderr || result.stdout || 'COS 同步失败')
          .trim()
          .split('\n')
          .slice(-4)
          .join(' ');
        state.lastError = detail.slice(0, 300) || 'COS 同步失败';
      }
    }).catch(function (err) {
      running = false;
      state.phase = 'error';
      state.lastFinishedAt = new Date().toISOString();
      state.lastError = String((err && err.message) || err).slice(0, 300);
    }).then(function () {
      followUp = null;
      if (dirty) schedule(state.lastReason || 'queued');
      return snapshot();
    });

    return followUp;
  }

  // 后台「立即同步」按钮：不等上传结束，界面轮询状态即可。
  function publish(reason) {
    if (!enabled) return Promise.resolve(snapshot());
    if (reason) state.lastReason = reason;
    dirty = true;
    if (running) return Promise.resolve(snapshot());
    return run();
  }

  return {
    schedule: schedule,
    publish: publish,
    status: snapshot
  };
}

module.exports = { createCloudSync: createCloudSync };
