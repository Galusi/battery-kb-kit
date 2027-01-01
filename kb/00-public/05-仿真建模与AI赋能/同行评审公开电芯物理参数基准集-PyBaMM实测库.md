---
title: "同行评审公开电芯物理参数基准集：PyBaMM 实测库"
scope: public
aliases: ["PyBaMM参数集", "电芯物理参数基准", "Chen2020", "OKane2022", "Ecker2015", "Prada2013", "MolicelP45B", "LG M50", "Kokam"]
tags: [pybamm, parameters, benchmark, electrochemistry, p2d, dfn, cell-design]
updated: "2027-01-01"
summary: "逐字核对 pybamm-team/PyBaMM 六个同行评审公开参数集（Chen2020 / Chen2020_composite / Prada2013 / OKane2022 / Ecker2015 / MolicelP45B）的精确电极几何、固相、动力学、电解液与热参数及 OCP 解析表达式，供仿真与设计对标"
---

# 同行评审公开电芯物理参数基准集：PyBaMM 实测库

> [!info] 数据出处与许可证
> 本文所有数值**逐字提取自开源项目 `pybamm-team/PyBaMM`（BSD-3-Clause）** 的 `pybamm/input/parameters/lithium_ion/` 参数文件（`Chen2020.py`、`Chen2020_composite.py`、`Prada2013.py`、`OKane2022.py`、`Ecker2015.py`、`MolicelP45B_AboutEnergy2026.py` 及其伴生 `MolicelP45B_AboutEnergy2026_bpx.json`）。文中引用格式与 docstring 一致；DOI 仅标注上游原文明确给出者。**未猜测任何数值。**

---

## 1. 六个参数集总览

| 参数集 | 电芯体系 | 形态 / 标称容量 | 模型定位 | 上游出处 |
| :--- | :--- | :--- | :--- | :--- |
| **Chen2020** | NMC（LG M50 高镍）/ 石墨 | 圆柱 21700 · **5.0 Ah** | DFN 基线（单相石墨负极） | Chen et al. *J. Electrochem. Soc.* 167 (2020) 080534 |
| **Chen2020_composite** | NMC / **石墨 + SiOx 两相负极** | 圆柱 21700 · 5.0 Ah | DFN（复合负极） | Ai2022（基于 Chen2020）+ Verbrugge2015 |
| **Prada2013** | LFP（A123）/ 石墨 | 软包 · **2.3 Ah** | DFN 基线 | Prada et al. *J. Electrochem. Soc.* 160 (2013) A616 |
| **OKane2022** | NMC（LG M50）/ 石墨 | 圆柱 21700 · 5.0 Ah | **耦合老化 DFN**（SEI+析锂+开裂+堵孔） | O'Kane et al. *PCCP* 24 (2022) 7909 |
| **Ecker2015** | NCO / 石墨（Kokam SLPB 75106100） | 软包 · **0.15625 Ah** | DFN（热电化学全参数化） | Ecker et al. *J. Electrochem. Soc.* 162 (2015) A1836/A1849 |
| **MolicelP45B_AboutEnergy2026** | NCA / **石墨-SiOx**（Molicel INR21700-P45B） | 圆柱 21700 · **4.5 Ah** | DFN（双相负极 + 迟滞 OCP） | About:Energy BPX（Dickinson2026）+ Landesfeind2019 |

---

## 2. 电极与隔膜几何参数对比（精确值）

