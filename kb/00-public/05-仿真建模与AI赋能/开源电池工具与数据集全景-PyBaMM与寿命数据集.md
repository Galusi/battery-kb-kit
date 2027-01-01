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
  - 内置完整模型族：`SPM`、`SPMe`、`DFN`（即 [[电化学机理模型与等效电路模型-SPM-P2D-ECM|Newman P2D]]）、`MPM`（多粒径分布模型）以及等效电路模型；其中 DFN 源自 Doyle–Fuller–Newman (1993/1994)，SPMe 对应 Marquis et al. (2019) 的渐近推导；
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

> **PyBaMM 引用**：Sulzer, Marquis, Timms, Robinson & Chapman (2021), “Python Battery Mathematical Modelling (PyBaMM)”, *Journal of Open Research Software* 9(1), 14, DOI: 10.5334/jors.309。

#### 常用公开参数集溯源与适用边界

| PyBaMM 参数集 | 对象 / 化学体系 | 原始文献与关键说明 | 适用场景与注意 |
|---|---|---|---|
| **`Chen2020`** | LG M50（21700，NMC811/石墨，5 Ah） | Chen et al., *J. Electrochem. Soc.* 167(8):080534 (2020) | 多尺度参数化方法学基准；作者明确声明这些参数并非某量产电芯的真实保证值，仅用于拟合/复现实验数据 |
| **`Prada2013`** | 2.3 Ah LFP/石墨电芯 | Prada et al., *J. Electrochem. Soc.* 159(9):A1508–A1519 (2012)；原参数集缺少石墨/LFP OCP，PyBaMM 以 `Chen2020` 石墨 OCP 与 `Afshar2017` LFP OCP 补齐 | LFP 电芯简化电化学-热模型与快充研究 |
| **`Ecker2015`** | Kokam SLPB 75106100（NMC/石墨软包） | Ecker et al., *J. Electrochem. Soc.* 162(9):A1836–A1848 & A1849–A1857 (2015) | 含热物性参数；用于软包电芯电-热耦合验证 |
| **`OKane2022`** | LG M50（5 Ah） | O'Kane et al., *Phys. Chem. Chem. Phys.* 24(13):7909–7922 (2022)；析锂参数基于 O'Kane et al., *J. Electrochem. Soc.* 167(9):090540 (2020)；基础参数基于 `Chen2020` | 耦合 SEI 生长、析锂/剥离、死锂、颗粒裂纹与 LAM，适合老化/快充析锂仿真 |
| **`ORegan2022`** | LG M50（5 Ah） | O'Regan, Planella, Widanage & Kendrick, *Electrochimica Acta* 425:140700 (2022)；电解液传输采用 Landesfeind & Gasteiger, *J. Electrochem. Soc.* 166(14):A3079–A3097 (2019) | 热-电化学参数集，适合温升/热边界与参数敏感性分析 |
| **`MolicelP45B_AboutEnergy2026`** | Molicel INR21700-P45B（NCA/石墨-SiOx） | About:Energy BPX 参数（Dickinson2026），经 AEPyBaMM 转换；电解液函数采用 Landesfeind2019 形式 | 需安装 `pybamm[bpx]`；动力学/传输参数为全电池拟合的有效值，用于 DFN 双相负极与接触电阻选项 |

> [!warning] 公共参数集不是“通用真值”
> 参数集高度依赖化学体系、电极配方、封装与温度范围，且多为实验拟合/有效值。跨体系迁移前必须核对化学体系、模型选项（如双相负极、迟滞、接触电阻）与文献标定工况，并用本库 [[同行评审公开电芯物理参数基准集-PyBaMM实测库]] 做交叉验证。

### 1.2 其他值得关注的开源项目
| 项目 | 定位与核心特点 | 适用参考点 |
|---|---|---|
| **BattMo**（MATLAB / Julia / Python） | 挪威 SINTEF 开源，支持 1D/2D/3D 空间电化学-热耦合仿真 | 需要研究大电芯极耳电流不均与 3D 温度梯度时参考 |
| **BEEP**（Battery Evaluation and Early Prediction，TRI 丰田研究院） | 面向大规模循环测试原始数据的自动化 ETL、结构化校验、特征工程与早期寿命预测流水线 | 参考其测试数据清洗 Schema 与自动化特征提取工程设计 |
| **BatteryML**（微软研究院开源） | 统一封装多个公开电池寿命数据集与传统 ML/深度学习基线的 Benchmark 框架 | 对比不同寿命预测模型与标准化切分验证时极好用 |
| **pyDRTtools / impedance.py** | 开源 Python EIS 等效电路拟合与 DRT 弛豫时间分布反卷积工具 | 直接用于 [[电化学表征核心方法-dQdV-EIS-GITT|EIS 数据自动化批处理]] |

