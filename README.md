# Discord Translate

适用于 Loon 和 Shadowrocket 的 Discord 消息、论坛和入群规则翻译插件。

| 插件 | 功能 | Loon | Shadowrocket |
|---|---|---|---|
| **Discord Translate** | Discord 翻译 | [点击安装](https://duncan588.github.io/LoonFakeNitro/redirect.html?t=loon%3A%2F%2Fimport%3Fplugin%3Dhttps%253A%252F%252Fgithub.com%252FDuncan588%252FLoonFakeNitro%252Freleases%252Fdownload%252Fv1.21%252FDiscord.Translate.plugin) | [点击安装](https://duncan588.github.io/LoonFakeNitro/redirect.html?t=shadowrocket%3A%2F%2Finstall%3Fmodule%3Dhttps%253A%252F%252Fgithub.com%252FDuncan588%252FLoonFakeNitro%252Freleases%252Fdownload%252Fv1.21%252FDiscord.Translate.module) |

### 安装
1. 确认 Loon 已安装并启用 MitM:Loon → 配置 → MitM → 开启,并安装/信任 Loon CA (iOS 设置 → 通用 → 关于 → 证书信任设置 → Loon CA 全开)
2. 点击上方 Loon 安装链接,Loon 自动拉起并导入
3. 在 Loon → 配置 → 插件 找到 Discord Translate,启用
4. 在 Discord App 中打开任意文字频道,消息会自动替换为中文

### Shadowrocket 安装(模块)
1. **配置 → HTTPS 解密** → 生成 CA → 安装 → 系统设置里信任该证书(不信任的话含 MITM 的模块不生效)
2. **配置 → 模块** → 右上角 **➕** → 填模块链接(表格里 Shadowrocket 那格的链接,或直接填 `releases/download/v1.21/Discord.Translate.module`)→ 下载
3. **全局路由设为「配置」** —— 含规则/脚本的模块只在「配置」模式下生效
4. 改参数:**配置 → 模块 → 点击本模块 → 「编辑参数」**,按需填写后保存(自定义值存本地 `.meta`,模块更新不丢)
   也可手动改规则 `argument=` 里的 **`k=v`,多项用 `&` 连接**;⚠️ **不要写成 JSON**(`{...}`)——逗号会把这一行的属性切碎,整条规则失效
5. 杀掉 Discord 重开

> **看日志**:Shadowrocket → **数据 → 代理 → 启用日志记录**,产生流量后回到 **数据 → 代理** 看日志;
> Loon 与 Shadowrocket 不能混装:Loon 装 `.plugin`,Shadowrocket 装 `.module`。两者共用同一套脚本逻辑。

### 主要参数(插件面板)
| 参数 | 默认 | 说明 |
|---|---|---|
| 目标语言 | zh-CN | 翻译成什么语言 |
| 引擎 | auto | 有 AI Key 用 AI,没有用谷歌 |
| AI 提供商 | 自定义端点 | 也可选 openai / openrouter |
| **同步翻译条数** | 30 | 进入频道时同步翻译的条数,默认 30 = 整页(一页 25 条) |
| **每响应调用上限** | 30 | 单次加载最多多少条翻译请求,防打爆 Loon |
| **单次最大翻译条数** | 30 | 一次响应最多翻几条消息 |
| **并发数** | 自动 | 同时进行的翻译请求数(留空:AI 4 / 谷歌 8);卡顿可调小 |
| 双语模式 | 关 | 显示原文+换行+译文。原文+译文超 1900 字时只给译文(Discord 单条上限 2000) |
| 翻译缓存 | 开 | 相同内容命中缓存直接出中文,不重复调接口。关闭后不再读写缓存(已有缓存保留) |
| 链路探针日志 / 调试 | 关 | 排查问题才开 |

> **漏翻就把参数调大**:把「同步翻译条数」「单次最大翻译条数」「每响应调用上限」三项**一起**调大(例如 50 / 50 / 50),
> 面板里改即可,不用重装插件。反过来卡顿就把「每响应调用上限」调小。

### 离线验证

`node tools/verify.js`。

[许可证](LICENSE)
