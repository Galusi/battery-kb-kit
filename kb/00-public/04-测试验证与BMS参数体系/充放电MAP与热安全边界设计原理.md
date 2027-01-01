---
title: "充放电 MAP 与热安全边界设计原理"
scope: public
aliases: ["充放电MAP", "快充MAP", "SOP", "产热方程", "Bernardi", "功率边界"]
tags: [bms, fast-charge, map, sop, thermal, safety]
updated: 2026-12-31
summary: "详解快充阶梯 MAP 如何基于析锂电位与极化约束推导、SOP 瞬时/持续功率多约束计算方法，以及 Bernardi 电芯产热物理方程"
---

# 充放电 MAP 与热安全边界设计原理

**充放电 MAP** 决定了整车的“快充体验（如 10%→80% 充几分钟）”和“动力加速/回收体验（SOP 峰值功率）”，同时也是守住**不析锂、不过压、不过温**安全底线的核心控制表。

---

## 1. 阶梯快充 MAP 的推导原理（以不析锂为核心约束）

传统 CC-CV（恒流-恒压）充电在低 SOC 段保守、高 SOC 段易析锂；现代超快充电芯普遍采用 **MSCC（多阶梯恒流）** 或 **基于 SOC/电压查表的动态电流 MAP**。

### 1.1 四重约束共同包络出许用充电电流 $I_{\text{chg,max}}(T, \text{SOC})$
1. **析锂约束（最核心瓶颈，主导低温与中高 SOC）**：保证充电过程中负极界面电位始终留有安全余量（如 $\phi_{s,n} - \phi_{e,n} \ge \phi_{\text{margin}} > 0\text{ V vs Li/Li}^+$）。可通过 [[电化学表征核心方法-dQdV-EIS-GITT|三电极实测]] + [[电化学机理模型与等效电路模型-SPM-P2D-ECM|P2D 机理仿真]] 精确标定，并经低温/常温快充循环拆解验证无析锂。
2. **上限电压约束（主导高 SOC）**：充电端电压 $V(t) = U_{\text{OCV}} + I \cdot \text{DCR}_{\text{chg}} \le V_{\max}$，防止正极过脱锂与电解液氧化产气。
3. **热平衡约束（主导高温与持续大倍率）**：电芯发热量不可超过整车液冷系统散热上限，控制电芯最高温度与极耳温升不触发热失控或加速高温老化。
4. **寿命老化余量（BOL → EOL 降额）**：随循环老化（SOH 下降、DCR 增长、有效 NP 比收窄），BMS 需要按 SOH 维度对原始快充 MAP 做平滑降额，避免老车快充析锂跳水。

### 1.2 典型快充 MAP 的定性形态
- **低温区（$<0^\circ\text{C}$）**：严禁大电流快充（很多策略在 $<0^\circ\text{C}$ 仅允许极小电流或先启动脉冲自加热/液热把电芯预热到 $10\text{–}15^\circ\text{C}$ 以上再放开倍率）；
- **最佳温区（$20^\circ\text{C}\sim 45^\circ\text{C}$）**：低中 SOC 段（如 10%–50%）放开最高峰值倍率（2C–5C+），随后按 SOC 分阶梯平滑降流，进入 80% 以上后大幅降流以规避析锂与过压；
- **高温区（$>45^\circ\text{C}$）**：主动降功率限流，防止高温叠加焦耳热导致热累积失控。

---

## 2. SOP（State of Power）多约束功率边界计算

BMS 在线实时计算未来 $\Delta t$（如 10 s 峰值加速 / 30 s 持续超车 / 10 s 制动回收）内电芯允许的最大放电与充电功率，取以下 **4 个约束的交集最小值**：

### 2.1 电压约束电流
基于 [[OCV-SOC与HPPC脉冲内阻测试辨识原理|HPPC 等效直流内阻]] $\text{DCR}(\Delta t)$（或 2RC 状态空间预测方程）：

$$I_{\text{dis}}^{\text{volt}} = \frac{U_{\text{OCV}}(\text{SOC}) - V_{\min}}{\text{DCR}_{\text{dis}}(T, \text{SOC}, \Delta t)}, \qquad I_{\text{chg}}^{\text{volt}} = \frac{V_{\max} - U_{\text{OCV}}(\text{SOC})}{\text{DCR}_{\text{chg}}(T, \text{SOC}, \Delta t)}$$

