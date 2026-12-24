// 历年专题数据文件的统一写出格式，供导入脚本和云存储发布脚本复用。
const fs = require('fs');

function writeHistoryData(file, rows) {
  const lines = rows.map(function (row) {
    return (
      '  [' +
      row[0] +
      ', ' +
      row[1] +
      ', ' +
      row[2] +
      ', ' +
      JSON.stringify(row[3]) +
      ', ' +
      JSON.stringify(row[4]) +
      ', ' +
      JSON.stringify(row[5]) +
      ']'
    );
  });

  const content = [
    '// 由 scripts/import-history.js 从后台数据库生成，请勿手改。',
    '// [id, year, month, titleJa, titleZh, imageUrl]；图片从后台/云存储 URL 读取。',
    'module.exports = [',
    lines.join(',\n'),
    '];',
    ''
  ].join('\n');

  fs.writeFileSync(file, content, 'utf8');
  return content;
}

module.exports = { writeHistoryData: writeHistoryData };
