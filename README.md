# 校园志愿工时核验台

在本机用合成出勤资料登记工时申请，按主管组织核验。申请与证明的交集才可认定。同一个志愿者同一天的有效认定不能相交。审核员可查看所有已占用时间和还可使用的区段。

- `npm start` 打开 http://127.0.0.1:4173，默认使用按需加载。加 `?mode=full` 可使用整包比较。
- `npm test` 执行出勤、工时切分、联合认定、审核与 HTTP 的业务测试。
- `npm run build` 生成两种构建及校验清单。
- `npm run acceptance` 在 Chromium 1194 运行实际办理并测量冷缓存中脚本传输、布局偏移和任务用时；普通申请读到核验区段时默认紧凑入口累计脚本传输不得超过 15 KiB。
- `npm run acceptance:joint` 用真实移动 Chromium（401×835、冷缓存、蜂窝节流）走完整联合服务旅程：双方在同一申请提交范围、证明更正后的未受影响材料、区段状态、共同签发、凭证回查与两组织清册去重，并复核普通入口的 15 KiB 预算。可用 `CHROMIUM_EXECUTABLE` 改用本机同类可执行文件。

运行时 Node.js 22.23.4，使用锁定的 Rollup 与 Playwright Core。通过 `HOURS_FILE` 指定档案；一个本地进程负责一个文件。演示角色和合成数据只供本机使用。

## 联合服务办理约定

两家组织（图书馆 `qin`、社区联络组 `tang`）共同承办 `co-service`（2026-12-02 图书馆×社区联合服务，09:00–14:00）时，志愿者只有一份 `J` 编号共同申请，两家在同一份申请上分别提交各自实际核对的区段（图书馆为前半段 09:00–11:30；社区组为若干不同时段，含 10:00–11:00 与图书馆重叠的一段）。学生在申请页逐段看到状态：双方已核对可签发、仅一方已核对（等待另一方）、双方均未核对、当前证明未覆盖，以及与已签发独立凭证重叠而不能认定（种子中 `H3` 为校团委独立项目 `campus/lin` 当天 10:20–10:50 的独立凭证）。

共同认定只签发“双方当前有效核验区段的交集”再扣除同日同人已生效的普通认定与其他共同认定后的区段；重叠部分保留原独立凭证，不被联合认定覆盖。证明新版只使包含新版票面外区段的核验失效；仍被新版覆盖的已确认材料不受影响，相关组织可凭新版本令牌只重新提交受影响范围。共同凭证保留双方各自实际确认的时段、所依据的证明版本，以及仍不能认定的区段与原因。共同工时在两本组织清册中只按 `partners[0]`（牵头组织图书馆）累计一次，另一本清册保留共同办理行与 `jointMinutes` 但 `minutes` 不重复计时；个人月度合计与同日分布只计一次。普通单组织审批仍走 `/` 原入口与 `H` 申请、`/api/claims` 核验，不受联合功能影响。

## 办理约定

先收录一个活动的出勤证明再申报。每位志愿者每个活动只有一份申请，但可以有多次核验。活动起止是当天零时起算的分钟数。证明收录只接受新的修订，原版本仍可查。认定提交会同时核对案卷票面、证明版本和操作者看到的可认定区段。如果另一组织先认定了重叠时长，过时的提交会要求刷新。有效认定经确认后才进入个人月度合计；新证明收录只提示待复核。更正后重新签发一版，原正式凭证仍然可下载。可从同日分布、凭证对照、个人月度和组织清册分别回查。

## 本机 HTTP

- `GET /api/evidence?student=jia&event=shelf` 查看证明历史。以 JSON 向此入口提交 `actor`、`request`、`student`、`event`、`rev`、`start`、`end`、`note` 可收录。
- `POST /api/students/jia/apply` 登记，包含 `request`、`event` 和申报范围 `start`、`end` 及 `note`。
- `GET /api/claims/H1` 提供当前证明、待选区段及历史。在同一路径下 `POST /confirm` 提交 `actor`、`request`、`status`、`version`、`proofRev`、`expectedMinutes`、`segments`、`note`。未认定和撤回时提交零分钟和空区段。
- `GET /api/claims/H1/certificate?version=1` 下载一份历史凭证。使用 `/compare?left=1&right=2` 比较两版。
- `GET /api/students/jia/day?day=2026-11-20` 查看当日分布。月度及组织信息通过 `/api/students/jia/report?month=2026-11` 与 `/api/offices/library?month=2026-11` 获取。组织清册还可在组织路径后加 `/export` 下载。
- 联合服务：`POST /api/students/jia/joint` 登记共同申请，包含 `request`、`event`（须为带 `partners` 的联合项目，如 `co-service`）和申报范围 `start`、`end` 及 `note`。
- `GET /api/joints/J1` 返回共同申请、当前证明、逐段台账 `zones`（状态与占用凭证）、双方最新核验 `parties` 与可签发区段 `awardable`、历史凭证。
- `POST /api/joints/J1/review` 以 `actor`（`qin` 或 `tang`）提交本方范围：`request`、`version`（该组织当前核验版本，首提为 0）、`proofRev`、`segments`、`note`。区段须落在当前证明与申报交集内且有序不重叠；证明更正后旧 `proofRev` 会返回 `proof-moved`。
- `POST /api/joints/J1/issue` 以任一合作组织 `actor` 签发共同认定：`request`、`note`。双方均有有效核验且存在交集扣除占用后的区段时生成下一版共同凭证；否则返回 `joint-parties-missing`、`joint-proof-stale` 或 `joint-no-award`。
- `GET /api/joints/J1/certificate?version=1` 下载共同凭证 JSON，内含双方实际确认时段、证明版本、最终区段、占用原因与未认定区段。
