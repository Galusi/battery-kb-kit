---
title: "电化学表征核心方法：dQ/dV、EIS 与 GITT"
scope: public
aliases: ["dQdV", "EIS", "GITT", "ICA", "DVA", "交流阻抗谱", "三电极"]
tags: [characterization, dqdv, eis, gitt, diagnostics]
updated: 2026-12-31
summary: "详解无损诊断电芯内部机理的四大武器：dQ/dV（ICA）寻峰拆解老化、EIS 阻抗谱物理分离、GITT 固相扩散系数测定及三电极解耦"
---

# 电化学表征核心方法：dQ/dV、EIS 与 GITT

宏观充放电曲线（$V$-$t$ 或 $V$-$Q$）往往非常平滑，掩盖了内部正负极各自的电化学行为。通过**微分、频域扰动、脉冲弛豫与参比电极**四种经典表征手段，可以把电芯变成“透明黑盒”。

---

## 1. 微分容量分析（dQ/dV / ICA）与微分电压分析（dV/dQ / DVA）

### 1.1 基本原理
- **ICA（Incremental Capacity Analysis）**：对低倍率（通常 $\le 0.1\text{C}$，减少极化展宽）充放电曲线求导 $\frac{dQ}{dV}$。原本平坦的**两相电压平台**在微分后变成清晰的**尖锐峰**：
  - **峰位置（横坐标电压）** = 反应平台电压 + 极化偏移；
  - **峰面积（$\int \frac{dQ}{dV}\,dV$）** = 该相变反应贡献的容量；
  - **峰高 / 峰宽** = 反应动力学均匀性。
- **DVA（Differential Voltage Analysis）**：求 $\frac{dV}{dQ}$ 并以容量 $Q$ 为横坐标。平台区变为谷底，相变结束点变为尖峰，**两峰间距直接对应正极或负极的活性物质容量**，极适合直观定量分离 LLI 与 LAM。

### 1.2 典型峰形变化诊断表

| 观测现象（对比新鲜电芯 vs 老化电芯） | 物理诊断含义 | 对应老化模式 |
|---|---|---|
| 充电峰整体向高电压右移（放电峰左移） | 欧姆阻抗与极化增大 | RI（阻抗增长） |
| 高 SOC 特征峰面积显著缩水或消失 | 活性锂不足，满电时未能到达最后相变阶段 | **LLI（活性锂损失）** |
| 所有特征峰按比例同步变矮、DVA 峰间距收窄 | 对应电极活性物质总量减少 | **$\text{LAM}_{\text{PE}}$ 或 $\text{LAM}_{\text{NE}}$** |
| 放电初期高电压端出现额外小峰（尤其低温快充后） | 可逆析锂金属的回嵌/剥离反应（Stripping peak） | **析锂信号** |

> [!info] 工程数据处理要点
> 原始采样电压存在离散噪声，直接差分会导致 $dQ/dV$ 出现剧烈毛刺。工程上通常先对数据做 **等电压间隔重采样（如 $\Delta V = 2\text{–}5\text{ mV}$）+ Savitzky-Golay 滤波 / 高斯平滑** 再求微分。

---

> [!note] 方法与模型参数锚点
> - dQ/dV 峰位来自低倍率充放电曲线，其峰形展宽受 $R_{ct}$、欧姆压降与固相扩散共同影响；`Chen2020` 的 NMC/石墨 OCP 拟合、`Prada2013` 的 LFP OCP 是构建 dQ/dV 峰位的常用开源曲线输入。O'Kane et al. (2020) 专门讨论了析锂对应的微分电压极小值特征，但指出该特征不能直接用于定量剥离锂量（*J. Electrochem. Soc.* 167, 090540）。

## 2. 电化学阻抗谱（EIS, Electrochemical Impedance Spectroscopy）

### 2.1 测试原理
在稳态开路电压（特定 SOC 与温度）上叠加一个小振幅（通常 5–10 mV，保证线性响应）的正弦交流扰动，扫频范围一般从 **100 kHz（高频）到 0.01 Hz（低频）**，记录复阻抗 $Z(\omega) = Z'(\omega) + j Z''(\omega)$，绘制 Nyquist 图（横轴实部 $Z'$，纵轴负虚部 $-Z''$）。

### 2.2 Nyquist 图物理分区解读（从高频到低频）

```text
高频（感抗/截距） ──► 中高频第一半圆 ──► 中低频第二半圆 ──► 低频 45° 斜线
      R_ohm               R_SEI              R_ct            Warburg (Z_W)
  欧姆阻抗（纯电阻）     SEI 膜界面阻抗      电荷转移阻抗       固相扩散阻抗
```

