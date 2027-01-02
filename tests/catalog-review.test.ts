import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Shop, ShopSummary, MenuItem } from '../src/data/types.ts';
import { kindOf } from '../scripts/classify-menu-items.ts';
import { auditCatalog } from '../scripts/audit-catalog.ts';
import { defaultFilters, matchesFilters, recommendItems, matchingItems } from '../src/lib/catalog.ts';
import { toMenuDocument } from '../src/lib/menu-document.ts';
import { menuPlainText, menuTotal } from '../src/lib/menu-export.ts';

const shops: Shop[] = readdirSync('src/data/shops').filter(f => f.endsWith('.json')).flatMap(f => JSON.parse(readFileSync(`src/data/shops/${f}`, 'utf8')).shops);
const records = readdirSync('docs/reviews').filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(readFileSync(`docs/reviews/${f}`, 'utf8')));
const items = (s: Shop) => s.menuSections.flatMap(section => section.items);
const hash = (ids: string[]) => createHash('sha256').update([...ids].sort().join('\n')).digest('hex');

test('月次変更台帳は既存の全IDを保持し、記録された変更・追加が検索データまで届く', () => {
  const additions = records.flatMap(r => r.additions) as { shopId: string; item: MenuItem }[];
  const addedIds = new Set(additions.map(a => a.item.id));
  assert.equal(hash(shops.map(s => s.id)), records[0].baselineShopIdsSha256);
  assert.equal(hash(shops.flatMap(s => items(s).filter(i => !addedIds.has(i.id)).map(i => i.id))), records[0].baselineItemIdsSha256);
  const expected = new Map<string, Record<string, unknown>>();
  for (const r of records) {
    for (const a of r.additions) expected.set(a.item.id, { ...a.item });
    for (const c of r.changes) {
      assert.ok(c.reason);
      const fields: Record<string, unknown> = { ...expected.get(c.itemId), ...c.after };
      for (const key of c.cleared ?? []) {
        assert.equal(key, 'recommendationGroup');
        assert.ok(c.before[key]);
        fields[key] = undefined;
      }
      expected.set(c.itemId, fields);
    }
  }
  const expectedShops = new Map<string, Record<string, unknown>>();
  for (const r of records) for (const c of r.shopChanges) {
    assert.ok(c.reason); expectedShops.set(c.shopId, { ...expectedShops.get(c.shopId), ...c.after });
  }
  for (const [id, fields] of expectedShops) {
    const actual = shops.find(s => s.id === id)!; assert.ok(actual);
    for (const [key, value] of Object.entries(fields)) assert.deepEqual(actual[key as keyof Shop], value, id);
  }
  const summaries = JSON.parse(readFileSync('src/data/generated-index.json', 'utf8')).shops;
  for (const [id, fields] of expected) {
    const shop = shops.find(s => items(s).some(i => i.id === id))!;
    assert.ok(shop, id);
    const item = items(shop).find(i => i.id === id)!;
    for (const [key, value] of Object.entries(fields)) assert.deepEqual(item[key as keyof MenuItem], value, `${id}: ${key}`);
    assert.ok(matchingItems(summaries.find((s: Shop) => s.id === shop.id), item.name).some(i => i.id === id), id);
  }
  assert.equal(shops.reduce((n, s) => n + items(s).length, 0), records[0].before.items + additions.length);
});

test('巡回検査は通貨・ID・商品分類の破損を検出し、容量未指定は検討候補として区別する', () => {
  const clean = auditCatalog(shops); assert.deepEqual(clean.errors, []);
  const broken = structuredClone(shops);
  const american = broken.find(s => s.era === 'america-1920s')!; american.currency = 'JPY';
  const coffee = broken.find(s => s.id === 'kissaten-1')!;
  items(coffee).find(i => i.name === 'アメリカン')!.kind = 'food';
  const target = items(coffee); target[1].id = target[0].id; target[0].price = -1;
  const codes = auditCatalog(broken).errors.map(e => e.code);
  for (const code of ['currency', 'coffee-kind', 'duplicate-id', 'price']) assert.ok(codes.includes(code), code);
  assert.equal(clean.candidates.filter(c => c.code === 'unspecified-quantity').length, 0);
  const ambiguous = structuredClone(shops.find(s => s.id === 'stationery-victorian-1')!);
  const ink = items(ambiguous).find(i => i.name === '黒インク 小瓶')!;
  ink.description = '内容量の記載がないインク。';
  assert.ok(auditCatalog([ambiguous]).candidates.some(c => c.code === 'unspecified-quantity' && c.itemId === ink.id));
  assert.ok(clean.candidates.every(c => !clean.errors.includes(c)));
});

