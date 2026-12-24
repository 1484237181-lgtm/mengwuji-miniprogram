// San-X 低频巡检计划任务入口。只生成待审核草稿，不写入正式单品库。
// 用法：node scripts/sanx-monitor.js [--dry-run]
const { runSanxMonitor } = require('../admin/sanx-monitor');

const dryRun = process.argv.indexOf('--dry-run') >= 0;

runSanxMonitor({ dryRun: dryRun })
  .then(function (state) {
    console.log(JSON.stringify(state, null, 2));
    if (state.added > 0 && !dryRun) {
      console.log('已写入 ' + state.added + ' 条待审核草稿，请打开后台「待审核」处理。');
    }
  })
  .catch(function (err) {
    console.error('巡检失败：' + err.message);
    process.exit(1);
  });