| 参数 | Chen2020 | Chen2020_composite | Prada2013 | OKane2022 | Ecker2015 | MolicelP45B |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 负极厚度 [µm] | 85.2 | 85.2 | 34 | 85.2 | 74 | **51** |
| 正极厚度 [µm] | 75.6 | 75.6 | 80 | 75.6 | 54 | **40** |
| 隔膜厚度 [µm] | 12 | 12 | 25 | 12 | 20 | **12** |
| 负极集流体厚度 [µm] | 12 | 12 | — | 12 | 14 | — |
| 正极集流体厚度 [µm] | 16 | 16 | — | 16 | 15 | — |
| 负极孔隙率 | 0.25 | 0.25 | 0.36 | 0.25 | 0.329 | **0.27325** |
| 正极孔隙率 | 0.335 | 0.335 | 0.426 | 0.335 | 0.296 | **0.20608** |
| 隔膜孔隙率 | 0.47 | 0.47 | 0.45 | 0.47 | 0.508 | **0.47** |
| 负极活性物质体积分数 | 0.75 | 0.735（石墨）+ 0.015（SiOx） | 0.58 | 0.75 | 0.372403 | —（见下方分相） |
| 正极活性物质体积分数 | 0.665 | 0.665 | 0.374 | 0.665 | 0.40832 | — |
| 电极面积 / 尺寸 | 高 0.065 m × 宽 1.58 m | 同左 | 高 0.6 m × 宽 0.3 m（0.18 m²） | 同 Chen2020 | 高 0.101 m × 宽 0.085 m | **电极面积 0.1647 m²** |
| 电芯体积 [m³] | 2.42e-05 | 2.42e-05 | — | 2.42e-05 | 1.52e-06 | **2.4514e-05** |

> 注：`—` 表示该参数集未提供该项。Chen2020 / Chen2020_composite / OKane2022 的电极面积由「高 0.065 m × 宽 1.58 m」给出，对应 21700 卷芯展开几何。

---

## 3. 活性材料固相参数（精确值）

| 参数 | Chen2020 | Chen2020_composite | Prada2013 | OKane2022 | Ecker2015 | MolicelP45B |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 负极 $c_{s,max}$ [mol/m³] | 33133 | 28700（石墨）/ 278000（SiOx） | 30555 | 33133 | 31920 | **30526（石墨）/ 125330（SiOx）** |
| 正极 $c_{s,max}$ [mol/m³] | 63104 | 63104 | 22806 | 63104 | 48580 | **49334（NCA）** |
| 负极颗粒半径 [µm] | 5.86 | 5.86（石墨）/ 1.52（SiOx） | 5.0 | 5.86 | 13.7 | **5.78（石墨）/ 5.78（SiOx）** |
| 正极颗粒半径 [µm] | 5.22 | 5.22 | **0.05（50 nm）** | 5.22 | 6.5 | **6.38（NCA）** |
| 负极 $D_s$ [m²/s] | 3.3e-14（常量） | 5.5e-14（石墨）/ 1.67e-14（SiOx） | 3e-15（常量） | 3.3e-14（含 Arrhenius） | 8.4e-13·e^(−11.3·sto) + 8.2e-15 | **6.1788e-14（石墨）/ 7.5137e-14（SiOx）** |
| 正极 $D_s$ [m²/s] | 4e-15（常量） | 4e-15（常量） | **5.9e-18（常量）** | 4e-15（含 Arrhenius） | 3.7e-13 − 3.4e-13·e^(−12·(sto−0.62)²) | **1.0991e-13（NCA）** |
| 负极固相扩散活化能 $E_{D_s}$ [J/mol] | —（常量） | —（常量） | —（常量） | **3.03e4** | **3.03e4** | **107490（石墨）/ 62702（SiOx）** |
| 正极固相扩散活化能 $E_{D_s}$ [J/mol] | —（常量） | —（常量） | —（常量） | **2.5e4** | **8.06e4** | **7214.4（NCA）** |

> 注意 OKane2022 的负/正极 $D_s$ 在 Chen2020 常量基础上补入 Arrhenius 温度依赖（负极为 Ecker2015 的 3.03e4；正极 2.5e4，据 O'Kane2022/Cabanero2018）；Chen2020 / Chen2020_composite 中 $D_s$ 无温度依赖。

---

## 4. 界面反应动力学（交换电流 / 反应速率常数，精确值）