test('時間パックは通常利用より割高にならず、無料の変更・試奏と入浴料も出力・合計できる', () => {
  for (const [shopId, baseName, packName] of [
    ['net-cafe-heisei-2', 'ワープロ利用 一時間', '文書作成 二時間'],
    ['net-cafe-heisei-3', 'インターネット席 一時間', '調べもの端末 二時間'],
  ]) {
    const s = shops.find(s => s.id === shopId)!;
    const base = items(s).find(i => i.name === baseName)!, pack = items(s).find(i => i.name === packName)!;
    assert.ok(pack.price <= base.price * 2); assert.match(pack.description, /入店時/);
    const broken = structuredClone(s); items(broken).find(i => i.id === pack.id)!.price = base.price * 3;
    assert.ok(auditCatalog([broken]).candidates.some(c => c.code === 'duration-price'));
  }
  for (const id of ['bento-heisei-2', 'music-store-heisei-3', 'bathhouse-1']) {
    const shop = shops.find(s => s.id === id)!;
    const free = items(shop).filter(i => i.price === 0);
    if (id !== 'bathhouse-1') assert.ok(free.length);
    const chosen = [...free, items(shop).find(i => i.price > 0)!];
    const doc = toMenuDocument(shop, { itemIds: chosen.map(i => i.id) });
    assert.equal(menuTotal(doc), chosen.reduce((n, i) => n + i.price, 0));
    for (const i of chosen) assert.ok(menuPlainText(doc).includes(i.name));
    assert.ok(recommendItems(items(shop)).every(i => !['fee', 'service', 'addon'].includes(i.kind)));
  }
});


test('昭和の並酒は量に応じた料金になり、英国食料品店は包装の内容量を説明する', () => {
  const tavern = shops.find(s => s.id === 'izakaya-showa-2')!;
  const one = items(tavern).find(i => i.name === '日本酒 一合')!;
  const two = items(tavern).find(i => i.name === '燗酒 二合')!;
  assert.equal(two.price, one.price * 2);
  assert.match(one.description, /180ml/); assert.match(two.description, /360ml/);
  const grocers = shops.filter(s => s.era === 'victorian' && s.category === 'grocer');
  assert.equal(grocers.length, 3);
  assert.equal(auditCatalog(grocers).candidates.filter(c => c.code === 'unspecified-quantity').length, 0);
  for (const shop of grocers) {
    const bottle = items(shop).find(i => i.name === '酢 小瓶')!;
    assert.match(bottle.description, /半英パイント.*284ml/);
    const doc = menuPlainText(toMenuDocument(shop, { itemIds: [bottle.id] }));
    assert.ok(doc.includes(bottle.description));
    assert.ok(doc.includes('容器代を含みます'));
  }
});


void test('米英の容量と重量を区別し、無料の挽き分けは豆代を含まず出力・合計できる', () => {
  const american = shops.find(s => s.id === 'general-store-america-1920s-3')!;
  const vinegar = items(american).find(i => i.name === '酢 小瓶')!;
  assert.match(vinegar.description, /半米液量パイント.*237ml/);
  const inkShop = shops.find(s => s.id === 'stationery-victorian-1')!;
  const ink = items(inkShop).find(i => i.name === '黒インク 小瓶')!;
  assert.match(ink.description, /二英液量オンス.*57ml/);
  const beans = items(american).find(i => i.name === '珈琲豆 小袋')!;
  const grinding = items(american).find(i => i.name === '購入した珈琲豆の挽き分け')!;
  assert.equal(grinding.kind, 'service'); assert.equal(grinding.price, 0);
  assert.match(grinding.description, /豆の代金は別/);
  assert.ok(!recommendItems(items(american)).some(i => i.id === grinding.id));
  const doc = toMenuDocument(american, { itemIds: [beans.id, grinding.id] });
  assert.equal(menuTotal(doc), beans.price);
  assert.ok(menuPlainText(doc).includes(grinding.description));
  for (const shop of shops.filter(s => s.category === 'delicatessen' && s.era === 'america-1920s')) {
    const salad = items(shop).find(i => i.name === 'ポテトサラダ 小箱')!;
    assert.match(salad.description, /正味四オンス.*113g/);
    assert.ok(menuPlainText(toMenuDocument(shop, { itemIds: [salad.id] })).includes(salad.description));
  }
});

