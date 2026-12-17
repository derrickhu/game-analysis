import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  maskBankAccount,
  maskGenericSecret,
  maskIdCardNumber,
} from '../../shared/accounts-vault';
import {
  decryptVaultSecretsMap,
  decryptVaultSecretsMapWithMeta,
  encryptVaultSecretsMap,
  maskVaultSecretsMap,
} from '../accounts-vault/crypto';
import { collectRuntimeEnvCredentialInventory } from '../accounts-vault/db';
import {
  OCEAN_EVENT_MAP,
  buildUaOauthAuthorizeUrl,
  decryptCredentialsPayloadWithMeta,
  encryptCredentialsPayload,
  matchTencentAdvertiserIdForGame,
  verifyApprovalPin,
} from '../ua-ad-center';

test('Accounts Vault AES-256-GCM 静态加密具备随机 IV、防篡改且绝不明文存储', () => {
  const master = 'vault-unit-test-master-2026';
  const secrets = {
    app_secret: 'secret_ocean_engine_super_sensitive_998877',
    webhook_token: 'tok_verify_abcdef123456',
  };

  const c1 = encryptVaultSecretsMap(secrets, master);
  const c2 = encryptVaultSecretsMap(secrets, master);
  assert.ok(c1.startsWith('enc:v2:'));
  assert.notEqual(c1, c2, '两次加密必须生成独立随机 IV');
  assert.ok(!c1.includes('secret_ocean_engine_super_sensitive_998877'));
  assert.ok(!c1.includes('tok_verify_abcdef123456'));

  assert.deepEqual(decryptVaultSecretsMap(c1, master), secrets);

  // 篡改密文或使用错误主密钥应安全返回空对象
  const tampered = `${c1.slice(0, -4)}0000`;
  assert.deepEqual(decryptVaultSecretsMap(tampered, master), {});
  assert.deepEqual(decryptVaultSecretsMap(c1, 'wrong-master'), {});

  // 客户端脱敏映射绝不泄露明文中间段
  const masked = maskVaultSecretsMap(secrets);
  assert.ok(masked.app_secret.includes('***'));
  assert.ok(!masked.app_secret.includes('super_sensitive'));
});

test('maskGenericSecret / maskBankAccount / maskIdCardNumber 严格脱敏', () => {
  assert.equal(maskGenericSecret(''), '');
  assert.equal(maskGenericSecret('abc123'), '******');
  assert.equal(maskGenericSecret('short123'), 'sh***23');
  const maskedLong = maskGenericSecret('abcdefgh12345678wxyz');
  assert.equal(maskedLong, 'abc***wxyz');
  assert.ok(!maskedLong.includes('12345678'));

  const bank = maskBankAccount('39120188000138582');
  assert.equal(bank, '3912********8582');
  assert.ok(!bank.includes('01880001'));

  const idCard = maskIdCardNumber('110101199001011234');
  assert.equal(idCard, '1101**********1234');
  assert.ok(!idCard.includes('19900101'));
});

