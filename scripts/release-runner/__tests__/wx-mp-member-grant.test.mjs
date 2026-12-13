import assert from 'node:assert/strict';
import test from 'node:test';

import {
  WX_MP_FULL_AUTHORITY_MASK,
  WX_MP_FUNC_ALL_PAGES_MASK,
  WX_MP_FUNC_BIT_BASE,
  WX_MP_FUNC_BIT_COMMERCIAL,
  WX_MP_FUNC_BIT_FUND,
  WX_MP_FUNC_BIT_ILLEGAL,
  WX_MP_FUNC_BIT_INNER_ADMIN,
  WX_MP_FUNC_FULL_MASK,
  WX_MP_FUNC_ROLE_BASE,
  WX_MP_FUNC_ROLE_COMMERCIAL,
  WX_MP_FUNC_ROLE_FUND,
  WX_MP_FUNC_ROLE_ILLEGAL,
  WX_MP_FUNC_ROLE_INNER_ADMIN,
  buildWechatFunctionPermissionUrl,
  buildWechatMemberManageUrl,
  computeAuthorityBitIndexes,
  decideFuncPermissionPlan,
  evaluateExistingMemberStatus,
  funcMaskToPageRoleKeys,
  funcRoleKeysToMask,
  parseAddMemberResp,
  parseAuthProfileSearchResp,
  parseExistingAuthList,
} from '../wx-mp-member-grant.mjs';

test('buildWechatMemberManageUrl points to official MP managev2 endpoint', () => {
  const url = buildWechatMemberManageUrl('2068508619');
  assert.equal(url, 'https://mp.weixin.qq.com/wxamp/user/managev2?action=index&token=2068508619&lang=zh_CN');
});

test('computeAuthorityBitIndexes maps WeChat MiniGame role bits to exact table column indexes', () => {
  assert.deepEqual(computeAuthorityBitIndexes(WX_MP_FULL_AUTHORITY_MASK), [0, 1, 2]);
  assert.deepEqual(computeAuthorityBitIndexes(1), [0]);
  assert.deepEqual(computeAuthorityBitIndexes(2), [1]);
  assert.deepEqual(computeAuthorityBitIndexes(4), [2]);
  assert.deepEqual(computeAuthorityBitIndexes(5), [0, 2]);
});

test('parseExistingAuthList parses WeChat stringified auth_list and checks full-permission satisfaction', () => {
  const list = parseExistingAuthList({
    ret: 0,
    auth_list: JSON.stringify({
      items: [
        { openid: 'o1', nickname: 'dk', username: 'd****ke', authority: 7, remark: '核心' },
      ],
    }),
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].authority, 7);

  const fullEval = evaluateExistingMemberStatus(list, 7);
  assert.equal(fullEval.found, true);
  assert.equal(fullEval.satisfied, true);

  const partialEval = evaluateExistingMemberStatus([{ openid: 'o2', nickname: 'dev', authority: 2 }], 7);
  assert.equal(partialEval.found, true);
  assert.equal(partialEval.satisfied, false);
});

test('parseAuthProfileSearchResp and parseAddMemberResp classify all official ret codes safely', () => {
  assert.equal(parseAuthProfileSearchResp({ ret: 0, openid: 'oX', nickname: 'A' }).status, 'found');
  assert.equal(parseAuthProfileSearchResp({ ret: 500001 }).status, 'already_member');
  assert.equal(parseAuthProfileSearchResp({ ret: 5000029 }).status, 'already_admin');
  assert.equal(parseAuthProfileSearchResp({ ret: 5000018 }).status, 'error');
  assert.equal(parseAddMemberResp({ ret: 0 }).ok, true);
  assert.equal(parseAddMemberResp({ ret: 504001 }).ok, false);
});

test('runner.mjs wires captureOfficialQr (never undefined captureQrCodeDataUrl) for MP member jobs', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const runnerSrc = fs.readFileSync(path.join(dir, '..', 'runner.mjs'), 'utf8');
  assert.equal(runnerSrc.includes('captureQrCodeDataUrl'), false);
  assert.match(runnerSrc, /async function captureOfficialQr\(/);
  assert.match(runnerSrc, /fallbackCaptureQr:\s*captureOfficialQr/);
  assert.match(runnerSrc, /granted_func_permission/);
});

