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

---

## 3. 电芯产热物理基础：Bernardi 产热方程

做热管理边界校核、快充温升预测与安全边界分析时，最经典的能量守恒产热公式是 **Bernardi 方程**：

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

## 内部业务映射与补充（内网填写区）

> [!tip] 建议在公司本机补充
> - [ ] 内部快充 MAP 标定的温度网格、SOC 阶梯划分习惯与拆解无析锂验证标准
> - [ ] 内部 SOP 参数表规定的脉冲时间窗口（如 2s / 10s / 30s / 持续）与 EOL 降额系数口径
> - [ ] 热仿真/温升模型中常用电芯比热容 $c_p$ 与各向异性导热系数的内部参考值
