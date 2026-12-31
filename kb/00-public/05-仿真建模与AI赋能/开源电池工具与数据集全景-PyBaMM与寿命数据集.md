---
title: "开源电池工具与数据集全景：PyBaMM 与寿命/缺陷数据集"
scope: public
aliases: ["PyBaMM", "开源电池工具", "电池数据集", "MIT数据集", "CALCE", "CoatingVision"]
tags: [open-source, pybamm, datasets, python, ai-for-battery]
updated: 2026-12-31
summary: "汇总全球最具工程价值的电池仿真开源框架（PyBaMM / BattMo / BEEP）以及主流公开寿命、老化与极片缺陷基准数据集"
---

# 开源电池工具与数据集全景：PyBaMM 与寿命/缺陷数据集

在电池研发智能化领域，借助高质量开源工具与公开基准数据集，可以在不涉及任何内部数据的前提下快速验证算法想法、跑通机理特征工程并复现顶刊 SOTA 方法。

---

## 1. 核心开源仿真与数据处理框架

### 1.1 PyBaMM（Python Battery Mathematical Modelling，绝对首选）
- **仓库**：`pybamm-team/PyBaMM`（BSD-3 开源协议，学术界与工业界事实标准）
- **核心架构**：符号表达式树 + 自动微分（CasADi / JAX 后端）+ 高度模块化子模型组合。
- **开箱即用能力**：
  - 内置完整模型族：`SPM`、`SPMe`、`DFN`（即 [[电化学机理模型与等效电路模型-SPM-P2D-ECM|Newman P2D]]）、`MPM`（多粒径分布模型）以及等效电路模型；
  - 内置可插拔**耦合老化与热子模型**：SEI 膜生长、**析锂与回嵌（Lithium Plating）**、颗粒机械应力裂纹（LAM）、集总/1D 热模型；
  - 内置类自然语言的 `Experiment` 协议语法（直接写 `"Discharge at 1C until 2.5 V"`, `"Hold at 4.2 V until C/20"`, `"Rest for 1 hour"`，轻松复现 HPPC 与多阶梯快充！）；
  - 内置多个权威公开参数集（如 `Chen2020` 高镍圆柱、`Prada2013` LFP、`OKane2022` 含完整老化与析锂参数集、`Marquis2019`）。
- **最小可运行示例（10 行跑一次 DFN 含析锂仿真）**：

```python
import pybamm

model = pybamm.lithium_ion.DFN(
    options={"lithium plating": "partially reversible", "thermal": "lumped"}
)
param = pybamm.ParameterValues("OKane2022")
exp = pybamm.Experiment([
    "Charge at 2C until 4.2 V",
    "Hold at 4.2 V until C/20",
    "Rest for 30 minutes",
    "Discharge at 1C until 2.5 V",
])
sim = pybamm.Simulation(model, parameter_values=param, experiment=exp)
sol = sim.solve()
sol.plot(["Voltage [V]", "X-averaged negative electrode potential [V]", "Cell temperature [K]"])
```

### 1.2 其他值得关注的开源项目
| 项目 | 定位与核心特点 | 适用参考点 |
|---|---|---|
| **BattMo**（MATLAB / Julia / Python） | 挪威 SINTEF 开源，支持 1D/2D/3D 空间电化学-热耦合仿真 | 需要研究大电芯极耳电流不均与 3D 温度梯度时参考 |
| **BEEP**（Battery Evaluation and Early Prediction，TRI 丰田研究院） | 面向大规模循环测试原始数据的自动化 ETL、结构化校验、特征工程与早期寿命预测流水线 | 参考其测试数据清洗 Schema 与自动化特征提取工程设计 |
| **BatteryML**（微软研究院开源） | 统一封装多个公开电池寿命数据集与传统 ML/深度学习基线的 Benchmark 框架 | 对比不同寿命预测模型与标准化切分验证时极好用 |
| **pyDRTtools / impedance.py** | 开源 Python EIS 等效电路拟合与 DRT 弛豫时间分布反卷积工具 | 直接用于 [[电化学表征核心方法-dQdV-EIS-GITT|EIS 数据自动化批处理]] |

---

## 2. 权威公开电池数据集索引

### 2.1 电性能与循环寿命基准数据集
| 数据集名称 | 发布机构 | 电芯与体系 | 规模与核心特点 | 典型研究用途 |
|---|---|---|---|---|
| **MIT-Stanford-TRI（Severson 2019）** | MIT / Stanford / TRI | 18650 LFP/石墨（A123） | **124 颗电芯**，72 种不同快充策略，循环寿命跨度 150 ~ 2300 圈 | **早期寿命预测经典基准**（前 100 圈预测全寿命，揭示 $\Delta Q_{100-10}(V)$ 方差强特征） |
| **Attia 2020 闭环优化集** | Stanford / MIT | 同上 LFP | **45 颗电芯**，结合早期寿命预测 + **贝叶斯优化** 在 224 种快充方案中仅用 16 天找到最优 10 分钟快充协议 | 学习「ML 预测 + 贝叶斯优化闭环实验设计」的标杆案例 |
| **CALCE 数据集** | 马里兰大学 | 多种 LCO / NCM / LFP 软包与圆柱 | 含丰富循环、存储、动态工况（DST/FUDS）及 EIS 数据 | BMS 状态估算（SOC/SOH）、ECM 辨识与退化曲线分析 |
| **NASA Ames 数据集** | NASA PCoE | 18650 锂电 | 多温度循环 + 定期 **EIS 阻抗谱** | 结合阻抗谱做 RUL（剩余寿命）预测入门基准 |
| **Oxford Battery Degradation** | 牛津大学 | 软包电芯 | 极高精度的动态城市工况循环 + 定期 **1C 与低倍率 pseudo-OCV 标定** | dQ/dV / DVA 老化模式定量分离验证 |

### 2.2 制造与极片视觉缺陷公开数据集
| 数据集 | 来源 | 内容规模 | 参考价值 |
|---|---|---|---|
| **CoatingVision（Nature Scientific Data, 2025）** | 公开学术发布 | **2200+ 张带标注锂电极片涂布缺陷图像**（覆盖针孔、划痕、团聚、条纹等典型工业缺陷） | 极片 CV 检测模型结构预研、多尺度/类别不平衡损失函数对比的合规公开基准 |

---

## 3. 关联知识

- 如何把上述公开方法论落地到电芯研发具体课题见 [[AI在电芯研发中的典型范式-寿命预测-多因子耦合与视觉质检]]
- PyBaMM 背后的 P2D 控制方程见 [[电化学机理模型与等效电路模型-SPM-P2D-ECM]]

---

## 内部业务映射与补充（内网填写区）

> [!tip] 建议在公司本机补充
> - [ ] 公司内网 JFrog PyPI 镜像里是否已包含 `pybamm`、`scikit-learn`、`shap`、`optuna`、`lightgbm` 等常用科学计算包
> - [ ] 内部对应 BEEP / BatteryML 角色的测试数据清洗工具与统一数据 Schema
> - [ ] 哪些开源算法思路（如 $\Delta Q(V)$ 特征、贝叶斯优化快充/配方探索）可直接迁移到当前课题
