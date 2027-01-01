---
title: "电芯研发流程与 A/B/C 样门禁体系"
scope: public
aliases: ["研发流程", "ABC样", "A样", "B样", "C样", "门禁体系", "EVT", "DVT", "PVT"]
tags: [process, development, gate-review, samples]
updated: 2026-12-31
summary: "梳理车规级动力电芯从需求输入、材料与参数设计、A/B/C 样迭代验证到量产放行（SOP）的全生命周期门禁与并行协作节点"
---

# 电芯研发流程与 A/B/C 样门禁体系

动力电芯研发周期通常长达 **12–24 个月**（受长循环寿命与车规可靠性验证时间制约），行业普遍采用与整车厂（OEM）同步的 **阶段门禁（Stage-Gate）+ A/B/C 样迭代** 体系，并与 Pack/BMS 团队开展**并行工程**。

---

> [!note] 门禁数值的规范锚点
> - 研发周期 12–24 个月、A/B/C 样“百~千 / 千~万 / 万颗以上”及循环 1500 圈等为行业经验量级；IATF 16949:2016 与 AIAG APQP 第 3 版（2024）规定的是阶段门禁、原型样件与产品批准流程（如 IATF 16949 8.3.4.3 原型样件、8.3.4.4 产品批准过程、8.5.1.1 控制计划），并未规定固定批量数字，样本量需由客户特殊要求、可靠性置信度与成本反推。
> - “CPK ≥1.33/1.67”是汽车行业常用的过程能力判据（量产稳态 Cpk ≥1.33、初始过程能力/PPAP 阶段常要求 Ppk ≥1.67，具体以顾客特殊要求与 AIAG SPC/PPAP 为准），不是电化学常数。
> - 公开参数集的实验表征工作流（如 `Chen2020` 用拆解、扣电、EIS、GITT 等建立多尺度参数）可作为“方案设计/参数表 v0”阶段的参考；参数锚点见 [[同行评审公开电芯物理参数基准集-PyBaMM实测库]]。

## 1. 全生命周期研发流程图

```mermaid
flowchart LR
    G0["需求输入 & 立项<br/>目标Wh/kg·快充·寿命·成本"] --> G1["方案设计与仿真<br/>材料选型·参数计算·BOM·初步BMS表"]
    G1 --> SA["A 样（概念/可行性验证）<br/>实验线小批 · 性能/安全摸底"]
    SA --> SB["B 样（设计冻结 & 工艺验证）<br/>中试线 · 全套国标/寿命/更新BMS表"]
    SB --> SC["C 样（量产线试产爬坡）<br/>量产线 · CPK良率/最终BMS冻结"]
    SC --> SOP["SOP 批量交付<br/>PPAP 签核与持续监控"]
```

---

## 2. 各阶段核心输入、验证重点与交付物

| 阶段 | 产线来源 | 批量规模（量级） | 核心验证目标 | 关键交付与并行协作节点 |
|---|---|---|---|---|
| **概念与方案设计** | 仿真 + 扣电/软包小试 | 实验室级 | 锁定化学体系、尺寸包络、能量/成本/碳排可行性；筛出主材候选 | 电芯设计方案书、**v0 版预测 BMS 参数表**（借用参考电芯 + 模型预测，支撑 BMS 提前建模） |
| **A 样（EVT 阶段）** | 研发试制线 | 百~千颗级 | 验证电化学体系与核心性能指标（容量、倍率、快充析锂边界、初步循环、安全摸底）是否达标；允许调整配方与设计参数 | A 样摸底测试报告、设计变更闭环、**更新版 BMS 参数表**（部分实测替换预测） |
| **B 样（DVT 阶段）** | 中试线 / 准量产线 | 千~万颗级 | **设计冻结（Design Freeze）**：完成全套车规性能、安全（如 [[动力电池公开测试标准与核心实验方法|GB 38031]]）、环境可靠性及长循环/存储验证；交付整车做冬夏标与路试 | 设计冻结评审、全套 DV 测试报告、**准冻结 BMS 参数表（含实测 OCV/HPPC/MAP）** |
| **C 样（PVT 阶段）** | 正式量产线 | 万颗以上 | **工艺冻结（Process Freeze）**：验证量产节拍、良率、关键工序 CPK（≥1.33/1.67）、批次一致性与自动化质检稳定性 | PV 报告、PPAP 生产件批准、**量产冻结版 BMS 参数表** |
| **SOP 量产** | 规模化量产基地 | 持续交付 | 稳定制造、降本提效、售后大数据健康监控与迭代 | 产线 SPC 监控、售后 SOH 追踪 |

---

