# 贡献者许可：CLA 与 DCO 该怎么定（收第一个外部 PR 之前必读）

> 写于 2026-12-18。这是**决策与操作参考**，不是法律意见；真要对外签约、维权或涉及金额，请让执业律师过一遍。
> 关联文档：[许可证评估 · AGPL](./许可证评估-AGPL.md)（换证的背景与边界）。
> **结论已落地（2026-12-18）**：本项目采用 **方案 ② DCO**。仓库根新增
> [`DCO`](../../DCO)（DCO 1.1 全文）与 [`CONTRIBUTING.md`](../../CONTRIBUTING.md)（提 issue/PR 规矩 + 四道检查项 + 签名怎么签），
> `README.md` 的「文档」与「许可证」两处已指路。**从下一个外部 PR 起，每条提交都必须 `git commit -s`。**
> 本文保留另外三种做法与 CLA 范本，供将来真要商业化双授权时切换（切换代价见 §4.3）。
>
> 背景事实：`alpha` 分支，`LICENSE` = **AGPL-3.0-only**（v0.4.7 起），git 全历史 **223 次提交全部由 Dr.Zhaology 一人完成**
> （可自行复核：`git shortlog -sne`）。仓库此前**没有**任何贡献规则（无 `CONTRIBUTING.md` / `DCO` / `CLA.md` / `.github/`）。

---

## 0. 一句话

**今天定规则的成本≈0，但一旦合入第一个外部 PR 而事先没有任何约定，你就永久失去了"单方面把项目改成闭源 / 换许可证 / 卖商业授权"的权利。**
所以这件事只有一个真正的决策点：

> **你将来要不要保留"AGPL + 商业闭源双授权"这种可能？**

- **不要**（就纯开源、永远 AGPL）→ 立个 **DCO** 就够了，零门槛。
- **要**（或者只是"不想现在把路堵死"）→ 得用 **CLA**。

---

## 1. 三个概念，先分清（后面的所有取舍都从这里来）

| 概念 | 是什么 | 类比 |
|---|---|---|
| **版权（copyright）** | "这块代码是谁写的、归谁" | 房产证 |
| **许可证（license）** | "版权人允许别人怎么用这块代码" | 出租合同 |
| **双授权（dual licensing）** | 版权人**同时**放出两份合同：一份 AGPL（给公众），一份商业闭源（给付费方） | 同一套房，一份长租给公众、一份短租给某人 |

关键等式：**版权人 = 能把代码按任意许可证再发一份的人。**

- 你现在写了 100%，所以你能同时发 AGPL 版和商业闭源版 —— MySQL、Qt、MongoDB 早期都是这个套路。
- 别人给你提 PR，**他写的那几行版权是他的**。合进来之后整个作品变成"共同作品"：
  - 你按 AGPL 分发 → 没问题（他提交时已同意项目许可证）；
  - 你把**含他代码的版本**改成闭源、或卖商业授权 → **不行**，除非他额外授权你这么做；
  - 你想换第三个许可证（比如以后觉得 AGPL 太严想换 MPL）→ 也得他同意。

**CLA / DCO 就是"额外授权"的两种写法**，一个强、一个弱。

---

## 2. 三种做法逐项对比

| | ① 什么都不做 | ② DCO | ③ CLA（授权型，不转让版权） | ④ CLA（版权转让） |
|---|---|---|---|---|
| 贡献者要做什么 | 无 | commit 加一行 `Signed-off-by`（`git commit -s` 自动加） | 签一份协议（在线点同意 / 回一句声明） | 签一份协议，**把他的版权转给你** |
| 门槛 | 无 | 极低（多敲 2 个字符） | 中（要读一段法律文本） | 高（很多人直接劝退） |
| 贡献者感受 | 无所谓 | 熟悉开源的人一看就懂，不反感 | 一部分人反感（"又要签协议"） | 反感度最高，个人开发者常直接放弃 |
| 你能按 AGPL 分发含他代码的版本 | ✅（默认 inbound=outbound） | ✅（他明确签了） | ✅ | ✅ |
| 你能**换证**（AGPL→别的） | ❌ 要逐个找他同意 | ❌ 同上 | ✅（授权里含再许可） | ✅ |
| 你能**双授权卖闭源版** | ❌ | ❌（DCO 只确认"有权按本项目许可证提交"） | ✅ | ✅ |
| 出事后举证 | 全靠聊天记录 | 每提交自带签名，链式可查 | 有签署记录 | 有转让合同 |
| 维护成本 | 0 | 0（可选装个 GitHub App 自动查） | 需要工具或人工记账 | 同左 + 更重 |
| 谁在用 | 大多数个人小项目 | Linux 内核、Git、Docker、Node.js… | Apache、Google、Qt、GraalVM… | GNU 项目（FSF 要求转让） |