| 参数 | Chen2020 | Chen2020_composite | Prada2013 | OKane2022 | Ecker2015 | MolicelP45B |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 负极 $m_{ref}$ [(A/m²)(m³/mol)^1.5] | 6.48e-7 | 6.48e-7（石墨）；6.48e-7×(28700/278000)（SiOx） | 6.48e-7（借 Chen2020 石墨） | 6.48e-7 | 1.11e-10 × F | 反应速率常数 3.3109e-05 [mol/m²/s]（石墨） |
| 负极反应活化能 $E_r$ [J/mol] | 35000 | 35000 | 35000 | 35000 | **53400** | **20125（石墨）/ 20103（SiOx）** |
| 正极 $m_{ref}$ [(A/m²)(m³/mol)^1.5] | 3.42e-6 | 3.42e-6 | 6e-7（LFP，kashkooli2017） | 3.42e-6 | 3.01e-11 × F | 反应速率常数 8.7128e-05 [mol/m²/s]（NCA） |
| 正极反应活化能 $E_r$ [J/mol] | 17800 | 17800 | **39570** | 17800 | **4.36e4** | **31062（NCA）** |
| 电荷转移系数 α | 0.5 | 0.5 | 0.5 | 0.5 | —（Ecker 用 k_ref 形式） | —（BPX 用反应速率常数形式） |
| 双电层电容 [F/m²] | 0.2 | 0.2 | 0.2 | 0.2 | — | — |

> Ecker2015 的交换电流密度写法为 `m_ref = F · k_ref`，即 $k_{ref}$（石墨）= 1.11e-10 m/s、$k_{ref}$（NCO）= 3.01e-11 m/s；MolicelP45B 采用 BPX 的「反应速率常数 [mol/m²/s]」+ 表面化学计量比前乘因子，负/正极交换电流密度仅依赖表面化学计量比与温度（不依赖电解液浓度）。

---

## 5. 电解液输运参数（精确值）

| 参数 | Chen2020 | Chen2020_composite | Prada2013 | OKane2022 | Ecker2015 | MolicelP45B |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 初始电解液浓度 $c_e$ [mol/m³] | 1000 | 1000 | 1200 | 1000 | 1000 | **1000** |
| 阳离子迁移数 $t_+$ | 0.2594 | 0.2594 | 0.36 | 0.2594 | 0.26 | **浓度×温度多项式（crosspoly）** |
| 热力学因子 $(1−t_+)(1+\partial\ln f/\partial\ln c)$ | 1.0 | 1.0 | 1.0 | 1.0 | 1.0 | **crosspoly 多项式** |
| 电解液扩散系数 $D_e$ [m²/s] | Nyman2008（无温度依赖） | 同左 | 2e-10（常量） | Nyman2008 × Arrhenius（E=17000） | 由电导率推导（Nernst–Einstein 型） | **Landesfeind2019_diff（p1=1.7648e-08, p2=0.45639, p3=−1031.3, p4=−321.94）** |
| 电解液电导率 $\sigma_e$ [S/m] | Nyman2008（无温度依赖） | 同左 | Prada2013 多项式（mol/L） | Nyman2008 × Arrhenius（E=17000） | Ecker2015 多项式（E_k_e=1.71e4） | **Landesfeind2019_cond（p1=0.0521, p2=228.0, p3=−1.06, p4=0.353, p5=−0.00359, p6=0.00148）** |

