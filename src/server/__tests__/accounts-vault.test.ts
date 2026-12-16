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
  encryptVaultSecretsMap,
  maskVaultSecretsMap,
} from '../accounts-vault/crypto';
import { collectRuntimeEnvCredentialInventory } from '../accounts-vault/db';
import { buildUaOauthAuthorizeUrl } from '../ua-ad-center';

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