**一句话记住**：DCO 是"我保证这代码我能合法提交"，CLA 是"我允许你拿它去干别的"。

---

## 3. 怎么选（决策树）

```
你现在会靠这个项目赚钱吗 / 将来想吗？
├─ 不想，就想一直开源、永远是 AGPL
│    └─ ② DCO（§4.1）—— 今天 10 分钟配完，以后不用再管
└─ 想（哪怕只是"留个后路"）
     ├─ 想卖"商业闭源授权"给公司（AGPL 之外的第二份合同）
     │    └─ ③ CLA 授权型（§4.2）—— 注意：必须在收 PR 前就位，事后补签极难
     └─ 只想要"随时能换许可证"的自由
          └─ ③ CLA 授权型（同上，条款里写清"可再许可"即可）
```

### 当初的建议（2026-12-18 已按此执行，用户拍板 ②）

> 用户的判断（原话）："这个项目具体能怎么赚钱我也不知道，所有功能全部开放，可能也就云服务能赚点，
> 但我觉的没必要做。所以直接 DCO，能不能一直做下去就看我的精力了。"
> → 既然不打算卖闭源授权、也不打算堵死开源，**DCO 就是终点，不是过渡态**。已落地的文件：
> 根目录 `DCO` + `CONTRIBUTING.md`，README「文档」与「许可证」两处指路。

1. **做 ②（DCO + `CONTRIBUTING.md`）**，理由：
   - 成本几乎为零，把"提交必须签字"这条门槛先立起来；
   - 你这轮刚换 AGPL，正好一次性把"许可证 + 贡献规则"这套对外口径补全，避免以后 PR 涌进来时手忙脚乱；
   - 它不会吓跑任何贡献者。
2. **同时在 `CONTRIBUTING.md` 里加一句"再许可声明"**（穷人版 CLA，法律强度弱于正式 CLA，但比什么都不写强）：
   > 提交贡献即表示：你同意本项目的维护者可以按 **AGPL-3.0-only**，以及**其后续版本或任何 OSI 认可的开源许可证**分发你的贡献。
   - 诚实说明：这句在部分司法辖区能否对抗"贡献者事后反悔"是有争议的；真要商业化，还是得上正式 CLA。
3. **如果你已经想好"以后要卖闭源授权"** → 直接上 ③（§4.2），别用 DCO 过渡。因为一旦用 DCO 收过 PR，那批贡献者以后仍需要逐个补签，等于给自己挖坑。

---

## 4. 落地手册（照着复制粘贴就行）

### 4.1 方案 ②：DCO（推荐先做）

**第 1 步：仓库根目录放一个 `DCO` 文件**（标准文本，一字不改，人人都能自由复制）：

```
Developer Certificate of Origin
Version 1.1

Copyright (C) 2004, 2006 The Linux Foundation and its contributors.

Everyone is permitted to copy and distribute verbatim copies of this
license document, but changing it is not allowed.


Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

**第 2 步：写 `CONTRIBUTING.md`**（模板见 §5，含提交格式与 `-s` 要求）。

**第 3 步（可选但推荐）：装自动检查**
- GitHub App：`https://github.com/apps/dco` —— 装上后，任何 PR 里只要有一条提交缺 `Signed-off-by` 就变红，作者自己补 `git commit -s --amend` 即可。
- 不想装 App 也行，靠人（也就是你）review 时看一眼。

**第 4 步：自己提交时也带 `-s`**（保持全仓库一致，将来 grep 得到）：
```bash
git config user.name  "Dr.Zhaology"      # 只做一次；签名取这里的名字与邮箱
git config user.email "你的邮箱"
git commit -s -m "fix: 修掉导出的空目录"
```
提交信息末尾会自动多一行：
```
Signed-off-by: Dr.Zhaology <你的邮箱>
```
验证：`git log -1 --format='%b'` 能看到 `Signed-off-by`。