### 5.1 关键解析函数（逐字）
- **Nyman2008 扩散系数**（Chen2020 / Chen2020_composite）：$D_e = 8.794\times10^{-11}(c/1000)^2 - 3.972\times10^{-10}(c/1000) + 4.862\times10^{-10}$。
- **Nyman2008 电导率**：$\sigma_e = 0.1297(c/1000)^3 - 2.51(c/1000)^{1.5} + 3.329(c/1000)$。
- **Prada2013 电导率**（$c$ 以 mol/L）：$\sigma_e = (4.1253\times10^{-4} + 5.007c - 4721.2c^2 + 1.5094\times10^{6}c^3 - 1.6018\times10^{8}c^4)\times10^3$。
- **Ecker2015 电导率**（$c_m=10^{-3}c_e$，25 ℃ 基准）：$\sigma_{e,296} = 0.2667c_m^3 - 1.2983c_m^2 + 1.7919c_m + 0.1726$，再乘温度项 $E_{k_e}=1.71\times10^{4}$。
- **Landesfeind2019 形式**（MolicelP45B）：扩散 $D_e=p_1 e^{p_2 c}e^{p_3/T}e^{p_4 c/T}$（$c$ 以 mol/L）；电导 $\sigma_e = A\cdot B / C$，其中 $A=p_1(1+T-p_2)c$、$B=1+p_3\sqrt{c}+p_4 c(1+p_5 e^{1000/T})$、$C=1+c^4 p_6 e^{1000/T}$。

---

## 6. 热物性参数（精确值，部分参数集）

| 参数 | Chen2020 / OKane2022 | Ecker2015 | MolicelP45B |
| :--- | :--- | :--- | :--- |
| 参考温度 [K] | 298.15 | 296.15（导热 296 K） | 298.15 |
| 总换热系数 [W/m²/K] | 10.0 | 10.0 | **0（BPX 缺省）** |
| 负极密度 [kg/m³] | 1657 | 1555 | — |
| 正极密度 [kg/m³] | 3262 | 2895 | — |
| 负极比热 [J/kg/K] | 700 | 1437 | — |
| 正极比热 [J/kg/K] | 700 | 1270 | — |
| 负极导热 [W/m/K] | 1.7 | 1.58 | — |
| 正极导热 [W/m/K] | 2.1 | 1.04 | — |
| 隔膜密度 / 比热 / 导热 | 397 / 700 / 0.16 | 1017 / 1978 / 0.34 | — |
| 电芯密度 [kg/m³] | — | — | **2721.9777** |
| 电芯比热 [J/kg/K] | — | — | **790** |
| 电芯散热面积 [m²] | 0.00531 | 0.0172 | **0.005345** |
| 接触电阻 [Ω] | 0 | 0 | **0.00241** |

---

## 7. 开路电位 OCP 解析表达式（逐字）

### 7.1 Chen2020（LG M50）
- **石墨负极**：
  $$U_{n} = 1.9793\,e^{-39.3631\,x} + 0.2482 - 0.0909\tanh\bigl(29.8538(x-0.1234)\bigr) - 0.04478\tanh\bigl(14.9159(x-0.2769)\bigr) - 0.0205\tanh\bigl(30.4444(x-0.6103)\bigr)$$
- **NMC 正极**：
  $$U_{p} = -0.8090\,x + 4.4875 - 0.0428\tanh\bigl(18.5138(x-0.5542)\bigr) - 17.7326\tanh\bigl(15.7890(x-0.3117)\bigr) + 17.5842\tanh\bigl(15.9308(x-0.3120)\bigr)$$

### 7.2 Chen2020_composite（SiOx，Verbrugge/Mark2016，JES 163(2):A262）
- **硅嵌锂（lithiation）**：$U = \sum_{i=1}^{7} p_i x^{8-i} + p_8 + 10^{-4}(1/x + 1/(x-1))$，其中 $\{p\}=\{-96.63, 372.6, -587.6, 489.9, -232.8, 62.99, -9.286, 0.8633\}$。
- **硅脱锂（delithiation）**：$U = \sum_{i=1}^{7} p_i x^{8-i} + p_8$（**无** $10^{-4}$ 正则项），其中 $\{p\}=\{-51.02, 161.3, -205.7, 140.2, -58.76, 16.87, -3.792, 0.9937\}$。
- 复合负极默认取二者平均（`silicon_ocp_average_Mark2016`）。

### 7.3 Prada2013（LFP，Afshar2017，arXiv:1709.03970）
- **LFP 正极**：$U_{p} = 3.4077 - 0.020269\,x + 0.5\,e^{-150 x} - 0.9\,e^{-30(1-x)}$。
- 石墨负极 OCP 借 Chen2020（Prada2013 原文未给）。