**开源项目引用与索引**：BatteryML 见 Zhang, Gui, Zheng, Lu, Li & Bian (2024), “BatteryML: An Open-source Platform for Machine Learning on Battery Degradation”, ICLR 2024, arXiv:2310.14714（https://github.com/microsoft/BatteryML）；更多公开电池数据集索引见社区维护的 `pauljgasper/awesome-battery-data`（https://github.com/pauljgasper/awesome-battery-data）。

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
| **CoatingVision（Sampath et al., *Scientific Data* 13, 1333, 2026；DOI: 10.1038/s41597-025-06419-1）** | 公开学术发布（Argonne National Laboratory） | **2200+ 张带标注锂电极片涂布缺陷图像**（覆盖针孔、划痕、团聚、条纹等典型工业缺陷） | 极片 CV 检测模型结构预研、多尺度/类别不平衡损失函数对比的合规公开基准 |

---

## 3. 关联知识

- 如何把上述公开方法论落地到电芯研发具体课题见 [[AI在电芯研发中的典型范式-寿命预测-多因子耦合与视觉质检]]
- PyBaMM 背后的 P2D 控制方程见 [[电化学机理模型与等效电路模型-SPM-P2D-ECM]]

---

## 权威教材、标准与开源文献出处

### 教材与专著章节
- Newman & Thomas-Alyea, *Electrochemical Systems*, 3rd ed., Wiley, 2004：Ch. 22 “Porous Electrodes”（DFN/P2D 多孔电极理论基础）。
- Plett, *Battery Management Systems, Vol. I: Battery Modeling*, Artech House, 2015：Ch. 2 “Equivalent-Circuit Models”、Ch. 3 “Microscale Cell Models”、Ch. 4 “Continuum-Scale Cell Models”、Ch. 6 “Reduced-Order Models”、Ch. 7 “Thermal Modeling”。
- Plett, *Battery Management Systems, Vol. II: Equivalent-Circuit Methods*, Artech House, 2015：Ch. 3 “Battery-State Estimation”、Ch. 4 “Battery Health Estimation”。
- Hastie, Tibshirani & Friedman, *The Elements of Statistical Learning*, 2nd ed., Springer, 2009：Ch. 7 “Model Assessment and Selection”、Ch. 10 “Boosting and Additive Trees”、Ch. 15 “Random Forests”。

### 标准与法规
- **GB/T 34131-2023**《电力储能用电池管理系统》（2023-03-17 发布，2023-10-01 实施）：SOC/SOH 误差与数据接口规范。
- **GB/T 36276-2023**《电力储能用锂离子电池》（2023-12-28 发布，2024-07-01 实施）与 **GB 44240-2024**《电能存储系统用锂蓄电池和电池组 安全要求》（2024-07-24 发布，2025-08-01 实施）：公开测试数据与安全验证基准。
- **GB 38031-2020 / GB 38031-2025**《电动汽车用动力蓄电池安全要求》（GB 38031-2025 于 2026-07-01 实施）。
- **IEC 62660-1:2018**（性能）、**IEC 62660-2:2018**（可靠性与滥用）、**IEC 62660-3:2022**（安全）。
- **UL 9540A Ed.6**（ANSI/CAN/UL 9540A:2025）：储能系统热失控火蔓延测试方法。
- **EU 2023/1542**：Art. 14/Annex VII BMS SOH 数据接口与 Art. 13/77 数字电池护照（2027-02-18）。

