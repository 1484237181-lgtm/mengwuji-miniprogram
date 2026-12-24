module.exports = {
  // 原型阶段默认使用本地示例数据，不需要 AppID / 云开发环境。
  USE_MOCK: true,
  // 接入云开发后改为 false，并填写环境 ID。
  USE_CLOUD: false,
  CLOUD_ENV: 'your-env-id',
  // 公开图鉴数据（COS 上的 catalog 目录）；只含公开图鉴，不含任何用户个人数据。
  CATALOG_BASE_URL: 'https://mengwuji-1559280563.cos.ap-beijing.myqcloud.com/mengwuji/catalog',
  APP_NAME: '萌物集',
  VERSION: '0.1.0'
};