void test('大盛りの完成した料理は主食になり、増量料金は追加として区別する', () => {
  const shop = shops.find(s => s.id === 'student-cafeteria-1')!;
  const meal = items(shop).find(i => i.name === '大盛りチキンカツ丼')!;
  assert.equal(meal.kind, 'food'); assert.equal(meal.recommendationGroup, 'main');
  assert.equal(kindOf(shop, 0, meal), 'food');
  assert.equal(kindOf(shop, 0, { ...meal, name: 'カツ丼 大盛り' }), 'food');
  for (const name of ['ご飯大盛り', '麺大盛', 'ライス大盛り', '大盛り料金']) {
    assert.equal(kindOf(shop, 0, { ...meal, name }), 'addon');
  }
  assert.ok(recommendItems([meal]).some(i => i.id === meal.id));
  assert.equal(menuTotal(toMenuDocument(shop, { itemIds: [meal.id] })), 620);
});

void test('おかずのみ・白ご飯・増量の条件が出力され、追加料金はおすすめから除かれる', () => {
  for (const id of ['bento-1', 'bento-2', 'bento-3']) {
    const shop = shops.find(s => s.id === id)!;
    const only = items(shop).find(i => i.name.includes('おかずのみ'))!;
    const rice = items(shop).find(i => i.name === '白ご飯 単品')!;
    const large = items(shop).find(i => i.name === 'ご飯大盛り')!;
    assert.match(only.description, /ご飯.*含まない/);
    assert.match(rice.description, /炊飯後200g/);
    assert.match(large.description, /100g.*追加料金/);
    assert.equal(large.kind, 'addon');
    assert.ok(!recommendItems([only, rice, large]).some(i => i.id === large.id));
    const doc = toMenuDocument(shop, { itemIds: [only.id, rice.id] });
    assert.equal(menuTotal(doc), only.price + rice.price);
    assert.ok(menuPlainText(doc).includes(only.description));
    assert.ok(menuPlainText(doc).includes(shop.priceNote!));
  }
  const sideDishShop = shops.find(s => s.id === 'teishoku-2')!;
  assert.match(sideDishShop.scene!.service, /小鉢を二つ選ぶ/);
  assert.match(sideDishShop.priceNote!, /選べる小鉢二品も定食に含みます/);
  const morningShop = shops.find(s => s.id === 'teishoku-3')!;
  assert.match(morningShop.openingHours, /6:30/);
  assert.match(items(morningShop).find(i => i.name === '焼きほっけと納豆の朝定食')!.description, /6:30から10:00/);
});

void test('商品名の完全一致を各店の先頭に表示し、珈琲の表記にかかわらず同じ品を検索できる', () => {
  const summaries: ShopSummary[] = JSON.parse(readFileSync('src/data/generated-index.json', 'utf8')).shops;
  for (const shop of summaries) {
    const original = shops.find(s => s.id === shop.id)!;
    assert.deepEqual(shop.menuIndex, items(original));
    for (const item of shop.menuIndex) {
      const filters = { ...defaultFilters, era: shop.era, query: item.name };
      assert.ok(matchesFilters(shop, filters), item.id);
      assert.equal(matchingItems(shop, item.name)[0]?.id, item.id);
      if (/珈琲|コーヒー/.test(item.name)) {
        for (const word of ['珈琲', 'コーヒー', 'こーひー']) {
          assert.ok(matchingItems(shop, word).some(i => i.id === item.id), item.id);
        }
      }
    }
  }
  const diner = summaries.find(s => s.id === 'diner-america-1920s-1')!;
  for (const query of ['珈', '珈琲', 'コーヒー']) {
    const filter = { ...defaultFilters, era: diner.era, query };
    assert.ok(!matchesFilters(diner, { ...filter, maxItemPrice: '4' }));
    assert.ok(matchesFilters(diner, { ...filter, maxItemPrice: '5' }));
  }
});