test('Layer 2 功能权限管理 URL、角色映射与授权决策矩阵（含满 4 人自动降级）', () => {
  assert.equal(
    buildWechatFunctionPermissionUrl('142921184'),
    'https://mp.weixin.qq.com/wxamp/subApp/game/minigame/functionPermission?token=142921184&lang=zh_CN',
  );
  assert.equal(funcRoleKeysToMask([WX_MP_FUNC_ROLE_INNER_ADMIN]), WX_MP_FUNC_FULL_MASK);
  assert.equal(
    funcRoleKeysToMask([WX_MP_FUNC_ROLE_BASE, WX_MP_FUNC_ROLE_COMMERCIAL, WX_MP_FUNC_ROLE_ILLEGAL, WX_MP_FUNC_ROLE_FUND]),
    WX_MP_FUNC_ALL_PAGES_MASK,
  );
  assert.deepEqual(funcMaskToPageRoleKeys(WX_MP_FUNC_ALL_PAGES_MASK), [
    WX_MP_FUNC_ROLE_BASE,
    WX_MP_FUNC_ROLE_COMMERCIAL,
    WX_MP_FUNC_ROLE_ILLEGAL,
    WX_MP_FUNC_ROLE_FUND,
  ]);

  // 1. 超管登录且管理员名额未满 4 人 -> 直接授功能权限管理员
  const grantAdmin = decideFuncPermissionPlan({
    targetMask: WX_MP_FUNC_FULL_MASK,
    currentMask: WX_MP_FUNC_BIT_BASE,
    curIsSuperAdmin: true,
    innerAdminCount: 1,
  });
  assert.equal(grantAdmin.action, 'grant_inner_admin');
  assert.deepEqual(grantAdmin.roleKeys, [WX_MP_FUNC_ROLE_INNER_ADMIN]);
  assert.equal(grantAdmin.expectedMask, WX_MP_FUNC_FULL_MASK);

  // 2. 管理员名额已满 4 人 -> 自动降级授满 4 项功能页面权限
  const fallbackPages = decideFuncPermissionPlan({
    targetMask: WX_MP_FUNC_FULL_MASK,
    currentMask: WX_MP_FUNC_BIT_BASE,
    curIsSuperAdmin: true,
    innerAdminCount: 4,
  });
  assert.equal(fallbackPages.action, 'grant_pages');
  assert.equal(fallbackPages.expectedMask, WX_MP_FUNC_ALL_PAGES_MASK);
  assert.equal(fallbackPages.roleKeys.length, 4);
  assert.match(fallbackPages.note, /已满 4 人/);

  // 3. 已经是功能权限管理员 -> 直接免写通过
  const alreadyAdmin = decideFuncPermissionPlan({
    targetMask: WX_MP_FUNC_FULL_MASK,
    currentMask: WX_MP_FUNC_FULL_MASK,
    curIsSuperAdmin: true,
    innerAdminCount: 2,
    isAlreadyInnerAdmin: true,
  });
  assert.equal(alreadyAdmin.action, 'already_satisfied');

  // 4. 仅选部分页面权限时与已有权限取并集，不误撤权
  const mergePages = decideFuncPermissionPlan({
    targetMask: WX_MP_FUNC_BIT_BASE | WX_MP_FUNC_BIT_FUND,
    currentMask: WX_MP_FUNC_BIT_BASE | WX_MP_FUNC_BIT_COMMERCIAL,
    curIsInnerAdmin: true,
    innerAdminCount: 2,
  });
  assert.equal(mergePages.action, 'grant_pages');
  assert.equal(mergePages.expectedMask, WX_MP_FUNC_BIT_BASE | WX_MP_FUNC_BIT_COMMERCIAL | WX_MP_FUNC_BIT_FUND);

  // 5. 当前登录号既非超管也非功能权限管理员 -> 报错拦截
  const noPerm = decideFuncPermissionPlan({
    targetMask: WX_MP_FUNC_FULL_MASK,
    currentMask: WX_MP_FUNC_BIT_BASE,
    curIsSuperAdmin: false,
    curIsInnerAdmin: false,
  });
  assert.equal(noPerm.action, 'error');
});