### 2.2 SOC 窗口约束电流（防脉冲末过放/过充）
$$I_{\text{dis}}^{\text{SOC}} = \frac{(\text{SOC} - \text{SOC}_{\min}) \cdot C_{\text{act}} \cdot 3600}{\Delta t}, \qquad I_{\text{chg}}^{\text{SOC}} = \frac{(\text{SOC}_{\max} - \text{SOC}) \cdot C_{\text{act}} \cdot 3600}{\Delta t}$$

### 2.3 最终许用电流与功率
再与**硬件/极耳/析锂/温度查表电流上限** $I_{\max}^{\text{design}}(T, \text{SOC})$ 取最小值：

$$I_{\text{dis,allow}} = \min\left(I_{\text{dis}}^{\text{volt}},\; I_{\text{dis}}^{\text{SOC}},\; I_{\text{dis}}^{\text{design}}\right), \qquad P_{\text{dis,max}} = I_{\text{dis,allow}} \cdot V_{\text{pred}}(\Delta t)$$

> [!note] SOP 与热安全标准对齐
> - **方法学**：上述“电压约束电流取最小值”的 SOP 框架对应 Plett *Battery Management Systems, Vol. II* Ch. 6 “Voltage-Based Power-Limit Estimation”；脉冲功率边界输入来自 USABC/FreedomCAR HPPC 测试手册（见 [[OCV-SOC与HPPC脉冲内阻测试辨识原理]]）；热容/热模型与 Bernardi 产热校核参见 Plett *Vol. I* Ch. 7。
> - **标准约束**：储能 BMS 的 SOC/SOP/保护策略需满足 **GB/T 34131-2023**；电芯安全边界需通过 **GB 44240-2024**（浅刺、过充、热失控/热扩散）与 **GB/T 36276-2023**（绝热温升、循环）验证；动力场景对齐 **GB 38031-2020/2025** 与 **IEC 62660-1/-2/-3**；储能系统热失控传播按 **UL 9540A Ed.6**（ANSI/CAN/UL 9540A:2025）分级验证；出口欧盟还需满足 **EU 2023/1542** Annex V 固定式储能安全测试、Art. 14 BMS SOH 数据开放与 Art. 13/77 数字电池护照。

---

## 3. 电芯产热物理基础：Bernardi 产热方程

做热管理边界校核、快充温升预测与安全边界分析时，最经典的能量守恒产热公式是 **Bernardi 方程**（Bernardi, Pawlikowski & Newman, *J. Electrochem. Soc.* 132(1):5–12, 1985）：

$$\dot{Q}_{\text{total}} = \underbrace{I \left(U_{\text{OCV}} - V_{\text{term}}\right)}_{\dot{Q}_{\text{irrev}} \text{ 不可逆极化/焦耳热 } (\ge 0)} \;\;-\;\; \underbrace{I \cdot T \cdot \frac{\partial U_{\text{OCV}}}{\partial T}}_{\dot{Q}_{\text{rev}} \text{ 可逆熵变热（可吸可放）}}$$

*(注：上式按**放电电流 $I > 0$** 约定；$T$ 为开尔文绝对温度 $\text{K}$。)*

- **不可逆热 $\dot{Q}_{\text{irrev}} \approx I^2 \cdot \text{DCR}$**：与电流**平方**成正比！因此 4C 快充的瞬时焦耳产热速率是 1C 的 **16 倍**，这也是超快充电芯必须死磕降内阻（极耳、电解液、导电剂）与双面液冷的根本物理原因。
- **可逆熵热 $\dot{Q}_{\text{rev}}$**：由材料熵系数 $\frac{\partial U_{\text{OCV}}}{\partial T}$（通常 $\pm 0.1\text{–}0.5\text{ mV/K}$）决定，小倍率下不可忽略（例如某些 SOC 区间充电吸热、放电放热）；大倍率下由 $I^2 R$ 不可逆热绝对主导。
- **瞬时绝热温升估算**（用于快速校核 10s 大脉冲或短路热冲击）：

$$\Delta T_{\text{adiabatic}} \approx \frac{\int \dot{Q}_{\text{total}}\,dt}{m_{\text{cell}} \cdot c_p}$$

---

## 4. 关联知识

- 驱动 SOP 计算的内阻矩阵见 [[OCV-SOC与HPPC脉冲内阻测试辨识原理]]
- BMS 侧保护阈值与 MAP 表格校验要点见 [[BMS核心交互参数体系全解]]
- 析锂触发电位判据见 [[析锂与电池老化失效机理]]

