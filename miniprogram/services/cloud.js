const config = require('../config');

function callFunction(name, data) {
  if (config.USE_MOCK || !wx.cloud) {
    return Promise.reject(new Error('当前为本地原型模式，云函数未启用'));
  }
  return wx.cloud.callFunction({ name: name, data: data || {} }).then(function (res) {
    return res.result;
  });
}

function login() {
  return callFunction('login');
}

module.exports = {
  callFunction: callFunction,
  login: login
};