> 注意：`-s` 里写的是**真名/可用邮箱**，DCO 原文 (d) 条要求这条记录长期公开保留。用一次性匿名邮箱技术上可行，但等于自己放弃了这条举证链的价值。

---

### 4.2 方案 ③：CLA（授权型）

#### 先别选错类型

| 类型 | 一句话 | 社区反应 | 建议 |
|---|---|---|---|
| **版权转让（Assignment）** | 贡献者把他的版权**过户**给你 | 个人开发者大量劝退 | ❌ 除非你想学 FSF |
| **授权型（License Grant）** | 版权仍是他的，但**永久授权**你可以任意再许可（含商业闭源） | 可接受，Apache 就是这么干的 | ✅ **选这个** |

条款里必须有这四样，少一样将来都会卡住：
1. **perpetual, worldwide, non-exclusive, royalty-free, irrevocable**（永久、全球、非独占、免版税、不可撤销）；
2. **sublicense / relicense**（可再许可、可换许可证）；
3. 明确列出 **AGPL-3.0-only 与其他任意条款（含专有/商业条款）** 都可分发；
4. **专利授权**（Apache 式，防止贡献者以后拿专利告你）。

#### 第 1 步：`CLA.md`（可直接用的精简版；正式启用前请律师过一遍）

```markdown
# BlockCanvas Contributor License Agreement

Thank you for your interest in contributing to BlockCanvas (the "Project",
https://github.com/DrZhaology/BlockCanvas), maintained by Dr.Zhaology
(the "Maintainer").

By submitting a Contribution to the Project, You accept and agree to the
following terms for Your present and future Contributions.

## 1. Definitions
"You" means the individual or legal entity submitting a Contribution.
"Contribution" means any original work of authorship, including any
modification or addition to existing work, that You intentionally submit
to the Project in any form (pull request, patch, issue attachment, etc.).

## 2. Copyright license
You retain all right, title and interest in and to Your Contributions.
You hereby grant to the Maintainer a perpetual, worldwide, non-exclusive,
no-charge, royalty-free, irrevocable copyright license to reproduce,
prepare derivative works of, publicly display, publicly perform,
sublicense, and distribute Your Contributions and such derivative works.

## 3. Relicensing / dual licensing
You expressly agree that the Maintainer may distribute Your Contributions,
and any work that includes them, under the GNU Affero General Public
License version 3.0 (AGPL-3.0-only), and also under any other license
terms chosen by the Maintainer, including proprietary or commercial
license terms ("dual licensing"). This is the specific permission that
allows the Project to be offered under more than one license at once.

## 4. Patent license
You hereby grant to the Maintainer a perpetual, worldwide, non-exclusive,
no-charge, royalty-free, irrevocable patent license to make, have made,
use, offer to sell, sell, import and otherwise transfer the Project,
where such license applies only to those patent claims licensable by You
that are necessarily infringed by Your Contribution alone or by its
combination with the Project.

## 5. Representations
You represent that:
(a) You are legally entitled to grant the above licenses;
(b) if Your employer(s) has rights to intellectual property that You
    create, You have received permission to make Contributions on behalf
    of that employer, or that employer has waived such rights;
(c) each Contribution is Your original creation, or You have identified
    any third-party material and its license in the Contribution.

## 6. No warranty, no support obligation
Contributions are provided "AS IS", without warranties or conditions of
any kind. You are not expected to provide support, except to the extent
You choose to do so.

## 7. Governing law
This Agreement is governed by the laws of the People's Republic of China,
without regard to its conflict-of-law rules.
```

> 改动点提示：第 7 条管辖地按你实际所在地填；若将来有境外公司来贡献，可改成仲裁（如 HKIAC/Singapore）更好执行。

#### 第 2 步：`CLA-SIGNATORIES.md`（签署台账，人工版）

```markdown
# CLA 签署记录

| 日期 | GitHub 账号 | 姓名 | 方式 | 链接 |
|---|---|---|---|---|
| 2026-12-20 | @someone | 张三 | PR 评论声明 | <PR 链接> |
```