void test('追加の具を予算検索とおすすめから外し、料理と同時に選べば会計に含める', () => {
  const summaries: ShopSummary[] = JSON.parse(readFileSync('src/data/generated-index.json','utf8')).shops;
  for (const shop of shops.filter(s => ['curry', 'udon'].includes(s.category))) {
    const base = items(shop).find(i => i.recommendationGroup === 'main')!;
    const summary = summaries.find(s => s.id === shop.id)!;
    for (const name of shop.category === 'udon' ? ['温泉卵'] : ['チーズ', 'ゆで卵']) {
      const extra = items(shop).find(i => i.name === name)!;
      assert.equal(extra.kind, 'addon');
      assert.equal(kindOf(shop, shop.menuSections.findIndex(t => t.items.includes(extra)), extra), 'addon');
      assert.deepEqual(recommendItems([extra, base]), [base]);
      assert.ok(!matchingItems(summary, name, String(extra.price)).some(i => i.id === extra.id));
      const doc = toMenuDocument(shop, { itemIds: [base.id, extra.id] });
      assert.equal(menuTotal(doc), base.price + extra.price);
      assert.ok(menuPlainText(doc).includes(extra.description));
    }
  }
  for (const shop of shops) for (const item of items(shop)) {
    if (['エスプレッソ', 'アールグレイ'].includes(item.name)) assert.equal(item.kind, 'drink');
    if (shop.category === 'student-cafeteria' && ['かけうどん', '醤油ラーメン'].includes(item.name)) assert.equal(item.recommendationGroup, 'main');
  }
});

void test('カラオケの各時間帯とネットカフェの延長料金を確認し、パックと延長分を合計できる', () => {
  const shop = structuredClone(shops.find(s => s.id === 'karaoke-3')!);
  const fee = (name: string) => items(shop).find(i => i.kind === 'fee' && i.name === name)!;
  const daytime = fee('平日昼 三十分');
  assert.ok(fee('平日午後 三時間パック').price <= daytime.price * 6);
  assert.ok(fee('全日朝練 一時間パック').price <= daytime.price * 2);
  const night = fee('日曜夜 二時間パック'), extension = fee('週末夜 三十分');
  assert.equal(menuTotal(toMenuDocument(shop, { itemIds: [night.id, extension.id] })), 1760);
  const net = structuredClone(shops.find(s => s.id === 'net-cafe-2')!);
  const rate = items(net).find(i => i.name === '延長十分')!;
  assert.equal(rate.price, 110);
  assert.deepEqual(recommendItems([night, extension, rate]), []);
  assert.deepEqual(auditCatalog(shops).candidates.filter(c => ['missing-room-rate','missing-extension'].includes(c.code)), []);
  extension.kind = 'goods';
  rate.kind = 'goods';
  const codes = auditCatalog([shop, net]).candidates.map(c => c.code);
  assert.ok(codes.includes('missing-room-rate') && codes.includes('missing-extension'));
});

void test('朝の営業、飲料の分類、説明だけにある小袋の分量も再点検できる', () => {
  const early = structuredClone(shops.find(s => s.id === 'udon-showa-3')!);
  assert.match(early.openingHours, /^5:00/);
  const cafe = structuredClone(shops.find(s => s.id === 'cafe-1')!);
  const cinema = structuredClone(shops.find(s => s.id === 'cinema-america-1920s-2')!);
  const mint = items(cinema).find(i => i.name === 'ペパーミント飴')!;
  assert.match(mint.description, /二オンス.*57g/);
  assert.deepEqual(auditCatalog([early, cafe, cinema]).candidates, []);
  early.openingHours = '10:30〜20:00';
  mint.description = '小袋入りのミント飴。';
  items(cafe).find(i => i.name === 'アールグレイ')!.kind = 'food';
  const review = auditCatalog([early, cafe, cinema]);
  assert.ok(review.errors.some(e => e.code === 'recommendation-group'));
  for (const code of ['morning-hours', 'drink-section', 'unspecified-quantity']) {
    assert.ok(review.candidates.some(c => c.code === code));
  }
});

