# 皮肤出图清单

六套皮肤里需要画的图都在这里。出好图后，按下面的文件名放进 `public/skins/` 对应的文件夹，我会把图接进设计稿，之后也接进应用。

角色设定沿用 [docs/mascot/RINNE.md](../mascot/RINNE.md)，原创边界和自查清单也照那份执行。

## 0. 每张角色图的固定锚点（写进每条提示词）

```
original anime girl "Rinne", 18-20 years old, slim; very long straight deep navy hair with prism-gradient tips (cyan to mint to pale pink), thin braid on the left with three small cobalt clips; lemon-yellow eyes; large white headphones, right ear cup is a glowing round "eye" (deep blue core, violet-pink halo); oversized short white work jacket with cobalt lining, navy turtleneck, black pleated skirt with a thin lemon trim
```

提示词里不要写任何游戏名、角色名或画师名。

---

## 必需

### 1. 像素 RPG：像素看板娘

| 文件 | 尺寸 | 背景 | 用在哪 |
| --- | --- | --- | --- |
| `public/skins/pixel/rinne-pixel.png` | 128 × 128 | 透明 | 右下角看板娘（替换现在的占位框） |
| `public/skins/pixel/rinne-pixel-idle.png` | 256 × 128（2 帧横排，每帧 128 × 128） | 透明 | 待机呼吸动画（可选，有就用） |

**要求：**
- 真像素画：硬边、无抗锯齿、无半透明像素。
- 不超过 16 色，优先用这几种：`#F4F1E8` `#0C0B1D` `#2D3F97` `#151D55` `#FFD23F` `#5EE08A`，以及发色 `#0D1A66`。
- 3/4 侧身，膝盖以上，双手举一块小牌，牌上写 `OK?`。
- 黑色 1px 外轮廓。
- 2 帧待机动画：第 2 帧只把身体下移 1px、头发末端摆动 1px，其他不变。

**提示词：**
```
pixel art sprite, 128x128, 16-color limited palette, hard pixel edges, no anti-aliasing, 1px dark outline, JRPG character sprite style, three-quarter view, knees up, holding a small sign that reads "OK?", [固定锚点], transparent background
```

**AI 出图小贴士：** AI 出的“像素画”大多是假像素。生成一张大图（比如 1024 × 1024）发给我就行。缩到 128 × 128、量化到上面的色板、清掉半透明边，这几步我用脚本处理，不改画面内容。

---

## 可选（没有也能用，有了质感更好）

### 2. 终端 / 硬件：1-bit 点阵看板娘

| 文件 | 尺寸 | 背景 |
| --- | --- | --- |
| `public/skins/shared/rinne-1bit.png` | 132 × 132 | 透明，只用纯白像素 |

- 胸像，构图同 `rinne-approval`。
- 只用纯白和透明两种像素，琥珀色和橙色由 CSS 着色。
- 现在用的是算法抖动图，画师重画会干净很多。

### 3. 手账：纸胶带与手绘小图标

| 文件 | 尺寸 | 背景 |
| --- | --- | --- |
| `public/skins/handbook/washi-1.png` `washi-2.png` `washi-3.png` | 256 × 64，左右可无缝平铺 | 半透明 |
| `public/skins/handbook/doodle-star.png` `doodle-arrow.png` `doodle-check.png` | 64 × 64 | 透明 |

- 纸胶带：和纸纤维质感，边缘带撕口；三种花色分别是粉色斜纹、薄荷竖纹、淡蓝格子。
- 手绘图标：深棕墨色 `#3B3430`，圆珠笔线条，略抖。

**提示词（胶带）：**
```
washi paper tape strip, seamless horizontal tile, visible paper fibers, torn ends, soft pastel [pink diagonal stripes / mint vertical stripes / pale blue gingham], semi-transparent, flat scan, top view
```

### 4. 霓虹都市：城市夜景远景

| 文件 | 尺寸 | 背景 |
| --- | --- | --- |
| `public/skins/neon/neon-city.jpg` | 2560 × 900 | 不透明 |

- 原创城市天际线，远景，暗调、低对比。画面下半部多留暗区，给界面文字留出可读性。
- 只用品红 `#FF3FA4`、青 `#22E6FF` 和紫三种霓虹色，不要出现可辨认的真实品牌或招牌文字。

**提示词：**
```
distant original futuristic city skyline at night, low contrast, very dark, magenta and cyan neon glow, purple haze, no readable signs, no logos, wide panorama, lots of dark negative space at the bottom, cinematic, soft bokeh
```

### 5. 硬件：机身纹理

| 文件 | 尺寸 | 背景 |
| --- | --- | --- |
| `public/skins/hardware/panel-grain.png` | 512 × 512，可四方无缝平铺 | 半透明 |

- 暖灰塑料或喷砂铝的细颗粒，叠在 `#D9D5CC` 上只要隐约可见。

---

## 交付后我做什么

1. 处理成规格尺寸（像素图量化、缩放、抠边），上传到设计稿，替换占位，你再审。
2. 审核通过后，放进应用的皮肤主题里。