> [!note] 制造与验证的工业口径参考（CC BY 4.0）
> - life908 04 汇总的公开产线口径（源自设备商案例与行业资料，非统一标准）：注液保液量精度约 ±0.5 g、化成控温约 25±1.5°C、老化静置 7–15 天测 OCV 压降算 K 值、分容后 ACR/绝缘耐压测试等；这些指标可支撑 A/B/C 样门禁表中的过程能力与 PPAP 审核项，但需按本厂设备与客户要求冻结（Wen Xu (徐汶), life908/china-manufacturing-knowledge-base,《04-材料工艺与成本》）。

## 3. 为什么「并行开发 + AI 数字化底座」在前期最值钱？

1. **周期倒逼**：等 B/C 样全套实测数据（如循环 1500 圈耗时半年以上）全部出齐再给 BMS 团队，整车开发必然延期。因此在 **立项 ~ A 样阶段** 就必须通过**历史参考电芯检索 + 性能预测模型 + 部分实测数据外推**，先给出高置信度的 [[BMS核心交互参数体系全解|BMS 参数表]]。
2. **试错成本指数级放大**：在概念设计阶段改一个面密度或 NP 比只需几分钟仿真；到 A 样改设计需要重新涂布试制数周；到 B 样冻结后再因析锂或膨胀超标变更设计，代价高达数百万乃至整车延期。这正是「参考逻辑定量化（历史方案聚类 + 多因子耦合预测）」的直接业务价值所在。

---

## 4. 关联知识

- 设计参数怎么算见 [[电芯核心设计参数字典]]
- A/B/C 样对应的测试项目见 [[动力电池公开测试标准与核心实验方法]]
- 并行交付给 BMS 的详细清单见 [[BMS核心交互参数体系全解]]

---

## 权威教材、标准与开源文献出处

### 经典教材与章节
- John S. Newman & Nitash P. Balsara, *Electrochemical Systems* (4th Ed., Wiley, 2021), Ch. 22 “Porous Electrodes”（22.4 电池仿真）。
- Thomas F. Fuller & John N. Harb, *Electrochemical Engineering* (Wiley, 2018), Ch. 7 “Battery Fundamentals”、Ch. 10 “Systems Analysis”。
- Gregory L. Plett, *Battery Management Systems, Volume I: Battery Modeling* (Artech House, 2015), Ch. 2–4（等效电路、微观/连续介质模型，支撑 BMS 参数表随样件迭代）。

### 标准与质量管理体系
- IATF 16949:2016《汽车质量管理体系标准》（含 SI），重点条款：8.3.2.1 设计开发策划、8.3.3.1/8.3.3.2 设计输入、8.3.4.3 原型样件方案（Prototype Programme）、8.3.4.4 产品批准过程、8.5.1.1 控制计划、8.5.6.1 更改控制。
- AIAG *Advanced Product Quality Planning (APQP)* 第 3 版（2024）：五阶段门禁与风险缓释/变更管理，控制计划已独立成册；AIAG *Production Part Approval Process (PPAP)* 第 4 版（2006）；AIAG & VDA *FMEA Handbook*（2019）；AIAG *Statistical Process Control (SPC)* 第 2 版（2005）。
- GB 38031-2025《电动汽车用动力蓄电池安全要求》（B/C 样安全与热蔓延验证的强制标准基线）。

### 同行评审论文与开源参数基准
- C.-H. Chen et al., “Development of Experimental Techniques for Parameterization of Multi-scale Lithium-ion Battery Models,” *J. Electrochem. Soc.* 167(8), 080534 (2020)（从拆解到多尺度参数的实验表征流程）。
- E. Prada et al., “A Simplified Electrochemical and Thermal Aging Model of LiFePO4-Graphite Li-Ion Batteries: Power and Capacity Fade Simulations,” *J. Electrochem. Soc.* 160(4), A616 (2013).
- PyBaMM 参数与实验基准见 [[同行评审公开电芯物理参数基准集-PyBaMM实测库]]；经典教材章节与文献导读见 [[电化学经典教材与权威文献导读索引]]；电芯设计与 BOM 工程参考见 BatteryDesign.net（https://www.batterydesign.net/）。
- 工业工艺口径参考：Wen Xu (徐汶), *life908/china-manufacturing-knowledge-base*（CC BY 4.0），《04-材料工艺与成本》。

---

## 内部业务映射与补充（内网填写区）

> [!tip] 建议在公司本机补充
> - [ ] 内部项目管理体系的实际阶段命名（如各里程碑门禁代号与审批部门）
> - [ ] 各阶段对应的 BMS 参数表版本命名规范与内部评审签核流程（同步至 [[BMS参数表传递内部口径]]）
> - [ ] 内部设计评审（DFMEA / PFMEA）中数字化仿真与 AI 预测结果在哪些节点被采纳
