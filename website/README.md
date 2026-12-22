# 云汇公开首页

`index.html` 和 `home-assets/` 是可直接发布的静态站点。在浏览器打开 `index.html` 即可预览，也可以从仓库根目录使用 Python 3 启动本地服务。

```sh
python -m http.server 4173 --bind 127.0.0.1 --directory website
```

打开 <http://127.0.0.1:4173/>。模型目录、站内导航和常见问题均可离线浏览。模型筛选、折叠菜单与复制操作由本地脚本提供。

## 发布到主站

将 `index.html` 与整个 `home-assets/` 目录放到同一个静态目录，在 `yunhui.me` 的站点配置中添加以下映射。

| 访问路径 | 处理方式 |
| --- | --- |
| `GET /`、`HEAD /` | 返回静态目录的 `index.html`，类型为 `text/html; charset=utf-8` |
| `/home-assets/` 下的文件 | 按原文件名提供 CSS、JavaScript 和 SVG |

`/pricing`、`/orders`、`/install`、`/downloads` 等业务路径继续由现有主站处理。首页的充值按钮直达 `https://api.yunhui.me/pay`，控制台按钮直达 `https://api.yunhui.me/dashboard`。价格与套餐以现有商城为准，首页中的接入命令在用户自己的终端运行。
