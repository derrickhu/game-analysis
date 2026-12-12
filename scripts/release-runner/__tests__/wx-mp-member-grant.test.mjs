import assert from 'node:assert/strict';
import test from 'node:test';

import {
  WX_MP_FULL_AUTHORITY_MASK,
  buildWechatMemberManageUrl,
  computeAuthorityBitIndexes,
  evaluateExistingMemberStatus,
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
});
