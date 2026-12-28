/**
 * FO3DB 真实卡池抓取脚本
 *
 * 数据来源：https://cn.fifaaddict.com/fo3db.php（FIFA Online 3 韩服数据库）
 * 流程：
 *   1. 按赛季抓列表页（fo3db.php?q=player&season=X&limit=500），提取 id/名字/主位置/OVR
 *   2. 并发抓详情页（fo3player.php?id=X），提取身高/体重/多位置 OVR/参与度/俱乐部/国籍
 *   3. 输出 src/game/fo3cards.ts（TypeScript 源文件，直接由 data.ts 消费）
 *
 * 特性（Traits）与称号（Specialities）由页面 JS 异步加载（有反爬），脚本不抓，
 * 统一交给引擎 traitsFor() 按位置/OVR 生成，保持与现有逻辑一致。
 *
 * 用法：npx tsx scripts/fetch-fo3db.ts [--top N] [--season a,b,c]
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BASE = 'https://cn.fifaaddict.com';
const OUT = resolve(import.meta.dirname, '../src/game/fo3cards.ts');

/** 精选赛季：FO3 代码 → 我们的 Season 枚举 */
const SEASON_MAP: Record<string, string> = {
  ucl2006: '06U',
  eu2008: '08E',
  ucl2010: '10U',
  '16ec': '16EC',
  '2017': '2017',
  kl2002: 'KL02',
  el: 'EL',
  wl: 'WL',
};

/** FO3 位置 → 我们的 13 位置（尽量贴近语义） */
const POS_MAP: Record<string, string> = {
  st: 'ST', cf: 'CF', lf: 'LW', rf: 'RW', lw: 'LW', rw: 'RW',
  cam: 'CAM', cm: 'CM', cdm: 'CDM', lm: 'LM', rm: 'RM',
  lb: 'LB', rb: 'RB', lwb: 'LB', rwb: 'RB', cb: 'CB', sw: 'CB', gk: 'GK',
};

/** 常用国家英文 → 中文（显示用），未命中的保留英文 */
const NATION_CN: Record<string, string> = {
  Spain: '西班牙', Portugal: '葡萄牙', Argentina: '阿根廷', Brazil: '巴西',
  Germany: '德国', France: '法国', Italy: '意大利', England: '英格兰',
  Holland: '荷兰', Croatia: '克罗地亚', Uruguay: '乌拉圭', Wales: '威尔士',
  'Czech Republic': '捷克', Ukraine: '乌克兰', Sweden: '瑞典', Cameroon: '喀麦隆',
  Russia: '俄罗斯', 'China PR': '中国', 'Korea Republic': '韩国', Belgium: '比利时',
  Poland: '波兰', Colombia: '哥伦比亚', Chile: '智利', Mexico: '墨西哥',
  'Ivory Coast': '科特迪瓦', 'Northern Ireland': '北爱尔兰', Ireland: '爱尔兰',
  Denmark: '丹麦', Serbia: '塞尔维亚', Turkey: '土耳其', Japan: '日本',
  Switzerland: '瑞士', Nigeria: '尼日利亚', Ghana: '加纳', Egypt: '埃及',
  Senegal: '塞内加尔', Bosnia: '波黑', Slovenia: '斯洛文尼亚', Greece: '希腊',
  Norway: '挪威', Scotland: '苏格兰', Australia: '澳大利亚', USA: '美国',
};

interface RawCard {
  fo3Id: string;
  name: string;
  season: string;
  pos: string;
  ovr: number;
  club: string;
  nation: string;
  height: number;
  alt: string[];
  workrate: { att: number; def: number };
}

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

async function getText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'user-agent': UA, 'accept': 'text/html' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

/** 列表页：id/名字/主位置/OVR */
async function fetchList(seasonCode: string): Promise<{ id: string; name: string; pos: string; ovr: number }[]> {
  const url = `${BASE}/fo3db.php?q=player&season=${seasonCode}&limit=500`;
  const html = await getText(url);
  // 每个球员块：<div class="player_info_list player_name">...<a href="/fo3player.php?id=123"> <span class="label_lg">名字</span>...
  const items: { id: string; name: string; pos: string; ovr: number }[] = [];
  const re = /<div class="player_info_list player_name">[\s\S]*?href="\/fo3player\.php\?id=(\d+)"[\s\S]*?<span class="label_lg">([^<]*)<\/span>[\s\S]*?<div class="player_info_list player_position">[\s\S]*?rel="([a-z]+)"[\s\S]*?rel="(\d+)"[\s\S]*?<\/div>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    items.push({ id: m[1], name: m[2], pos: m[3], ovr: Number(m[4]) });
  }
  return items;
}

function extract(html: string, from: string, to: string): string {
  const i = html.indexOf(from);
  if (i < 0) return '';
  const j = html.indexOf(to, i);
  if (j < 0) return '';
  return html.slice(i + from.length, j).trim();
}