---

## 权威教材、标准与开源文献出处

### 教材与专著章节
- Plett, *Battery Management Systems, Vol. I: Battery Modeling*, Artech House, 2015：Ch. 2 “Equivalent-Circuit Models”、Ch. 7 “Thermal Modeling”（电芯热模型与产热）。
- Plett, *Battery Management Systems, Vol. II: Equivalent-Circuit Methods*, Artech House, 2015：Ch. 3 “Battery-State Estimation”、Ch. 4 “Battery Health Estimation”、Ch. 6 “Voltage-Based Power-Limit Estimation”（SOP 功率边界）。
- Newman & Thomas-Alyea, *Electrochemical Systems*, 3rd ed., Wiley, 2004：Ch. 22 “Porous Electrodes”（局部过电位与产热/析锂物理基础）。
- Bard & Faulkner, *Electrochemical Methods: Fundamentals and Applications*, 2nd ed., Wiley, 2001：Ch. 3 “Kinetics of Electrode Reactions”、Ch. 4 “Mass Transfer by Migration and Diffusion”。

### 标准与法规
- **GB/T 34131-2023**《电力储能用电池管理系统》（2023-03-17 发布，2023-10-01 实施）：SOC/SOE 误差、采样精度、三级告警与故障录波。
- **GB/T 36276-2023**《电力储能用锂离子电池》（2023-12-28 发布，2024-07-01 实施）：倍率性能、能量效率、绝热温升与循环寿命。
- **GB 44240-2024**《电能存储系统用锂蓄电池和电池组 安全要求》（2024-07-24 发布，2025-08-01 实施）：浅刺、过充、热失控与热扩散。
- **GB 38031-2020**《电动汽车用动力蓄电池安全要求》（及 **GB 38031-2025**，2026-07-01 实施）。
- **IEC 62660-1:2018**（性能）、**IEC 62660-2:2018**（可靠性与滥用）、**IEC 62660-3:2022**（安全）。
- **UL 9540A Ed.6**（ANSI/CAN/UL 9540A:2025）：储能系统热失控火蔓延分级测试。
- **EU 2023/1542**（Annex V 固定式储能安全参数测试、Art. 14 BMS SOH 数据接口、Art. 13/77 数字电池护照）。
- **USABC** *Electric Vehicle Battery Test Procedures Manual*, Rev. 2 (1996)；**FreedomCAR** *Battery Test Manual for Power-Assist Hybrid Electric Vehicles*, DOE/ID-11069 (2003)（HPPC 功率能力测试）。

### 同行评审论文与公开基准
- Bernardi, Pawlikowski & Newman (1985), “A General Energy Balance for Battery Systems”, *J. Electrochem. Soc.* 132(1), 5–12, DOI: 10.1149/1.2113792.
- Plett (2004), “Extended Kalman filtering for battery management systems of LiPB-based HEV battery packs: Part 1–3”, *J. Power Sources* 134(2), 252–292.
- Hu, Li & Peng (2012), “A comparative study of equivalent circuit models for Li-ion batteries”, *J. Power Sources* 198, 359–367.
- 公开参数集与基准见 [[同行评审公开电芯物理参数基准集-PyBaMM实测库]]。

### 来源许可与知识库互链
- 本页含 life908 核验条目的部分按 **CC BY 4.0** 署名：**Wen Xu (徐汶), life908/china-manufacturing-knowledge-base**（https://creativecommons.org/licenses/by/4.0/legalcode）。
- 教材与文献总导读：[[电化学经典教材与权威文献导读索引]]
- 公开物性参数基准：[[同行评审公开电芯物理参数基准集-PyBaMM实测库]]
- 安全强标与法规全景：[[全球锂电安全强标-认证法规与数字电池护照全景]]

---

## 内部业务映射与补充（内网填写区）

> [!tip] 建议在公司本机补充
> - [ ] 内部快充 MAP 标定的温度网格、SOC 阶梯划分习惯与拆解无析锂验证标准
> - [ ] 内部 SOP 参数表规定的脉冲时间窗口（如 2s / 10s / 30s / 持续）与 EOL 降额系数口径
> - [ ] 热仿真/温升模型中常用电芯比热容 $c_p$ 与各向异性导热系数的内部参考值
