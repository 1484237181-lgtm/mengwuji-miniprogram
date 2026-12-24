function thousands(value) {
  var n = Number(value || 0);
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function cny(value) {
  if (value === undefined || value === null || value === '') return '—';
  return '¥' + thousands(value);
}

function jpy(value) {
  if (value === undefined || value === null || value === '') return '—';
  return 'JPY ' + thousands(value);
}

function date(value) {
  return value || '—';
}

function today() {
  var d = new Date();
  var m = ('0' + (d.getMonth() + 1)).slice(-2);
  var day = ('0' + d.getDate()).slice(-2);
  return d.getFullYear() + '-' + m + '-' + day;
}

function daysBetween(dateStr) {
  if (!dateStr) return null;
  var target = new Date(dateStr + 'T00:00:00');
  if (isNaN(target.getTime())) return null;
  var now = new Date();
  var todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - todayStart.getTime()) / 86400000);
}

module.exports = {
  thousands: thousands,
  cny: cny,
  jpy: jpy,
  date: date,
  today: today,
  daysBetween: daysBetween
};