/** 详情页：身高/体重/多位置/参与度/club/nation */
async function fetchDetail(id: string): Promise<Partial<RawCard>> {
  const html = await getText(`${BASE}/fo3player.php?id=${id}`);
  const out: Partial<RawCard> = { fo3Id: id, alt: [], workrate: { att: 0, def: 0 } };

  const height = extract(html, '身高</span> <b>', '</b>');
  if (height && Number.isFinite(Number(height))) out.height = Number(height);

  // 多位置 OVR：<div class="zone_circle st player_position_active"><span class="stat_value pos-st" rel="82">82</span>
  const zones = [...html.matchAll(/<div class="zone_circle (\w+)[^"]*">\s*<span class="stat_value pos-\w+" rel="(\d+)"/g)];
  const posOvr = new Map<string, number>();
  for (const z of zones) posOvr.set(z[1], Number(z[2]));
  const mapped = [...posOvr.entries()]
    .filter(([p]) => POS_MAP[p])
    .map(([p, v]) => ({ p: POS_MAP[p], v }));
  if (mapped.length) {
    const best = mapped.reduce((a, b) => (b.v > a.v ? b : a));
    out.pos = best.p;
    out.ovr = best.v;
    out.alt = [...new Set(
      mapped
        .filter(x => x.p !== best.p && x.v >= best.v - 4)
        .sort((a, b) => b.v - a.v)
        .map(x => x.p),
    )];
  }

  // 参与度：<span class="att" ...><b>3</b></span> <span class="def" ...><b>1</b></span>
  const att = extract(html, 'title="Attact Workrate"', '</b>').match(/<b>(\d)/);
  const def = extract(html, 'title="Defend Workrate"', '</b>').match(/<b>(\d)/);
  if (att) out.workrate!.att = Number(att[1]);
  if (def) out.workrate!.def = Number(def[1]);

  // meta description：球员信息 名字 (英文名) 赛季 X 生日 X 国籍 X 球队 FC Barcelona 联赛 Liga BBVA 位置 x
  const meta = html.match(/name="description" content="([^"]+)"/);
  if (meta) {
    const desc = meta[1];
    const nationPart = desc.split(' 国籍 ')[1]?.split(' 球队 ')[0] ?? '';
    const clubPart = desc.split(' 球队 ')[1]?.split(' 联赛 ')[0] ?? '';
    out.nation = NATION_CN[nationPart] ?? nationPart;
    out.club = clubPart;
  }
  return out;
}

async function fetchSeason(seasonCode: string, top: number): Promise<RawCard[]> {
  const list = await fetchList(seasonCode);
  const picked = [...list].sort((a, b) => b.ovr - a.ovr).slice(0, top);
  const cards: RawCard[] = [];
  const CONCURRENCY = 5;
  let idx = 0;
  const worker = async () => {
    while (idx < picked.length) {
      const it = picked[idx++];
      try {
        const d = await fetchDetail(it.id);
        cards.push({
          fo3Id: d.fo3Id ?? it.id,
          name: it.name,
          season: SEASON_MAP[seasonCode],
          pos: d.pos ?? it.pos,
          ovr: d.ovr ?? it.ovr,
          club: d.club ?? '',
          nation: d.nation ?? '',
          height: d.height ?? 0,
          alt: d.alt ?? [],
          workrate: d.workrate ?? { att: 0, def: 0 },
        });
      } catch (e) {
        console.warn(`[${seasonCode}] 跳过 ${it.id} ${it.name}: ${(e as Error).message}`);
      }
      await new Promise(r => setTimeout(r, 60));
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return cards;
}

function seasonEnum(): string {
  const s = Object.values(SEASON_MAP);
  return `export type Fo3Season = ${[...new Set(s)].map(x => `'${x}'`).join(' | ')};`;
}

function main(): void {
  const args = process.argv.slice(2);
  let top = 200;
  let seasons: string[] | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--top') top = Number(args[i + 1]);
    if (args[i] === '--season') seasons = args[i + 1].split(',');
  }
  const targets = seasons ?? Object.keys(SEASON_MAP);

  console.log(`开始抓取 ${targets.length} 个赛季，每赛季 OVR 前 ${top} 名`);
  const started = Date.now();

  (async () => {
    const all: RawCard[] = [];
    for (const code of targets) {
      const cards = await fetchSeason(code, top);
      all.push(...cards);
      console.log(`[${code}] 完成 ${cards.length} 张`);
    }

    all.sort((a, b) => (a.season === b.season ? b.ovr - a.ovr : a.season.localeCompare(b.season)));

    const lines = [
      '// 由 scripts/fetch-fo3db.ts 自动生成，勿手改',
      'export interface Fo3RawCard {',
      "  fo3Id: string; // FO3DB 原始卡 id",
      "  name: string;",
      "  season: Fo3Season;",
      "  pos: string;",
      "  ovr: number;",
      "  club: string;",
      "  nation: string;",
      "  height: number;",
      "  alt: string[];",
      "  workrate: { att: number; def: number };",
      '}',
      seasonEnum(),
      // JSON.parse 避免 TS 对上千条对象字面量做联合类型推断（TS2590）
      `export const FO3_CARDS: Fo3RawCard[] = JSON.parse(${JSON.stringify(JSON.stringify(all))}) as Fo3RawCard[];`,
      '',
    ].join('\n');
    writeFileSync(OUT, lines);
    console.log(`共 ${all.length} 张卡 -> ${OUT}`);
    console.log(`耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`);
  })().catch(e => {
    console.error(e);
    process.exit(1);
  });
}

main();
