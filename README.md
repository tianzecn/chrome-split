# SplitMate

SplitMate 是一个自用 Chrome MV3 插件：在 Chrome 原生 Split view 中，把源页里的普通链接打开到同一分屏的目标页。

## 安装

1. 打开 `chrome://extensions`。
2. 开启「开发者模式」。
3. 选择「加载已解压的扩展程序」。
4. 选择本目录：`/Users/office/vscode/chrome/split`。
5. 可选：如果要用 `file://` 打开本地测试页，在扩展详情里开启「允许访问文件网址」。

## 使用

1. 在 Chrome 中先手动打开原生 Split view。
2. 选中要作为列表/目录的页面。
3. 点击 SplitMate 图标。
4. 点击「设为源页」。
5. 在源页普通左键点击链接，目标分屏会打开该链接，焦点保留在源页。

## 行为边界

- 只处理顶层页面中的普通 `<a href>` 左键点击。
- `target=_blank` 也会打开到目标分屏。
- Cmd/Ctrl/Shift/Alt 点击、中键点击、页内锚点、下载链接、特殊协议和 JS 按钮会交给浏览器或网页默认处理。
- 如果目标 tab 被关闭、离开同一 Split view，或链接无法由扩展打开，SplitMate 会停用或回退为默认打开行为。
- 插件不能创建 Chrome 原生 Split view，这是当前 Chrome 扩展 API 的限制。

## 测试

本地测试页在 `test_pages/index.html`。

手动验收：

1. 打开测试页和任意目标页。
2. 把两个 tab 放进 Chrome 原生 Split view。
3. 在测试页侧点击 SplitMate 图标并设为源页。
4. 点击「普通详情链接」「target=_blank 详情链接」「站外 GitHub 链接」，确认右侧目标分屏更新。
5. 点击页内锚点、download 链接、mailto 链接和 JS 按钮，确认它们保持默认行为。
6. 关闭目标 tab 后再点击普通链接，确认源页按默认方式导航，并出现低打扰提示。
