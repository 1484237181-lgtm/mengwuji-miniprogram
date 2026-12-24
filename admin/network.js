const os = require('os');

// 选一个手机能访问的局域网 IPv4：优先 WLAN/无线/以太网，排除虚拟网卡。
function getLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  Object.keys(nets).forEach(function (name) {
    (nets[name] || []).forEach(function (addr) {
      if (addr.family !== 'IPv4' || addr.internal) return;
      if (/vmware|virtualbox|vethernet|loopback|docker|wsl/i.test(name)) return;
      let score = 0;
      if (/wlan|wi-?fi|无线/i.test(name)) score += 30;
      if (/ethernet|以太网/i.test(name)) score += 20;
      if (/^192\.168\./.test(addr.address)) score += 10;
      if (/^10\./.test(addr.address)) score += 5;
      candidates.push({ name: name, address: addr.address, score: score });
    });
  });
  candidates.sort(function (a, b) {
    return b.score - a.score;
  });
  return candidates.length ? candidates[0].address : '127.0.0.1';
}

module.exports = { getLanIp: getLanIp };
