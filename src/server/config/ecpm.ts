/**
 * 预估 eCPM 配置表，按 (game_key, ad_type, scene) 三级查找逐级回退到默认值。
 * 单位：人民币元 / 千次曝光（千次有效广告展示的预估收益，不是真实结算数据）。
 *
 * 数据来源：基于历史结算回看 + 同行业平均水平人工维护，每月人工 review 一次校准。
 * Phase 2 接入流量主结算 API 后，可改为定期自动校准。
 *
 * Dashboard 上展示金额时必须显式标注"估算值"，避免被业务方误读为真实收入。
 */

const ECPM_TABLE: Record<string, number> = {
  // hotpot
  'hotpot.reward.level_fail_revive': 35,
  'hotpot.reward.daily_bonus': 28,
  'hotpot.interstitial.level_clear': 12,
  'hotpot.reward': 30,
  'hotpot.interstitial': 12,
  'hotpot._default': 20,

  // huahua
  'huahua.reward.daily_bonus': 30,
  'huahua.reward.merge_double': 32,
  'huahua.interstitial.level_clear': 10,
  'huahua.reward': 28,
  'huahua.interstitial': 10,
  'huahua._default': 18,

  // caizhu
  'caizhu.reward.level_prop_colorBlast': 24,
  'caizhu.reward.level_prop_crossClear': 24,
  'caizhu.reward.level_prop_wildNext': 24,
  'caizhu.custom.classic_native_template': 8,
  'caizhu.reward.daily_bonus': 26,
  'caizhu.interstitial.level_clear': 9,
  'caizhu.reward': 24,
  'caizhu.custom': 8,
  'caizhu.interstitial': 9,
  'caizhu._default': 15,

  // petTower（灵宠消消塔，含旧微信包 xiaochu 的广告位）
  'petTower.reward.staminaRecovery': 24,
  'petTower.reward.signDouble': 24,
  'petTower.reward.dailyTaskBonus': 24,
  'petTower.reward.newbieFirstClearDouble': 26,
  'petTower.reward.settleDouble': 26,
  'petTower.reward.revive': 28,
  'petTower.reward': 24,
  'petTower._default': 15,

  // cunkou（村口大战外星人）Unity v1.3.1 全场景广告位（兼容旧 PixiJS 历史键）
  'cunkou.reward.revive': 28,
  'cunkou.reward.double': 26,
  'cunkou.reward.all_perks': 28,
  'cunkou.reward.reroll': 24,
  'cunkou.reward.speed_2x': 24,
  'cunkou.reward.auto_host': 26,
  'cunkou.reward.shop_ingot': 24,
  'cunkou.reward.shop_stamina': 24,
  'cunkou.reward.recruit': 25,
  'cunkou.reward.stamina': 24,
  'cunkou.reward.idle': 25,
  'cunkou.reward.welfare_double': 24,
  'cunkou.reward.sign_double': 24,
  'cunkou.reward.patrol_sweep': 25,
  'cunkou.reward.settleDouble': 26,
  'cunkou.reward.loseBonus': 24,
  'cunkou.reward.stallPellets': 24,
  'cunkou.reward.craftParts': 24,
  'cunkou.reward.dailyGift': 24,
  'cunkou.reward.junkyard': 24,
  'cunkou.reward.pileFill': 24,
  'cunkou.reward': 25,
  'cunkou.interstitial': 10,
  'cunkou._default': 15,

  // wujin_wenzhang（无尽纹章）
  'wujin_wenzhang.reward.revive': 28,
  'wujin_wenzhang.reward.shopRefresh': 24,
  'wujin_wenzhang.reward.freeUnit': 24,
  'wujin_wenzhang.reward.doubleStar': 26,
  'wujin_wenzhang.reward.dailyFreeRoll': 24,
  'wujin_wenzhang.reward': 25,
  'wujin_wenzhang._default': 15,

  // blackrosa（墨字防线）
  'blackrosa.reward.chest_speed': 24,
  'blackrosa.reward.starter_gift': 26,
  'blackrosa.reward.emitter': 24,
  'blackrosa.reward.skin': 24,
  'blackrosa.reward.reroll': 24,
  'blackrosa.reward.stamina': 24,
  'blackrosa.reward.checkin_double': 24,
  'blackrosa.reward.checkin_bonus': 24,
  'blackrosa.reward.double': 26,
  'blackrosa.reward.revive': 28,
  'blackrosa.reward': 25,
  'blackrosa._default': 15,

  // songjiang（营救宋江）广告位跟 code_3 AdStub 的按钮对齐
  'songjiang.reward.stamina': 24,
  'songjiang.reward.double_coin': 26,
  'songjiang.reward.keep_star': 28,
  'songjiang.reward.double_salary': 24,
  'songjiang.reward.lottery': 24,
  'songjiang.reward.shovel': 24,
  'songjiang.reward.rescue': 28,
  'songjiang.reward.free_item': 24,
  'songjiang.reward': 25,
  'songjiang._default': 15,

  // biehuang（宋江别慌张）广告位跟 code_2 Ads.Show 的入口对齐
  'biehuang.reward.shop_ingot': 24,
  'biehuang.reward.shop_stamina': 24,
  'biehuang.reward.recruit': 24,
  'biehuang.reward.stamina': 24,
  'biehuang.reward.idle': 24,
  'biehuang.reward.reroll': 24,
  'biehuang.reward.double': 26,
  'biehuang.reward.revive': 28,
  'biehuang.reward': 25,
  'biehuang._default': 15,

  // duanju（翻盘女王）广告位跟 game2D_duanju AdsConfig 的入口对齐
  'duanju.reward.rushOrder': 26,
  'duanju.reward.liveBoost': 26,
  'duanju.reward.offlineDouble': 24,
  'duanju.reward.rushRenovate': 24,
  'duanju.reward.heroExtra': 24,
  'duanju.reward.altEnding': 28,
  'duanju.reward': 25,
  'duanju._default': 15,

  // mori（末日囤货狂）客户端广告位还没接上，先给激励和默认口径
  'mori.reward': 25,
  'mori._default': 15,

  // mohuo（刷宝大侠）全 IAA 激励视频广告位与 RewardGate sceneId 对齐
  'mohuo.reward.offline_double': 26,
  'mohuo.reward.auto_privilege': 28,
  'mohuo.reward.forge_speedup': 25,
  'mohuo.reward.worldtree_speedup': 25,
  'mohuo.reward.cavern_stamina': 24,
  'mohuo.reward.shop_refresh': 24,
  'mohuo.reward.equip_reforge': 26,
  'mohuo.reward': 25,
  'mohuo._default': 15,

  // naiyou（奶油捏捏消）全 IAA 激励视频广告位与历史 RewardedAdPlacement 对齐
  'naiyou.reward.victory_double': 26,
  'naiyou.reward.crisis_revive': 28,
  'naiyou.reward.booster_free': 25,
  'naiyou.reward.checkin_double': 24,
  'naiyou.reward.gacha_spin': 25,
  'naiyou.reward.offline_double': 26,
  'naiyou.reward': 25,
  'naiyou._default': 15,

  // sanguozc（三国占城令）全 IAA 激励视频广告位与 code_5 RewardGate 对齐
  'sanguozc.reward.stratagem_take_all': 30,
  'sanguozc.reward.stratagem_reroll_gold': 28,
  'sanguozc.reward.chest_speedup': 26,
  'sanguozc.reward.chest_double': 28,
  'sanguozc.reward.victory_double_wood': 27,
  'sanguozc.reward.defeat_revenge': 28,
  'sanguozc.reward.battle_speed_daily': 26,
  'sanguozc.reward.offline_territory_2x': 27,
  'sanguozc.reward.emergency_airdrop': 28,
  'sanguozc.reward.shop_refresh': 24,
  'sanguozc.reward.arena_ticket_refill': 25,
  'sanguozc.reward.season_pass_unlock': 29,
  'sanguozc.reward': 27,
  'sanguozc._default': 18,

  // dresssort（一裙又一裙）
  'dresssort.reward.energy': 24,
  'dresssort.reward.pack_column': 24,
  'dresssort.reward': 25,
  'dresssort._default': 15,

  // jiancai（扫荡菜场）
  'jiancai.reward.basket': 24,
  'jiancai.reward.stamina': 24,
  'jiancai.reward.special': 26,
  'jiancai.reward': 25,
  'jiancai._default': 15,

  // xiaochu
  'xiaochu.reward.staminaRecovery': 24,
  'xiaochu.reward.signDouble': 24,
  'xiaochu.reward.dailyTaskBonus': 24,
  'xiaochu.reward.newbieFirstClearDouble': 26,
  'xiaochu.reward.settleDouble': 26,
  'xiaochu.reward.revive': 28,
  'xiaochu.reward': 25,
  'xiaochu._default': 15,

  // 全局兜底
  '_default.reward': 25,
  '_default.interstitial': 10,
  '_default': 15,
};

/**
 * 三级回退查找：(game.adType.scene) → (game.adType) → (game._default) → (_default.adType) → (_default)
 * 任何级别命中即返回。
 */
export function getEstimatedEcpm(gameKey: string, adType: string, scene: string): number {
  const candidates = [
    `${gameKey}.${adType}.${scene}`,
    `${gameKey}.${adType}`,
    `${gameKey}._default`,
    `_default.${adType}`,
    '_default',
  ];
  for (const key of candidates) {
    const v = ECPM_TABLE[key];
    if (typeof v === 'number' && v > 0) return v;
  }
  return 15;
}

/** 由 ad_show_count 估算收益（人民币元）：count / 1000 * ecpm */
export function estimateRevenueCny(adShowCount: number, ecpm: number): number {
  if (adShowCount <= 0 || ecpm <= 0) return 0;
  return Math.round((adShowCount / 1000) * ecpm * 100) / 100;
}
