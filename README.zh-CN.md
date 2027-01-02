# SceneLoom Studio

[English](README.md) · 简体中文 · [下载 Windows x64 便携版](https://github.com/yeyan00/SceneLoom-studio/releases/latest) · [快速入门（英文）](docs/getting-started.md)

SceneLoom Studio 是一款在本地运行的三维数据工作台，支持大规模点云编辑、三维高斯泼溅（3DGS）和 3D Tiles 浏览。你可以查看剖面、修正分类、测量和导出新数据，保留原始文件。

![使用 RGB 着色查看合成点云](docs/images/02-synthetic-rgb.png)

## v0.1.4 更新

- **编辑保护**：隐藏当前编辑点云后，暂停框选、画刷、分类和删除。重新显示后可继续处理原选区。旧窗口无法覆盖较新的点云编辑或清除新的恢复记录。
- **多数据项目保存**：按 **Ctrl+S** 保存图层显隐、参考亮度和各点云的编辑、待应用选区及历史。各点云和项目文件分别写入，若部分保存失败，请保留窗口并查看错误提示。
- **浏览与导出**：桌面窗口支持一次拖入一个工程、文件或文件夹。按 **F8** 临时收起或恢复两侧面板。局部环绕模式下，双击可见点可设置旋转中心。导出前可核对点云名称、范围和排除类别数。

## 启动便携版

1. 在 [v0.1.4 发布页](https://github.com/yeyan00/SceneLoom-studio/releases/tag/v0.1.4) 下载 `SceneLoom-Studio-0.1.4-win-x64.zip` 及其 `.sha256` 校验文件。
2. 在 PowerShell 中运行 `Get-FileHash .\SceneLoom-Studio-0.1.4-win-x64.zip -Algorithm SHA256`，与校验文件中的哈希值核对。将整个压缩包解压到可写目录，再运行 `SceneLoom.exe`。桌面版需要 Microsoft Edge WebView2。
3. 点击 **打开数据**，选择 LAS/LAZ 文件或已有的 Potree 2.0 目录。首次转换 LAS/LAZ 会创建索引副本，请预留磁盘空间。界面支持简体中文和英文。

## 常用工作流程

| 任务 | 操作 |
| --- | --- |
| [点云检查与编辑](docs/point-cloud.md) | 叠加多份点云，查询原始属性，组合矩形、多边形和画刷选区，在二维剖面中修改分类或删除点，支持撤销与重做。 |
| [处理与导出](docs/point-cloud.md#processing-and-export) | 用 CSF 提取地面点，复核噪点，按统计直方图选择点，抽稀，按分类或剖面批量导出，生成 GeoTIFF 栅格。 |
| [测量](docs/measurements.md) | 查询坐标、距离、高差、角度、折线长度、面积和点云体积，导出测量结果与顶点。 |
| [3DGS 编辑](docs/gaussian-splatting.md) | 使用内嵌的 SuperSplat 编辑器，保存 SSProj 工程或导出模型。 |
| [3D Tiles 浏览](docs/3d-tiles.md) | 打开本地瓦片集、检查网格、在表面上测量。 |
| [工程管理](docs/getting-started.md#save-and-reopen) | 保存编辑历史和测量记录，重新打开多数据工程。迁移时请同时保留工程目录和外部引用的数据。 |

![同一份合成点云按分类着色](docs/images/03-synthetic-classification.png)

以上截图来自真实英文界面，使用程序生成的演示数据。详细说明见[支持的格式](docs/supported-formats.md)、[源码构建与测试](docs/building.md)和[第三方组件及许可](third_party/README.md)。