void test('再照合の台帳は商品ごとに根拠を持ち、価格の変更と分量だけの確認を区別する', () => {
  const review = JSON.parse(readFileSync('docs/reviews/2026-12-26_followup.json', 'utf8'));
  const refs = new Set(review.sources.map((s: { id: string }) => s.id));
  assert.equal(refs.size, review.sources.length);
  const checked = new Map<string, string>();
  const counts = { comparable: 0, reference: 0, portion: 0 };
  for (const entry of review.checks) {
    const shop = shops.find(s => s.id === entry.shopId)!;
    assert.ok(entry.sources.length && entry.sources.every((id: string) => refs.has(id)));
    assert.ok(Object.hasOwn(counts, entry.basis));
    if (entry.basis === 'portion') assert.equal(entry.decision, 'portion-only');
    for (const id of entry.itemIds) {
      assert.ok(items(shop).some(i => i.id === id), id);
      assert.ok(!checked.has(id), id);
      checked.set(id, entry.decision);
      counts[entry.basis as keyof typeof counts]++;
    }
  }
  assert.deepEqual(counts, review.summary.byBasis);
  assert.equal(checked.size, review.summary.checkedItems);
  assert.equal(review.changes.length, review.summary.editedItems);
  const changed = new Set<string>();
  for (const change of review.changes) {
    assert.ok(checked.has(change.itemId));
    if (change.before.price !== change.after.price) changed.add(change.itemId);
  }
  assert.equal(changed.size, review.summary.priceChanges);
  for (const [id, decision] of checked) assert.equal(changed.has(id), decision === 'price-changed', id);
});

void test('店別の税込価格、定食の増量と英米の分量をメニュー出力と合計に反映する', () => {
  function selected(id: string, names: string[], total: number) {
    const s = shops.find(shop => shop.id === id)!;
    const itemIds = names.map(name => items(s).find(i => i.name === name)!.id);
    const doc = toMenuDocument(s, { itemIds });
    assert.equal(menuTotal(doc), total, id);
    return menuPlainText(doc);
  }
  selected('supermarket-1', ['家計用ブレンド米 5kg', '牛乳 1L'], 2738);
  selected('supermarket-2', ['少量の豚挽肉 100g'], 158);
  selected('convenience-store-1', ['鮭おにぎり', 'ツナマヨおにぎり'], 326);
  assert.match(selected('convenience-store-3', ['鮭おにぎり', 'ツナマヨおにぎり'], 356), /一個あたり約100g/);
  assert.match(selected('student-cafeteria-3', ['唐揚げ定食'], 520), /四個.*ご飯200g/);
  assert.match(selected('teishoku-showa-2', ['豚の生姜焼き定食', 'ご飯大盛り'], 170), /250gから350g.*100g/);
  assert.match(selected('ramen-heisei-1', ['焼餃子 五個', '瓶ビール'], 900), /500ml/);
  selected('stationery-victorian-2', ['封蝋 一本', '封筒 十二枚'], 5);
  assert.match(selected('confectionery-victorian-3', ['生姜ビスケット'], 2), /四枚/);
  const lunch = selected('delicatessen-america-1920s-1', ['ローストビーフサンド', '瓶ソーダ水'], 35);
  assert.match(lunch, /二オンス（約57g）/);
  assert.match(lunch, /6\.5米液量オンス（約192ml）/);
});

void test('昭和の定食は普通盛りと増量の記載が一致し、少なめ・小鉢・お粥の条件も保つ', () => {
  for (const number of [1, 2, 3]) {
    const s = shops.find(shop => shop.id === `teishoku-showa-${number}`)!;
    const meal = items(s).find(i => i.name === '煮込みハンバーグ定食')!;
    const extra = items(s).find(i => i.name === 'ご飯大盛り')!;
    assert.match(s.priceNote!, /普通盛り250g、大盛り350g.*20円/);
    if (number === 1) {
      assert.match(s.priceNote!, /少なめは180g/);
      assert.match(items(s).find(i => i.name === '梅粥と卵焼きの小さな膳')!.description, /追加のご飯と汁は別/);
    }
    if (number === 2) assert.match(s.priceNote!, /選べる小鉢二品.*三品目からは単品料金/);
    assert.equal(extra.kind, 'addon');
    const doc = toMenuDocument(s, { itemIds: [meal.id, extra.id] });
    assert.equal(menuTotal(doc), meal.price + 20);
    assert.match(menuPlainText(doc), /250gから350g.*100g/);
  }
  assert.match(shops.find(s => s.id === 'teishoku-1')!.priceNote!, /180g/);
});