### 7.4 Ecker2015（NCO/石墨，WebPlotDigitizer + gnuplot 拟合）
- **石墨负极**：$U_n = 0.716502\,e^{-369.028 x} + 0.12193\,e^{-35.6478(x-0.0530947)} - 0.0189193\tanh(21.1967(x-0.196176)) - 0.0169644\tanh(27.1365(x-0.312832)) - 0.0199313\tanh(28.5697(x-0.614221)) - 0.931153\,e^{36.328(x-1.10743)} + 0.140031$。
- **NCO 正极**：$U_p = -2.35211\,x - 0.0747061\tanh(31.886(x-0.0219921)) + 6.34984\tanh(2.66395(x-0.174352)) - 0.640243\tanh(5.48623(x-0.439245)) - 3.82383\tanh(4.12167(x-0.176187)) - 0.0542123\tanh(18.2919(x-0.762272)) + 4.23285$。

### 7.5 MolicelP45B（NCA/石墨-SiOx，查表 OCP）
- 石墨、SiOx、NCA 的 OCP 均为**离散查表（x-y 插值）**；SiOx 额外提供 `OCP (lithiation)` 与 `OCP (delithiation)` 双支及**迟滞衰减常数 24.677**（`one-state hysteresis`）。

---

## 8. OKane2022 耦合老化机理参数（LG M50，精确值）

| 机理 | 关键参数 | 精确值 |
| :--- | :--- | :--- |
| **SEI 生长** | 初始 SEI 厚度 / 裂纹上初始 SEI | 5e-09 m / 5e-13 m（≈0） |
| | SEI 生长活化能 | **38000 J/mol**（Chen2020 为 0） |
| | SEI 反应交换电流密度 / 电阻率 | 1.5e-07 A/m² / 200000 Ω·m |
| | SEI 偏摩尔体积 / 溶剂扩散系数 | 9.585e-05 m³/mol / 2.5e-22 m²/s |
| **析锂 / 死锂** | 锂金属偏摩尔体积 / 析锂动力学速率常数 | 1.3e-05 m³/mol / 1e-09 m/s |
| | 析锂转移系数 / 典型析锂浓度 | 0.65 / 1000 mol/m³ |
| | 死锂衰减常数 | 1e-06 s⁻¹ |
| **颗粒开裂（Paris 定律）** | 开裂速率常数 $k_{cr}$ | 3.9e-20 m/(Pa·m^0.5)^m |
| | Paris 常数 b / m | 1.12 / 2.2 |
| | 初始裂纹长度 / 宽度 / 单位面积裂纹数 | 2e-08 m / 1.5e-08 m / 3.18e15 m⁻² |
| | 负极 / 正极临界应力 | 6e7 Pa（60 MPa）/ 3.75e8 Pa（375 MPa） |
| **颗粒开裂（力学）** | 负极杨氏模量 / 泊松比 | 1.5e10 Pa / 0.3 |
| | 正极杨氏模量 / 泊松比 | 3.75e11 Pa / 0.2 |
| | 负极 / 正极偏摩尔体积 | 3.1e-06 / 1.25e-05 m³/mol |
| **LAM（活性物质损失）** | LAM 比例项 / 指数项 | 2.7778e-07 s⁻¹ / 2.0 |

> 原 docstring 明确提示：OKane2022 中「锂摩尔数 / SEI 摩尔数」= 1.0（非物理值，忠于原文），且 SEI 参数是**为拟合观测实验数据而设的示例值**，不代表真实物性。

---

## 9. 完整文献引用与 DOI（源自 PyBaMM docstring / BPX）