#### 第 3 步：选一种签署方式

| 方式 | 怎么做 | 适合 |
|---|---|---|
| **CLA Assistant**（推荐，免费） | 装 GitHub App `https://cla-assistant.io`，指定 `CLA.md`；PR 里会自动出现"点一下同意"按钮，签署记录存进你指定的仓库文件 | 有法人实体、PR 数量会变多 |
| **EasyCLA**（Linux Foundation） | 适合公司级、需要企业 CLA 的场景 | 以后有大公司贡献 |
| **穷人版（零工具）** | 在 `CONTRIBUTING.md` 写：首次 PR 请在该 PR 下回复一句 `I have read the CLA Document and I hereby sign the CLA`；你把评论链接抄进 `CLA-SIGNATORIES.md` | 一年只有几个 PR —— **最省事，先用这个** |

#### 第 4 步：`CONTRIBUTING.md` 里链过去，并在 README 加一行指路

---

### 4.3 DCO 和 CLA 能一起用吗？

**技术上能，但不要。** 两套规则并存时，"某个提交到底适用哪套"会产生歧义；将来真要举证，反而说不清。
**选一个，写进 `CONTRIBUTING.md`，从下一个 PR 起一律照办。**

---

## 5. `CONTRIBUTING.md` 模板（含 DCO 版与 CLA 版两段，二选一留一段）