| 频段（参考） | 等效元件 | 物理对应 | 典型工程敏感性 |
|---|---|---|---|
| **> 10 kHz** | 电感 $L$（纵轴下方） | 极耳、卷芯绕组与测试引线杂散电感 | 与结构/夹具强相关 |
| **~1 kHz 实轴截距** | **$R_\Omega$（欧姆阻抗）** | 电解液液相电阻 + 隔膜 + 集流体 + 极耳焊点接触电阻（即产线常测的 **ACIR**） | 电解液干涸、焊接不良、低温均导致显著增大 |
| **~100 Hz – 1 kHz** | **$R_{\text{SEI}} \parallel \text{CPE}_{\text{SEI}}$** | $\text{Li}^+$ 穿过负极 SEI（及正极 CEI）钝化膜的迁移阻力 | 化成质量、循环 SEI 增厚直接体现在此 |
| **~0.5 Hz – 100 Hz** | **$R_{ct} \parallel \text{CPE}_{dl}$** | 界面电化学电荷转移（去溶剂化 + 电子交换）阻力 | **对温度最敏感**（呈 Arrhenius 指数规律），低温下暴增数倍至数十倍 |
| **< 0.5 Hz** | **Warburg 阻抗 $Z_W$** | $\text{Li}^+$ 在正负极活性颗粒内部的固相扩散阻力 | 与颗粒粒径 $D_{50}$、材料本征扩散系数 $D_s$ 强相关 |

> [!note] EIS 等效电路参数的公开基准（`Chen2020`/`OKane2022`）
> - 表中频段划分是典型工程经验，会随电芯结构、温度和电解液体系移动，应以 DRT/变温 EIS 交叉验证。
> - PyBaMM `Chen2020` 取正负极双电层电容均为 $0.2\,\text{F/m}^2$；SEI 电阻率 $2\times10^5\,\Omega\cdot\text{m}$、初始 SEI 厚度 $5\,\text{nm}$（按几何面积折算的初始膜阻约 $1\times10^{-3}\,\Omega\cdot\text{m}^2$，即约 $10\,\Omega\cdot\text{cm}^2$）；SEI 反应交换电流密度 $1.5\times10^{-7}\,\text{A/m}^2$。这些是拟合文献数据的示例参数，不是某一款商用电芯的 EIS 拟合结果。

### 2.3 进阶方法：弛豫时间分布（DRT）
当 $R_{\text{SEI}}$ 与 $R_{ct}$ 的时间常数接近时，Nyquist 图上两个半圆会重叠成一个扁半圆，人工拟合等效电路存在多解性。**DRT（Distribution of Relaxation Times）** 通过反卷积将阻抗谱映射到时间常数 $\tau$ 轴上，无需预设电路模型即可把重叠的界面过程清晰拆分成独立峰。

---

## 3. 恒电流间歇滴定技术（GITT）

用于精确测定活性材料的**化学扩散系数 $D_{\text{Li}^+}$** 及准平衡 OCV 曲线：
- **流程**：施加短时小电流脉冲（持续时间 $\tau$，如 10 min）→ 长时间静置弛豫（如 1–2 h 至电压平稳）→ 重复直至充满/放空。
- **Fick 第二定律简化公式**（满足 $\tau \ll L^2/D$ 时）：

$$D_{\text{Li}^+} = \frac{4}{\pi \tau} \left(\frac{m_B V_M}{M_B S}\right)^2 \left(\frac{\Delta E_s}{\Delta E_t}\right)^2$$

其中 $\Delta E_s$ 为相邻两次静置平衡电压差，$\Delta E_t$ 为脉冲期间扣除欧姆压降（$IR$ drop）后的瞬态电压变化，$S$ 为电极活性面积。该参数是搭建 [[电化学机理模型与等效电路模型-SPM-P2D-ECM|P2D 机理仿真模型]] 的核心底层输入。

---

> [!note] GITT/固相扩散系数基准
> - Weppner & Huggins (1977) 给出 GITT 的恒电流间歇滴定理论，适用于 $\tau \ll L^2/D$ 的准平衡条件；不同材料/化学计量点的 $D_s$ 可相差数个数量级。
> - PyBaMM 公开参数集的参考值：`Chen2020` 石墨 $D_s=3.3\times10^{-14}\,\text{m}^2/\text{s}$、NMC $4\times10^{-15}\,\text{m}^2/\text{s}$；`Prada2013` 石墨 $3\times10^{-15}$、LFP $5.9\times10^{-18}\,\text{m}^2/\text{s}$；`Chen2020_composite` 复合负极石墨相 $5.5\times10^{-14}$、硅相 $1.67\times10^{-14}\,\text{m}^2/\text{s}$。这些是用于多尺度模型拟合的有效扩散系数，不应直接当作某一 SOC 点的 GITT 实测值。