- **Chen2020**：Chang-Hui Chen, Ferran Brosa Planella, Kieran O'Regan, Dominika Gastol, W. Dhammika Widanage, Emma Kendrick. "Development of Experimental Techniques for Parameterization of Multi-scale Lithium-ion Battery Models." *Journal of the Electrochemical Society* 167 (2020): 080534.
- **Ai2020（开裂力学，含 DOI）**：Ai, W., Kraft, L., Sturm, J., Jossen, A., & Wu, B. (2020). "Electrochemical Thermal-Mechanical Modelling of Stress Inhomogeneity in Lithium-Ion Pouch Cells." *J. Electrochem. Soc.* 167(1), 013512. **DOI: 10.1149/2.0122001JES**（上游 docstring 唯一明示 DOI）。
- **Verbrugge2015（Si OCP）**：Verbrugge M, Baker D, Xiao X. "Formulation for the treatment of multiple electrochemical reactions and associated speciation for the Lithium-Silicon electrode." *J. Electrochem. Soc.* 163(2): A262 (2015).
- **Prada2013**：Prada, E., Di Domenico, D., Creff, Y., Bernard, J., Sauvant-Moynot, V., & Huet, F. (2013). "A simplified electrochemical and thermal aging model of LiFePO4-graphite Li-ion batteries." *J. Electrochem. Soc.* 160(4), A616. （LFP OCP 取自 Afshar2017 arXiv:1709.03970；LFP 交换电流取自 Kashkooli2017 *J. Appl. Electrochem.* 47(3), 281-293。）
- **OKane2022**：Simon E. J. O'Kane, Weilong Ai, Ganesh Madabattula, Diega Alonso-Alvarez, Robert Timms, Valentin Sulzer, Jaqueline Sophie Edge, Billy Wu, Gregory J. Offer, Monica Marinescu. "Lithium-ion battery degradation: how to model it." *Phys. Chem. Chem. Phys.* 24(13) (2022): 7909-7922.
- **OKane2020（析锂）**：O'Kane, S.E.J., Campbell, I.D., Marzook, M.W.J., Offer, G.J., Marinescu, M. "Physical origin of the differential voltage minimum associated with lithium plating in Li-ion batteries." *J. Electrochem. Soc.* 167(9) (2020): 090540.
- **Ecker2015（i/ii）**：Ecker, Madeleine, et al. "Parameterization of a physico-chemical model of a lithium-ion battery i. determination of parameters." *J. Electrochem. Soc.* 162.9 (2015): A1836-A1848；同刊 ii. "model validation" A1849-A1857。
- **Richardson2020**：Richardson, Giles, et al. "Generalised single particle models for high-rate operation of graded lithium-ion electrodes." *Electrochimica Acta* 339 (2020): 135862.
- **Nyman2008**：A. Nyman, M. Behm, G. Lindbergh. "Electrochemical characterisation and modelling of the mass transport phenomena in LiPF6-EC-EMC electrolyte." *Electrochim. Acta* 53(22) (2008): 6356–6365.
- **MolicelP45B（Dickinson2026）**：About:Energy, "Parameterisation of Molicel P45B 4.5 Ah NCA|graphite-SiOx cylindrical cell", May 2026. **DOI: 10.1149/1945-7111/aea1c1**。
- **Landesfeind2019（电解液，含 DOI）**：Landesfeind & Gasteiger, electrolyte functional forms. **DOI: 10.1149/2.0571912jes**。

> 除 Ai2020、MolicelP45B、Landesfeind2019 外，其余论文的 DOI 未出现在上游 docstring，本文不臆造；可按期刊/卷/页在出版社官网精确解析。

---

## 10. 相关公开文档速查

- [[电芯核心设计参数字典]] — 孔隙率、压实、NP 比等设计参数与本文电极几何的换算
- [[电化学机理模型与等效电路模型-SPM-P2D-ECM]] — 上述参数如何进入 SPM/P2D 控制方程
- [[析锂与电池老化失效机理]] — OKane2022 析锂/SEI/LAM 参数背后的物理机理
- [[电化学经典教材与权威文献导读索引]] — 参数溯源到 Newman/Bard 原书的导读
- [[开源电池工具与数据集全景-PyBaMM与寿命数据集]] — PyBaMM 架构与其余参数集（Marquis2019 等）
