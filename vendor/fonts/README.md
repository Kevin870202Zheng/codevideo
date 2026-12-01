# 随仓库分发的字体

均为 SIL Open Font License 1.1（见各自的 OFL 文本）。可直接用于 `asset.add(kind:"font")` 与 `asset.bind(target:"font")`。

- `NotoSansSC-Subset.ttf`：Noto Sans SC 可变字重（wght 轴）子集，覆盖 GB2312 一级汉字（约 3,750 字）、ASCII、拉丁扩展、中文标点与全角字符。完整字体约 17.7 MB，子集约 2.1 MB。项目的 lint 会检查文字是否都能被绑定字体画出（`GLYPH_MISSING`）。需要更多汉字时，用 fonttools 自行子集化（`pyftsubset --text-file=… --layout-features='*'`）。
- `Inter-Variable.ttf`：Inter 可变字体（拉丁字符）。

来源：github.com/google/fonts（ofl/notosanssc、ofl/inter）。