## 4. 三电极技术（Three-Electrode Cell）

常规全电池只能测得总端电压 $V_{\text{cell}} = \phi_{\text{PE}} - \phi_{\text{NE}}$，无法分辨极化或老化究竟来自正极还是负极。
- 在电芯内部引入第三根**参比电极**（如镀锂铜丝、LTO 微电极）后，可实时同步监测正极电位 $\phi_{\text{PE}}$ 与负极电位 $\phi_{\text{NE}}$。
- **最硬核的工程价值**：在制定 [[充放电MAP与热安全边界设计原理|快充 MAP]] 时，直接监控快充全过程中 $\phi_{\text{NE}}$ 是否逼近 $0\text{ V vs Li/Li}^+$，从而在不析锂的前提下把快充速度压榨到物理极限。

---

## 5. 关联知识

- 老化机理定义见 [[析锂与电池老化失效机理]]
- 与 BMS 侧 HPPC 脉冲直流内阻测试的对比见 [[OCV-SOC与HPPC脉冲内阻测试辨识原理]]
- 特征提取用于 ML 寿命预测见 [[AI在电芯研发中的典型范式-寿命预测-多因子耦合与视觉质检]]

---

## 权威教材、标准与开源文献出处

### 经典教材与章节
- Allen J. Bard & Larry R. Faulkner, *Electrochemical Methods: Fundamentals and Applications* (2nd Ed., Wiley, 2001), Ch. 5 “Basic Potential Step Methods”与 Ch. 10 “Techniques Based on Concepts of Impedance”；第 3 版（Wiley, 2022）将 EIS 内容扩展为 Ch. 11 “Electrochemical Impedance Spectroscopy and ac Voltammetry”。
- John S. Newman & Nitash P. Balsara, *Electrochemical Systems* (4th Ed., Wiley, 2021), Ch. 8 “Electrode Kinetics”与 Ch. 22 “Porous Electrodes”。
- Gregory L. Plett, *Battery Management Systems, Volume I: Battery Modeling* (Artech House, 2015), Ch. 2 “Equivalent-Circuit Models”与 Ch. 3–4（微观/连续介质模型）。

### 同行评审论文
- W. Weppner & R. A. Huggins, “Determination of the Kinetic Parameters of Mixed-Conducting Electrodes and Application to the System Li3Sb,” *J. Electrochem. Soc.* 124(10), 1569 (1977), DOI: 10.1149/1.2133112（GITT 原始文献）。
- S. E. J. O'Kane et al., “Physical Origin of the Differential Voltage Minimum Associated with Lithium Plating in Li-Ion Batteries,” *J. Electrochem. Soc.* 167(9), 090540 (2020).
- C.-H. Chen et al., “Development of Experimental Techniques for Parameterization of Multi-scale Lithium-ion Battery Models,” *J. Electrochem. Soc.* 167(8), 080534 (2020).
- E. Prada et al., “A Simplified Electrochemical and Thermal Aging Model of LiFePO4-Graphite Li-Ion Batteries: Power and Capacity Fade Simulations,” *J. Electrochem. Soc.* 160(4), A616 (2013).
- W. Ai et al., “A composite electrode model for lithium-ion batteries with silicon/graphite negative electrodes,” *J. Power Sources* 527, 231142 (2022).
- A. Nyman, M. Behm & G. Lindbergh, “Electrochemical characterisation and modelling of the mass transport phenomena in LiPF6-EC-EMC electrolyte,” *Electrochim. Acta* 53(22), 6356–6365 (2008).

### 标准与开源参数基准
- GB/T 31486-2015《电动汽车用动力蓄电池电性能要求及试验方法》；GB/T 31484-2015《电动汽车用动力蓄电池循环寿命要求及试验方法》（电池级性能/循环测试的标准化边界；EIS/GITT 实验室方法多以论文与设备规范为准）。
- PyBaMM `Chen2020`、`Prada2013`、`OKane2022`、`Chen2020_composite` 参数锚点见 [[同行评审公开电芯物理参数基准集-PyBaMM实测库]]。
- 经典教材章节与论文导读见 [[电化学经典教材与权威文献导读索引]]。

---

## 内部业务映射与补充（内网填写区）

> [!tip] 建议在公司本机补充
> - [ ] 内部实验室 EIS 扫频标准配置（频率范围、扰动幅值、常规测试 SOC 点与温度点）
> - [ ] 内部是否已有自动化 dQ/dV 寻峰或 DRT 分析脚本/工具接口
> - [ ] 三电极快充析锂边界测试在项目哪个开发阶段介入（A 样 / B 样）