void test('映画館の板チョコは一枚の価格で合計し、昭和のパンは具を含む重さで出力する', () => {
  for (const number of [1, 2, 3]) {
    const cinema = shops.find(s => s.id === `cinema-america-1920s-${number}`)!;
    const bar = items(cinema).find(i => i.name === '板チョコレート')!;
    const mint = items(cinema).find(i => i.name === 'ペパーミント飴')!;
    assert.equal(bar.price, 5);
    const snacks = toMenuDocument(cinema, { itemIds: [bar.id, mint.id] });
    assert.equal(menuTotal(snacks), 10);
    assert.match(menuPlainText(snacks), /一オンス（約28g）/);
    const bakery = shops.find(s => s.id === `bakery-showa-${number}`)!;
    const itemIds = ['あんぱん', 'ジャムパン', 'カレーパン'].map(name => items(bakery).find(i => i.name === name)!.id);
    const bread = toMenuDocument(bakery, { itemIds });
    assert.equal(menuTotal(bread), 50);
    for (const weight of ['約90g', '約80g', '約95g']) assert.ok(menuPlainText(bread).includes(weight));
  }
});

void test('映画館の入場券とオイルは商品予算・おすすめから外し、選択した分だけ会計に加える', () => {
  const summaries: ShopSummary[] = JSON.parse(readFileSync('src/data/generated-index.json', 'utf8')).shops;
  for (const shop of shops.filter(s => s.category === 'cinema')) {
    const summary = summaries.find(s => s.id === shop.id)!;
    const modern = shop.era === 'modern';
    const charges = items(shop).filter(i => i.kind === (modern ? 'addon' : 'fee'));
    const prices = modern ? [50] : shop.id.endsWith('-3') ? [40, 10, 50, 15] : [20, 35, 10];
    assert.deepEqual(charges.map(i => i.price), prices);
    assert.deepEqual(recommendItems(charges), []);
    for (const charge of charges) {
      const section = shop.menuSections.findIndex(t => t.items.includes(charge));
      assert.equal(kindOf(shop, section, charge), charge.kind);
      assert.equal(matchingItems(summary, charge.name)[0]?.id, charge.id);
      assert.ok(!matchingItems(summary, charge.name, '100').some(i => i.id === charge.id));
    }
    const snack = items(shop).find(i => i.name === (modern ? 'ハーフポップコーン L' : '板チョコレート'))!;
    const doc = toMenuDocument(shop, { itemIds: [charges[0].id, snack.id] });
    if (modern) {
      assert.equal(menuTotal(doc), shop.id === 'cinema-2' ? 770 : 700);
      assert.match(menuPlainText(doc), /10ml/);
      const pair = items(shop).find(i => i.name === 'ペアセット');
      if (pair) {
        assert.match(pair.description, /ハーフポップコーンL.*Mサイズ二杯/);
        assert.equal(menuTotal(toMenuDocument(shop, { itemIds: [pair.id] })), 1280);
      }
    } else {
      assert.equal(menuTotal(doc), prices[0] + 5);
      assert.match(menuPlainText(doc), /\$0\.05/);
      assert.match(menuPlainText(doc), /窓口で一人一枚/);
      assert.equal(items(shop).find(i => i.name === '上映プログラム')!.kind, 'goods');
    }
  }
});

void test('米国デリの重量と容量、昭和の麺の調理段階と大盛りの料金を区別する', () => {
  for (const [shopId, name, price, quantity] of [
    ['delicatessen-america-1920s-1', 'ローストビーフ 一ポンド', 55, /約454g/],
    ['delicatessen-america-1920s-2', 'クラブサラダ 一パイント', 25, /米液量パイント.*約473ml/],
    ['delicatessen-america-1920s-3', 'ローストポーク 一ポンド', 65, /約454g/],
    ['soba-showa-1', 'もりそば', 70, /ゆで上がりで約250g/],
    ['udon-showa-2', 'きつねうどん', 90, /ゆで上がりで約270g/],
    ['chinese-showa-3', 'タンメン', 150, /ゆでる前で約150g/],
  ] as const) {
    const shop = shops.find(s => s.id === shopId)!;
    const item = items(shop).find(i => i.name === name)!;
    const doc = toMenuDocument(shop, { itemIds: [item.id] });
    assert.match(menuPlainText(doc), quantity);
    assert.equal(menuTotal(doc), price);
  }
  for (const shop of shops.filter(s => s.era === 'showa' && s.category === 'ramen')) {
    const meal = items(shop).find(i => i.name === '醤油ラーメン')!;
    const extra = items(shop).find(i => i.name === '麺大盛り')!;
    assert.match(meal.description, /ゆでる前.*150g/);
    assert.match(extra.description, /75g.*225g/);
    assert.equal(extra.kind, 'addon');
    assert.equal(menuTotal(toMenuDocument(shop, { itemIds: [meal.id, extra.id] })), 110);
  }
});
