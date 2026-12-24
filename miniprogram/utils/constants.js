const STATUS = {
  wish: { key: 'wish', label: '心愿', color: '#D9A86C', className: 'status-wish' },
  pending: { key: 'pending', label: '待到货', color: '#D28E6B', className: 'status-pending' },
  owned: { key: 'owned', label: '我拥有', color: '#9A7550', className: 'status-owned' },
  sold: { key: 'sold', label: '已卖出', color: '#B8AA9A', className: 'status-sold' }
};

const STATUS_ORDER = ['owned', 'pending', 'wish', 'sold'];

const CHARACTERS = ['全部', '熊哥', '熊妹', '茶小熊', '鼻孔鸡'];

const CONDITIONS = ['未知', '全新', '仅拆', '微瑕', '明显瑕'];

const TAG_STATUS = ['未知', '有牌', '无牌', '天生无牌'];

const PRIORITIES = ['普通', '高', '低'];

const LEGAL = {
  about: {
    title: '关于萌物集',
    content:
      '萌物集是一个个人开发的、非官方的轻松熊图鉴与收藏记录工具。\n\n' +
      '公开图鉴资料从 COS 下载并在本机缓存；你的收藏记录、收藏夹、预算、私人评分、私人笔记、自定义物品等个人数据只保存在本机微信本地存储中，不会上传到 COS 或任何服务器。更换设备、卸载小程序、清除微信缓存或清除小程序存储后，个人数据会丢失。\n\n' +
      '图鉴中的商品名称、价格、发售信息仅用于整理与交流参考；正式上线前会逐条核对来源。\n\n' +
      '本小程序与 San-X 无隶属关系，不使用官方角色图作为图标、开屏或分享底图。'
  },
  privacy: {
    title: '隐私政策',
    content:
      '数据存储声明：你的收藏记录（心愿单、待到货、已拥有、已卖出）、收藏夹、预算、私人评分、私人笔记、普通备注、自定义物品等个人数据，只保存在当前设备的微信本地存储中。\n\n' +
      '我们不会把上述个人数据上传到 COS 或任何服务器，也不会收集微信 openid、昵称或头像用于保存个人台账。\n\n' +
      '更换设备、卸载小程序、清除微信缓存或清除小程序存储后，本地个人数据会丢失且无法找回，请知悉。\n\n' +
      'COS 仅托管公开图鉴资料（系列、单品、公开商品图片、分类与历年专题等），不包含任何用户个人数据。\n\n' +
      '导出的图片与分享内容由你主动发起，仅包含你选择导出的内容。你可以随时删除单条记录或清空全部记录。\n\n' +
      '联系方式：请在小程序内「设置-反馈」中留言。'
  },
  terms: {
    title: '用户协议（示例草案）',
    content:
      '本页为原型阶段的示例草案，正式上线前会完善。\n\n' +
      '1. 本小程序提供图鉴浏览、个人收藏记录、统计与导出功能，不提供交易、支付、下单或担保服务。\n\n' +
      '2. 你应保证填写的记录和反馈内容真实、合法，不侵犯他人权益。\n\n' +
      '3. 图鉴资料可能存在遗漏或错误，欢迎通过反馈入口纠错。\n\n' +
      '4. 因网络、设备或第三方服务导致的异常，我们会尽力修复，但不承担由此产生的间接损失。'
  },
  disclaimer: {
    title: '免责声明',
    content:
      '本小程序为轻松熊爱好者制作的非官方图鉴工具，与 San-X 无隶属关系。\n\n' +
      '图鉴文字资料仅供交流参考；商品图片版权归 San-X 及相关权利人所有，仅用于商品识别与介绍。如有侵权，请联系我们下架。\n\n' +
      '本小程序不提供交易、支付、下单或担保服务。用户自行保存或分享的图片，由用户自行负责使用场景。\n\n' +
      '图鉴信息可能存在遗漏、过期或错误，请以官方发布为准。'
  },
  copyright: {
    title: '版权投诉',
    content:
      '如果你认为本小程序中的图片或文字侵犯了你的权益，请发送邮件至：\n\n' +
      'copyright@example.com\n\n' +
      '请附上：权利证明、涉及的具体条目/页面、联系方式。\n\n' +
      '我们会在收到有效通知后尽快核实并下架相关内容。'
  }
};

module.exports = {
  STATUS: STATUS,
  STATUS_ORDER: STATUS_ORDER,
  CHARACTERS: CHARACTERS,
  CONDITIONS: CONDITIONS,
  TAG_STATUS: TAG_STATUS,
  PRIORITIES: PRIORITIES,
  LEGAL: LEGAL
};