test('collectRuntimeEnvCredentialInventory 仅返回脱敏摘要，绝不泄露明文环境变量密钥', () => {
  const prevAppId = process.env.OCEAN_ENGINE_APP_ID;
  const prevSecret = process.env.OCEAN_ENGINE_APP_SECRET;
  const prevDeepseek = process.env.DEEPSEEK_API_KEY;
  try {
    process.env.OCEAN_ENGINE_APP_ID = '1884735816124472';
    process.env.OCEAN_ENGINE_APP_SECRET = 'raw_ocean_secret_never_leak_99999';
    process.env.DEEPSEEK_API_KEY = 'sk-deepseek-never-leak-77777777';

    const items = collectRuntimeEnvCredentialInventory();
    const ocean = items.find((i) => i.id === 'env_ocean_engine_app');
    assert.ok(ocean, '应盘点出巨量商业开放平台运行时应用');
    assert.equal(ocean.public_identifier, '1884735816124472');
    assert.equal(ocean.source, 'env_runtime');
    assert.ok(ocean.secret_fields_masked.OCEAN_ENGINE_APP_SECRET.includes('***'));

    const serialized = JSON.stringify(items);
    assert.ok(!serialized.includes('raw_ocean_secret_never_leak_99999'));
    assert.ok(!serialized.includes('sk-deepseek-never-leak-77777777'));
  } finally {
    if (prevAppId === undefined) delete process.env.OCEAN_ENGINE_APP_ID;
    else process.env.OCEAN_ENGINE_APP_ID = prevAppId;
    if (prevSecret === undefined) delete process.env.OCEAN_ENGINE_APP_SECRET;
    else process.env.OCEAN_ENGINE_APP_SECRET = prevSecret;
    if (prevDeepseek === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = prevDeepseek;
  }
});

test('巨量引擎 OAuth2 授权链接包含 material_auth=1 与正确回调地址', () => {
  const res = buildUaOauthAuthorizeUrl({
    platform: 'ocean_engine',
    clientId: '1884735816124472',
    redirectUri: 'https://www.luckygua.cn/game-analysis/api/ua/oauth/ocean_engine/callback',
    state: 'signed_state_ocean',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.ok(res.authorize_url.includes('app_id=1884735816124472'));
    assert.ok(res.authorize_url.includes('material_auth=1'));
    assert.ok(res.authorize_url.includes('state=signed_state_ocean'));
  }
});

test('accounts-vault/db.ts 源码静态防泄漏校验：不得硬编码未脱敏身份证号或完整银行卡号', () => {
  const dbPath = path.resolve(process.cwd(), 'src/server/accounts-vault/db.ts');
  const src = fs.readFileSync(dbPath, 'utf8');
  assert.equal(/\b[1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/.test(src), false);
  assert.equal(/'\d{17,19}'/.test(src), false);
});

test('发行中心零假数据静态守卫：无假达人种子、无矩阵假规则、无合成测试回传、无僵尸晨报模块', () => {
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src/server/publishing-autopilot.ts')), false);
  const ecoSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/publishing-ecosystem.ts'), 'utf8');
  assert.equal(ecoSrc.includes('COLD_START_CREATOR_SEEDS'), false);
  const matrixSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/publishing/matrix-and-decisions.ts'), 'utf8');
  assert.equal(matrixSrc.includes('seedPilotMatrixRules'), false);
  const postbackSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/postbacks.ts'), 'utf8');
  assert.equal(postbackSrc.includes('`test_openid_'), false);
  assert.equal(postbackSrc.includes('`gdt_test_'), false);
});

test('腾讯广告 v3.0 双轨同步与小游戏指标静态守卫', () => {
  const metricsSyncSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/metrics-sync.ts'), 'utf8');
  assert.equal(metricsSyncSrc.includes('FROM tencent_ads_daily_reports_raw'), true);
  assert.equal(/\btencent_ads_daily_report_raw\b/.test(metricsSyncSrc), false);

  const tencentAdsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/tencent-ads.ts'), 'utf8');
  assert.equal(tencentAdsSrc.includes('mini_game_register_users'), true);

  const adaptersSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/adapters.ts'), 'utf8');
  assert.equal(adaptersSrc.includes('merge_fund_type_funds/get'), true);
  assert.equal(adaptersSrc.includes('FUND_TYPE_FLOW_SOURCE_AD_FUND'), true);
});

test('主密钥与登录密码解耦迁移：配置独立 UA_CREDENTIALS_SECRET 后平滑兼容历史密码密文并可无损重加密', () => {
  const prevUa = process.env.UA_CREDENTIALS_SECRET;
  const prevVault = process.env.STUDIO_VAULT_MASTER_KEY;
  const prevGa = process.env.GA_ACCESS_PASSWORD;
  try {
    delete process.env.UA_CREDENTIALS_SECRET;
    delete process.env.STUDIO_VAULT_MASTER_KEY;
    process.env.GA_ACCESS_PASSWORD = 'legacy-login-password-old';

    const legacyUaCipher = encryptCredentialsPayload({ access_token: 'tok_live_abc', refresh_token: 'ref_live_xyz' });
    const legacyVaultCipher = encryptVaultSecretsMap({ api_key: 'vidu_secret_999' });

    // 上线独立主密钥后，旧密文通过降级密钥无损解密并标记 usedFallbackKey=true
    process.env.UA_CREDENTIALS_SECRET = 'independent-master-kek-2026-strong';
    const uaDec = decryptCredentialsPayloadWithMeta(legacyUaCipher);
    assert.equal(uaDec.usedFallbackKey, true);
    assert.equal(uaDec.payload.access_token, 'tok_live_abc');

    const vaultDec = decryptVaultSecretsMapWithMeta(legacyVaultCipher);
    assert.equal(vaultDec.usedFallbackKey, true);
    assert.equal(vaultDec.secrets.api_key, 'vidu_secret_999');

    // 重加密至独立主密钥后，哪怕日后改掉网站登录密码也绝不影响解密
    const migratedUaCipher = encryptCredentialsPayload(uaDec.payload);
    const migratedVaultCipher = encryptVaultSecretsMap(vaultDec.secrets);
    process.env.GA_ACCESS_PASSWORD = 'rotated-new-login-password-2027';

    const afterRotateUa = decryptCredentialsPayloadWithMeta(migratedUaCipher);
    assert.equal(afterRotateUa.usedFallbackKey, false);
    assert.equal(afterRotateUa.payload.access_token, 'tok_live_abc');

    const afterRotateVault = decryptVaultSecretsMapWithMeta(migratedVaultCipher);
    assert.equal(afterRotateVault.usedFallbackKey, false);
    assert.equal(afterRotateVault.secrets.api_key, 'vidu_secret_999');
  } finally {
    if (prevUa === undefined) delete process.env.UA_CREDENTIALS_SECRET;
    else process.env.UA_CREDENTIALS_SECRET = prevUa;
    if (prevVault === undefined) delete process.env.STUDIO_VAULT_MASTER_KEY;
    else process.env.STUDIO_VAULT_MASTER_KEY = prevVault;
    if (prevGa === undefined) delete process.env.GA_ACCESS_PASSWORD;
    else process.env.GA_ACCESS_PASSWORD = prevGa;
  }
});

test('金融级审批二次口令、oCPX 多户精准路由与巨量 IAA 事件映射防回归守卫', () => {
  const prevPin = process.env.UA_APPROVAL_PIN;
  try {
    delete process.env.UA_APPROVAL_PIN;
    assert.equal(verifyApprovalPin(undefined), true);

    process.env.UA_APPROVAL_PIN = '8848-safe-pin';
    assert.equal(verifyApprovalPin(''), false);
    assert.equal(verifyApprovalPin('wrong-pin'), false);
    assert.equal(verifyApprovalPin('8848-safe-pin'), true);
  } finally {
    if (prevPin === undefined) delete process.env.UA_APPROVAL_PIN;
    else process.env.UA_APPROVAL_PIN = prevPin;
  }

  // 巨量 IAA 看广告事件绝不可误映射为付费充值事件 active_pay
  assert.notEqual(OCEAN_EVENT_MAP.ad_view_3, 'active_pay');
  assert.equal(OCEAN_EVENT_MAP.ad_view_3, 'in_app_ad_impr');

  // 腾讯多账户按 game_key 精准路由，未绑定游戏返回 null 绝不串户
  const mappingsJson = JSON.stringify([
    { gameKey: 'huahua', accountId: '82178237' },
    { gameKey: 'blackrosa', accountId: '93143876' },
    { gameKey: 'caizhu', accountId: '83250829' },
  ]);
  assert.equal(matchTencentAdvertiserIdForGame('huahua', mappingsJson), '82178237');
  assert.equal(matchTencentAdvertiserIdForGame('blackrosa', mappingsJson), '93143876');
  assert.equal(matchTencentAdvertiserIdForGame('songjiang', mappingsJson), null);

  // 关键金融风控源码静态守卫（Fail-Closed / 行锁 / v3.0 写接口 / 归因守恒 / XSS 转义）
  const campSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/campaigns.ts'), 'utf8');
  assert.equal(campSrc.includes('FOR UPDATE'), true);
  assert.equal(campSrc.includes("remoteSync.mode === 'live_write' && !remoteSync.synced_remote"), true);
  assert.equal(campSrc.includes('if (!params.confirmed)'), true);

  const adaptersSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/adapters.ts'), 'utf8');
  assert.equal(adaptersSrc.includes('/open_api/v3.0/promotion/status/update/'), true);
  assert.equal(adaptersSrc.includes('/open_api/2/ad/update/status/'), false);

  const metricsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/metrics-sync.ts'), 'utf8');
  assert.equal(metricsSrc.includes('replaceSyncedChannelCosts'), true);
  assert.equal(metricsSrc.includes('allocateCohortProportionally'), true);
  assert.equal(metricsSrc.includes('GREATEST(attributed_new_users'), false);
  assert.equal(metricsSrc.includes('BETWEEN 0 AND 6'), true);
  assert.equal(metricsSrc.includes('AND is_active = 1'), true);

  const routesSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/routes/ua-ad-center.ts'), 'utf8');
  assert.equal(routesSrc.includes('allowVerifiedStatus: false'), true);
  assert.equal(routesSrc.includes('escapeHtml(result.message)'), true);
});

test('fetchJson 自动补齐 JSON Content-Type，且投手实名管理已统一收口至账号与密钥中心', () => {
  const fetchJsonSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/client/fetchJson.ts'), 'utf8');
  assert.equal(fetchJsonSrc.includes("typeof init.body === 'string'"), true);
  assert.equal(fetchJsonSrc.includes("headers.set('Content-Type', 'application/json')"), true);

  const vaultPageSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/client/pages/AccountsVaultPage.tsx'), 'utf8');
  assert.equal(vaultPageSrc.includes("value: 'operators'"), true);
  assert.equal(vaultPageSrc.includes('VaultOperatorsTab'), true);

  const vaultHookSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/client/components/accounts-vault/useAccountsVault.ts'),
    'utf8',
  );
  assert.equal(vaultHookSrc.includes('useSearchParams'), true);
  assert.equal(vaultHookSrc.includes('!res?.ok || !res.operator || !res.authorize_url'), true);

  const uaAccountsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/client/components/ua-ad-center/UaAccountsTab.tsx'),
    'utf8',
  );
  assert.equal(uaAccountsSrc.includes("navigate('/accounts?tab=operators')"), true);
  assert.equal(uaAccountsSrc.includes('onOpenOperatorModal'), false);

  const uaModalsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/client/components/ua-ad-center/UaModals.tsx'),
    'utf8',
  );
  assert.equal(uaModalsSrc.includes('operatorModalOpen'), false);
});