### 同行评审论文、数据集与开源项目
- Doyle, Fuller & Newman (1993), “Modeling of Galvanostatic Charge and Discharge of the Lithium/Polymer/Insertion Cell”, *J. Electrochem. Soc.* 140(6), 1526–1533, DOI: 10.1149/1.2221597.
- Fuller, Doyle & Newman (1994), “Simulation and Optimization of the Dual Lithium Ion Insertion Cell”, *J. Electrochem. Soc.* 141(1), 1–10, DOI: 10.1149/1.2054684；同组 “Relaxation Phenomena in Lithium-Ion-Insertion Cells”, *J. Electrochem. Soc.* 141(4), 982–990, DOI: 10.1149/1.2054868.
- Marquis, Sulzer, Timms, Please & Chapman (2019), “An Asymptotic Derivation of a Single Particle Model with Electrolyte”, *J. Electrochem. Soc.* 166(15), A3693–A3706, DOI: 10.1149/2.0341915jes.
- Sulzer, Marquis, Timms, Robinson & Chapman (2021), “Python Battery Mathematical Modelling (PyBaMM)”, *Journal of Open Research Software* 9(1), 14, DOI: 10.5334/jors.309.
- Chen et al. (2020), “Development of Experimental Techniques for Parameterization of Multi-scale Lithium-ion Battery Models”, *J. Electrochem. Soc.* 167(8), 080534.
- Prada et al. (2012), “Simplified Electrochemical and Thermal Model of LiFePO4-Graphite Li-Ion Batteries for Fast Charge Applications”, *J. Electrochem. Soc.* 159(9), A1508–A1519, DOI: 10.1149/2.064209jes.
- Ecker et al. (2015), “Parameterization of a Physico-Chemical Model of a Lithium-Ion Battery: I. Determination of Parameters / II. Model Validation”, *J. Electrochem. Soc.* 162(9), A1836–A1848 / A1849–A1857.
- O'Kane et al. (2020), “Physical Origin of the Differential Voltage Minimum Associated with Lithium Plating in Li-Ion Batteries”, *J. Electrochem. Soc.* 167(9), 090540；O'Kane et al. (2022), “Lithium-ion battery degradation: how to model it”, *Phys. Chem. Chem. Phys.* 24(13), 7909–7922, DOI: 10.1039/D2CP00417H.
- O'Regan, Planella, Widanage & Kendrick (2022), “Thermal-electrochemical parameters of a high energy lithium-ion cylindrical battery”, *Electrochimica Acta* 425, 140700.
- Landesfeind & Gasteiger (2019), “Temperature and Concentration Dependence of the Ionic Transport Properties of Lithium-Ion Battery Electrolytes”, *J. Electrochem. Soc.* 166(14), A3079–A3097.
- Severson et al. (2019), “Data-driven prediction of battery cycle life before capacity degradation”, *Nature Energy* 4(5), 383–391, DOI: 10.1038/s41560-019-0356-8.
- Attia et al. (2020), “Closed-loop optimization of fast-charging protocols for batteries with machine learning”, *Nature* 578, 397–402, DOI: 10.1038/s41586-020-1994-5.
- Zhang, Gui, Zheng, Lu, Li & Bian (2024), “BatteryML: An Open-source Platform for Machine Learning on Battery Degradation”, ICLR 2024, arXiv:2310.14714, DOI: 10.48550/arXiv.2310.14714；GitHub: https://github.com/microsoft/BatteryML
- `pauljgasper/awesome-battery-data`: https://github.com/pauljgasper/awesome-battery-data
- Sampath, Lee, Miller, Paulson, Zhang & Ward (2026), “A Defect Dataset for Electrode Coating Manufacturing”（CoatingVision）, *Scientific Data* 13, 1333, DOI: 10.1038/s41597-025-06419-1.

### 来源许可与知识库互链
- 本页含 life908 核验条目的部分按 **CC BY 4.0** 署名：**Wen Xu (徐汶), life908/china-manufacturing-knowledge-base**（https://creativecommons.org/licenses/by/4.0/legalcode）。
- 教材与文献总导读：[[电化学经典教材与权威文献导读索引]]
- 公开物性参数基准：[[同行评审公开电芯物理参数基准集-PyBaMM实测库]]
- 安全强标与法规全景：[[全球锂电安全强标-认证法规与数字电池护照全景]]

---

## 内部业务映射与补充（内网填写区）

> [!tip] 建议在公司本机补充
> - [ ] 公司内网私有 PyPI 镜像里是否已包含 `pybamm`、`scikit-learn`、`shap`、`optuna`、`lightgbm` 等常用科学计算包
> - [ ] 内部对应 BEEP / BatteryML 角色的测试数据清洗工具与统一数据 Schema
> - [ ] 哪些开源算法思路（如 $\Delta Q(V)$ 特征、贝叶斯优化快充/配方探索）可直接迁移到当前课题