```markdown
# 参与贡献

感谢你想给 BlockCanvas 提东西。这个项目由 Dr.Zhaology 个人维护，
节奏不快，但每条认真的反馈都会看。

## 提之前

- **Bug**：请说明版本号（设置 → 关于）、系统、复现步骤、期望结果与实际结果；
  有截图/录屏最好。已知问题先看 `docs/参考/待办与已知问题.md`。
- **功能建议**：先说清"你要解决的场景"，再说"你希望它长什么样"。项目有明确的
  设计口径（见 `docs/长期规范/设计语言.md`、`docs/长期规范/UI-统一规范.md`），不合口径的建议可能被否。
- **代码**：动手前请先开 issue 说一声，避免你写完发现方向不对。
  改代码前必读 `README.md` 的「AI 协作导航」与 `docs/参考/架构-横竖屏与输入模式.md`。

## 代码约定（摘要，全文见 README「代码规范」）

- TypeScript `strict`，`npx tsc -p tsconfig.json --noEmit` 必须 0 错误；
- **零 `!important`**（历史遗留 `29-v045-perf.css` 除外）；
- 改完 renderer 要先 `npx electron-vite build`，再跑相关探针（`node tests/e2e/run-probes.mjs`）；
- 提交信息用中文说清"为什么"，一条提交一件事。

## 许可与署名（必读）

本项目自 v0.4.7 起以 **GNU AGPL-3.0-only** 发布（详见 `LICENSE`）。

<!-- ↓↓↓ DCO 版：保留这一段，删掉 CLA 段 ↓↓↓ -->
提交贡献即表示你同意 [Developer Certificate of Origin 1.1](../../DCO)，
并且同意你的贡献可以按 **AGPL-3.0-only** 及其后续版本、或任何 OSI 认可的开源许可证分发。
**每一条提交都必须带签名**：

    git commit -s -m "fix: 修掉导出的空目录"

它会自动追加一行 `Signed-off-by: 你的名字 <邮箱>`。忘了签就补：

    git commit --amend -s --no-edit        # 只影响最近一条
    git rebase --signoff HEAD~3            # 补最近三条
<!-- ↑↑↑ DCO 版结束 ↑↑↑ -->

<!-- ↓↓↓ CLA 版：保留这一段，删掉 DCO 段 ↓↓↓
首次贡献前请在 PR 下回复一句：

    I have read the CLA Document and I hereby sign the CLA

即视为你已签署 [CLA](../CLA.md)。已签署名单见 [CLA-SIGNATORIES.md](../CLA-SIGNATORIES.md)。
↑↑↑ CLA 版结束 ↑↑↑ -->

## 我不会接受的东西

- 引入 `!important`、`any`、无说明的大重构；
- 改变导出 HTML 结构但没同步 `tests/unit/*` 与探针断言的改动；
- 把项目改成"闭源更友好"的许可证或依赖（AGPL 是本项目的立场）。
```

> 上面这段"我不会接受的东西"是给你占位用的，按你真实偏好改；它的作用是把"边界"提前讲清楚，省掉后面的争论。

---

## 6. 江苏省 OPC 创新创业大赛（青少年 AI 黑客松专项）：要自己核对的 5 个问题

赛制入口 <https://www.opcjs.com/>（README 末尾也挂着这条）。**我没有查证赛制原文**，下面是核对表 ——
你把赛制文件里「知识产权」「开源许可」「作品授权」三节翻出来逐条比对即可。

| # | 赛制里可能出现的要求 | 与 AGPL-3.0 是否冲突 | 你该怎么做 |
|---|---|---|---|
| 1 | "作品须采用 **OSI 认可**的开源许可证并提交 LICENSE 文件" | **不冲突**。AGPL-3.0 是 OSI 认可的 | 提交时写 `AGPL-3.0-only`，附 `LICENSE` |
| 2 | "作品须采用**指定清单**内的许可证"（例如只认 Apache-2.0 / MIT / GPL） | **可能冲突** —— 名单里未必有 AGPL | 先确认名单；若确实没有，考虑用 **v0.4.6（MIT）** 报名，或与主办方沟通 |
| 3 | "知识产权**归参赛者/团队**所有" | **不冲突**，而且对你有利 | 照签 |
| 4 | "参赛作品须**独家/排他**授权主办方使用" | ⚠ **冲突**。你已经对公众承诺了 AGPL，不能再给第三方"独家" | 只接受**非独占**（non-exclusive）授权；让对方改条款或说明"仅用于赛事宣传展示" |
| 5 | "承诺**不商业化 / 不用于商业目的**" | ⚠ 与你将来做"商业双授权"的计划冲突 | 要么放弃双授权，要么在报名材料里明确"开源版持续免费，另行提供的商业支持/定制除外" |

另外两条实务：
- 赛制若要求"代码托管在指定平台（如 AtomGit）并公开"，与 AGPL 完全一致，多推一份镜像即可。
- 赛制若要求"评审期内不得变更许可证"→ 那就在报名前把 v0.4.7 定稿发出去，别在评审期改。

**原则**：能签的都签，但**不要签任何"排他"或"放弃开源"的条款** —— 那会与 AGPL 的既有承诺直接打架，事后解释起来非常难看。

---

## 7. 文件清单（2026-12-18 已按方案 ② 落地）

| 文件 | 现状 | 作用 | 属于哪个方案 |
|---|---|---|---|
| [`CONTRIBUTING.md`](../../CONTRIBUTING.md) | ✅ **已加** | 提 issue/PR 规矩、四道检查项、DCO 签名怎么签、不受理哪些改动 | 都要有 |
| [`DCO`](../../DCO) | ✅ **已加** | DCO 1.1 全文（一字未改） | ② |
| `CLA.md` | ❌ 没做（**只在真要商业化双授权时才需要**，范本见 §4.2） | 授权型 CLA 正文 | ③ |
| `CLA-SIGNATORIES.md` | ❌ 没做（同上） | 签署台账 | ③ |
| `.github/pull_request_template.md` | ❌ 没有（可选，很轻；等 PR 真的多起来再补） | PR 检查清单 | 锦上添花 |
| `README.md` 的指路 | ✅ 已加两处（「文档」列表 + 「许可证」段） | "贡献规则见 CONTRIBUTING / 提交必须 `-s`" | 都要有 |

**可选的一步（没做，也不影响规则生效）**：装 GitHub App `dco`（<https://github.com/apps/dco>），
让缺签名的 PR 自动变红。项目现在的 PR 量用不着，靠 review 看一眼就够。

---

## 8. 参考

- DCO 1.1 官方页：<https://developercertificate.org/>
- GitHub App · DCO 自动检查：<https://github.com/apps/dco>
- CLA Assistant：<https://cla-assistant.io/>
- Apache ICLA（授权型 CLA 的经典范本）：<https://www.apache.org/licenses/icla.pdf>
- Harmony 贡献者协议（可选模板集）：<https://harmonyagreements.org/>
- GNU 项目为什么要求版权转让（反例参考）：<https://www.gnu.org/licenses/why-assign.html>
