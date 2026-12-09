// 联合服务演示案卷：
// 2026-12-02 图书馆与社区组共同承办一场服务；林嘉当天还持有一张已签发的
// 独立服务凭证（H3，午间独立阅读推广，10:20–10:50），与双方共同核对的
// 上午区段重叠。联合申请 J1 初始为待双方分别提交核验范围的状态。
export function sampleJoint(desk) {
  const board = desk.jointBoard('jia');
  if (board.joints.some(joint => joint.id === 'J1')) return;

  // 1) 学生已经领到的独立凭证：普通单组织申请，仍走原入口收录、申报、核验。
  desk.intake('lin', {
    request: 'demo-joint-proof-independent', student: 'jia', event: 'independent-morning',
    rev: 1, start: 620, end: 650, note: '校团委独立阅读推广签到',
  });
  const independent = desk.apply('jia', {
    request: 'demo-joint-claim-independent', event: 'independent-morning',
    start: 620, end: 650, note: '参加午间独立阅读推广',
  });
  const independentId = independent.claim.id;
  const base = desk.inspect(independentId);
  desk.confirm(independentId, 'lin', {
    request: 'demo-joint-confirm-independent', actor: 'lin', status: 'accepted',
    version: base.version, proofRev: base.proofRev,
    expectedMinutes: base.candidate.minutes, segments: base.candidate.segments,
    note: '独立服务材料已核对并签发凭证',
  });

  // 2) 联合服务共用出勤票面（图书馆牵头收录）。
  desk.intake('qin', {
    request: 'demo-joint-proof-co', student: 'jia', event: 'co-service', rev: 1,
    start: 540, end: 840, note: '图书馆与社区组联合服务共用签到票面',
  });

  // 3) 同一份联合申请，供两家组织分别提交各自能负责的区段。
  desk.applyJoint('jia', {
    request: 'demo-joint-apply-co', event: 'co-service',
    start: 540, end: 840, note: '全程参加两组织联合服务，申请双方共同核验',
  });
}
