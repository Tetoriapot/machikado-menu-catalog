// December review: validate the complete catalog before writing category files.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { auditCatalog } from '../audit-catalog.ts';

const date='2026-12-01', ledgerPath='docs/reviews/'+date+'.json';
assert.ok(!fs.existsSync(ledgerPath),'Review already applied; preserve its ledger.');
const baselineCommit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const docs=fs.readdirSync('src/data/shops').filter(f=>f.endsWith('.json')).sort((a,b)=>a<b?-1:a>b?1:0).map(file=>({file,data:JSON.parse(fs.readFileSync('src/data/shops/'+file,'utf8'))}));
const shops=docs.flatMap(d=>d.data.shops), original=structuredClone(shops);
const items=s=>s.menuSections.flatMap(x=>x.items);
const hash=ids=>createHash('sha256').update([...ids].sort((a,b)=>a<b?-1:a>b?1:0).join('\n')).digest('hex');
const reasons=new Map(), additions=[], checks=[];
const shop=id=>{const s=shops.find(s=>s.id===id);assert.ok(s,id);return s;};
const find=(s,name)=>{const i=items(s).find(i=>i.name===name);assert.ok(i,s.id+'/'+name);return i;};
function edit(s,name,patch,reason,sources=[],basis='quantity-clarification'){
 const i=find(s,name); Object.assign(i,patch);reasons.set(i.id,{reason,sources,basis});
}
function note(s,value,reason){s.priceNote=value;reasons.set(s.id,{reason,sources:[],basis:'editorial-setting'});}
function add(id,section,name,price,kind,description,reason,sources){
 const s=shop(id);assert.ok(!items(s).some(i=>i.name===name));
 const item={id:id+'-review-20261201-1',name,price,kind,description,recommendationGroup:kind==='goods'?'goods':'side'};
 s.menuSections[section].items.push(item);
 additions.push({shopId:id,sectionId:s.menuSections[section].id,item,reason,sources,basis:'reference-based-estimate'});
}
const maff=['maff-meat-eggs-20261109'], bentoSource=['hottomotto-chiba-20261201'];
for(const id of ['supermarket-1','supermarket-3'])edit(shop(id),'卵 十個',{price:298},
 '11月9〜11日の通常卵10個の税込全国平均311円を参考に、安価な架空店として298円へ見直す。従来の258円を誤記とは断定しない。10月平均312円からの値上がりを理由にした変更ではない。',maff,'reference-based-estimate');
for(const [id,name,description] of [
 ['supermarket-1','豚こま肉 200g','複数の部位を含む豚の薄切り肉。加熱調理前の正味200g入り一パック。'],
 ['supermarket-1','鶏もも肉 600g','家族の夕食向けの大きめパック。加熱調理前の正味600g入り。産地は入荷ごとの表示で確認する。'],
 ['supermarket-2','少量の豚挽肉 100g','一人分に使いやすい豚挽肉。加熱調理前の正味100g入り一パック。'],
 ['supermarket-3','豚こま肉 少量百五十グラム','複数の部位を含む豚の薄切り肉。加熱調理前の正味150g入り一パック。'],
]) {
 const s=shop(id);edit(s,name,{description},'重量が生肉の正味量であることを明記。豚こま・挽肉はロース統計と部位が一致せず、既存の鶏ももも産地が固定されていないため価格は維持。',maff);
 checks.push({shopId:id,itemIds:[find(s,name).id],decision:'price-retained-not-directly-comparable',sources:maff,reason:'全国平均の豚ロース292円・鶏もも156円/100gは主に国産品。部位・産地が一致しない既存商品を同じ価格に揃えない。'});
}
for(const s of shops.filter(s=>s.era==='modern'&&s.category==='bento')){
 edit(s,'唐揚げ弁当',{description:'醤油味の唐揚げ四個と白ご飯200g、付け合わせを詰めた弁当一個。ご飯は炊飯後の重さ。'},'弁当一個の内容を定義。四個入りは既存設定、ご飯200gは架空店の仕様。公式店の分量を再現したものではない。');
 edit(s,'ご飯大盛り',{description:'弁当一個のご飯を炊飯後100g増やす追加料金。通常200gから300gになる。おかずは増えない。'},'増量だけの料金を、弁当一食やご飯単品と区別。既存80〜90円は維持する。');
 edit(s,'白ご飯 単品',{description:'炊飯後200gの白ご飯を容器一個に詰める単品。おかずは含まない。'},'単品一個の分量と別売条件を定義。');
 note(s,'税込・容器代込み。弁当は一個の価格で、ご飯は炊飯後200gを含みます。別の量を記した品は説明を優先します。大盛り・ご飯変更は弁当への追加料金です。「おかずのみ」にはご飯が付かず、ご飯単品は別料金です。','弁当・単品・増量の会計条件を明記。');
 const compared=items(s).filter(i=>['のり弁当','唐揚げ弁当','生姜焼き弁当','ご飯大盛り'].includes(i.name));
 checks.push({shopId:s.id,itemIds:compared.map(i=>i.id),decision:'price-retained',sources:bentoSource,reason:'千葉県の公式メニューはのり480円、唐揚げ四個640円、生姜焼き700円、大盛り60円。架空店の分量・店格が同一ではなく、既存の弁当450〜720円と増量80〜90円を維持。公式店のご飯重量は確認していない。'});
}
edit(shop('bento-3'),'しらす青菜ご飯への変更',{description:'白飯を含む弁当一個のご飯を、炊飯後200gのしらすと青菜の混ぜご飯へ替える追加料金。大盛りを併用する場合は増量料金も必要。'},'白飯の変更が対象であることと、大盛りの料金を別に数える条件を明記。');
for(const s of shops.filter(s=>s.era==='modern'&&s.category==='teishoku')){
 note(s,'税込価格。定食は主菜・通常は炊飯後180gのご飯・汁物一杯を含みます。汁物や小鉢の種類は各品の説明を優先します。単品の小鉢・飲料や、記載された追加料金は別です。提供時間を記した品はその時間帯のみ注文できます。','定食に含まれる範囲と時間条件を明記。ご飯180gは架空店の仕様であり、公式チェーンの量・無料おかわり制度は転用しない。');
}
shop('teishoku-2').priceNote+='選べる小鉢二品も定食に含みます。小鉢をさらに追加する場合は単品料金です。';
reasons.get('teishoku-2').reason+=' 既存の接客設定にある選べる小鉢二品を維持し、定食に含むと明記。';
edit(shop('teishoku-1'),'ご飯大盛り',{description:'定食のご飯を炊飯後100g増やし、180gから280gにする追加料金。主菜や汁物は増えない。'},'増量の対象と一回の量を明記。');
edit(shop('teishoku-1'),'食後のコーヒー',{description:'食事を注文した人が追加で頼めるコーヒー一杯150ml。食事代は別。'},'既存の食事注文条件を保ち、分量と別料金を明記。');
edit(shop('teishoku-3'),'焼きほっけと納豆の朝定食',{description:'焼き魚、納豆、ご飯と味噌汁。営業日の6:30から10:00まで提供。'},'店舗の開店時刻と既存の午前10時までという条件を一致させる。');
checks.push({shopId:'teishoku-1',itemIds:[find(shop('teishoku-1'),'豚の生姜焼き定食').id],decision:'price-retained',sources:['yayoiken-ginger-20261201'],reason:'公式のしょうが焼定食890円を比較例として確認。既存850円は維持。主菜の重量やおかわり条件が一致しないため、定食店全体の価格を確認済みとはしない。'});
edit(shop('student-cafeteria-1'),'大盛りチキンカツ丼',{kind:'food',recommendationGroup:'main',description:'鶏カツと炊飯後300gのご飯を盛った丼一杯。620円は大盛り分を含む一食の価格。'},'完成した丼を追加料金に分類していた誤りを修正。大盛りという語だけでaddonにしない。ご飯量は架空店の仕様であり学食の実売価格は未照合。',[],'classification-correction');
add('supermarket-1',0,'国産豚ロース 生姜焼き用200g',598,'goods','国産の豚ロース薄切り。加熱調理前の正味200g入り一パック。味付け前の生肉。',
 '全国平均292円/100gを200gに換算すると584円。包装販売する架空商品として598円を設定。こま肉との部位の違いを選べる品を追加。',maff);
add('supermarket-2',0,'国産鶏もも肉 300g',478,'goods','国産の鶏もも肉。加熱調理前の正味300g入り一パック。少人数の炒め物や煮物用。',
 '主に国産の調査平均156円/100gから300gで468円を参考に478円とした。国産品だけの平均や特定店舗の実売価格ではない。',maff);
add('supermarket-3',0,'卵 六個',188,'goods','サイズ混合の通常飼育卵、六個入り一パック。少量を使う家庭向け。銘柄卵や平飼い卵ではない。',
 '10個平均311円の六個換算186.6円を参考に、架空の少量包装を188円とした。六個パックの直接価格は未確認。',maff);
add('bento-1',1,'唐揚げ四個 おかずのみ',490,'food','唐揚げ弁当と同じ醤油味の唐揚げ四個と付け合わせ。ご飯を含まない一人前の容器。',
 '公式の唐揚げ弁当640円とおかずのみ540円の差100円を参考に、既存弁当590円から100円引いた架空価格。ご飯を自宅で用意する場合の選択肢を追加。',bentoSource);
add('bento-2',1,'生姜焼き おかずのみ',620,'food','生姜焼き弁当と同じ豚肉と玉ねぎの炒め物、付け合わせを一人前。ご飯は含まない。',
 '公式の生姜焼き弁当700円とおかずのみ600円の差100円を参考に、既存弁当720円から100円引いた架空価格。肉の量は公式店と同一とはしない。',bentoSource);
add('bento-3',1,'焼き鮭と煮物 おかずのみ',650,'food','焼き鮭弁当と同じ焼き鮭一切れと小さな煮物を一人前。ご飯は含まない。',
 'ご飯なしの魚のおかずを追加。公式の肉弁当とおかずのみの差100円を参考に、既存の焼き鮭弁当750円から100円引いた創作。鮭の公式価格の直接照合ではない。',bentoSource);

const audit=auditCatalog(shops);assert.deepEqual(audit.errors,[]);
const added=new Set(additions.map(a=>a.item.id));
assert.equal(hash(original.map(s=>s.id)),hash(shops.map(s=>s.id)));
assert.equal(hash(original.flatMap(items).map(i=>i.id)),hash(shops.flatMap(items).filter(i=>!added.has(i.id)).map(i=>i.id)));
const changes=[],shopChanges=[];
for(const s of shops){const before=original.find(o=>o.id===s.id);
 for(const i of items(s).filter(i=>!added.has(i.id))){const old=items(before).find(o=>o.id===i.id);const fields=Object.keys(i).filter(k=>JSON.stringify(i[k])!==JSON.stringify(old[k]));
  if(fields.length)changes.push({shopId:s.id,itemId:i.id,before:Object.fromEntries(fields.map(k=>[k,old[k]??null])),after:Object.fromEntries(fields.map(k=>[k,i[k]])),...reasons.get(i.id)});
 }
 const fields=Object.keys(s).filter(k=>k!=='menuSections'&&JSON.stringify(s[k])!==JSON.stringify(before[k]));
 if(fields.length)shopChanges.push({shopId:s.id,before:Object.fromEntries(fields.map(k=>[k,before[k]??null])),after:Object.fromEntries(fields.map(k=>[k,s[k]])),...reasons.get(s.id)});
}
const counts=list=>({shops:list.length,items:list.flatMap(items).length});
const sources=[
 {id:maff[0],title:'農林水産省 食品価格動向調査（食肉・鶏卵）2026年11月',url:'https://www.maff.go.jp/j/zyukyu/anpo/kouri/k_gyuniku/attach/pdf/index-72.pdf',catalogUrl:'https://www.maff.go.jp/j/zyukyu/anpo/kouri/k_gyuniku/index.html',accessed:date,period:'2026-11-09/2026-11-11',pages:[1,2],sha256:createHash('sha256').update(fs.readFileSync('tmp/pdfs/meat-eggs-202611.pdf')).digest('hex'),type:'official-statistics',observed:'税込・特売を除く全国470店舗の単純平均。混合サイズ鶏卵10個311円、豚ロース292円/100g、鶏もも156円/100g。原表1・2ページを画像で確認。豚・鶏は原則国産で、輸入品のみ扱う店では輸入品も対象。',limits:'12月1日時点の最新公表は11月調査。次回公表予定12月15日。地域別や小包装の実売価格ではない。豚こま・挽肉は比較品目と異なる。'},
 {id:bentoSource[0],title:'ほっともっと 千葉県メニュー',url:'https://www.hottomotto.com/menu_list/index/12',detailUrl:'https://www.hottomotto.com/menu_list/view/12/2662',accessed:date,type:'official-menu',observed:'税込でのり弁当480円、唐揚げ四個弁当640円とおかずのみ540円、生姜焼き弁当700円とおかずのみ600円。のり弁当詳細は大盛り追加60円。',limits:'地域・店舗で取扱いが異なる。改定適用日とご飯の重量は未確認。14〜18時のおかず割引は通常価格に適用していない。唐揚げ詳細ページは取得失敗し一覧で確認。'},
 {id:'yayoiken-ginger-20261201',title:'やよい軒 しょうが焼定食',url:'https://www.yayoiken.com/menu_list/view/8/672',accessed:date,type:'official-menu',observed:'該当地域の税込価格890円。白ご飯のおかわり無料の条件も確認。',limits:'改定適用日と主菜の重量は未確認。架空店へ無料おかわり制度は転用しない。'},
 {id:'lawson100-kanto-future-20261202',title:'ローソンストア100 関東価格案内',url:'https://store100.lawson.co.jp/special/campaign/2026/valueprice/pdf/kanto_2612.pdf',accessed:date,type:'excluded-future-offer',observed:'表紙に2026年12月2日〜2027年1月5日と記載。',limits:'参照日の翌日からの案内のため、12月1日現在の価格根拠から除外。商品価格の原表画像の確認は行っていない。'}
];
const ledger={date,baselineCommit,before:counts(original),after:counts(shops),baselineItemIdsSha256:hash(original.flatMap(items).map(i=>i.id)),baselineShopIdsSha256:hash(original.map(s=>s.id)),summary:{editedItems:changes.length,priceChanges:changes.filter(c=>'price'in c.after).length,addedItems:additions.length,editedShops:new Set([...changes,...shopChanges,...additions].map(c=>c.shopId)).size},byEra:audit.eras,sources,checks,sourceRegister:'docs/catalog-review.md',scope:'全件のID・通貨・分類・設定年・非負整数価格・件数を構造走査。未照合だった現代の卵・肉・昼食を部分照合。スーパー3店、弁当3店、定食3店の数量・条件と、学食1店の完成した丼の分類を修正。各店の全商品価格や学食の実売価格を確認済みとはしない。歴史4時代の価格は再照合していない。',remainingCandidates:audit.candidates,unverified:[{groups:['modern/supermarket'],reason:'豚こま・挽肉、産地未固定の鶏ももと六個卵の直接実売価格は未確認。部位・品質が揃う資料を引き継ぐ。'},{groups:['modern/bento','modern/teishoku','modern/student-cafeteria'],reason:'部分的な比較例のみ。公式店と架空店の主菜重量は一致を確認していない。学食価格は未照合。その他の麺・食堂・飲食カテゴリも未照合が残る。'},{groups:['showa','victorian/confectionery','victorian/stationery','america-1920s/delicatessen','america-1920s/cinema'],reason:'前回までの未確認範囲を継続。数量を定義しただけの商品の史料照合日を更新しない。'}],nextTargets:['昭和の飲食店：1968年のメニュー・広告とビールの一次統計。未照合の店種を優先','1890年の菓子・文具、1926年のデリ・映画館売店の数量付き小売価格','現代の未照合の学食・麺類、肉の部位・産地が一致する資料','部分照合が古い現代の米・牛乳・おにぎりを再確認。卵は12月15日以降の次回統計へ'],changes,shopChanges,additions};
for(const d of docs)if(d.data.shops.some(s=>JSON.stringify(s)!==JSON.stringify(original.find(o=>o.id===s.id))))fs.writeFileSync('src/data/shops/'+d.file,JSON.stringify(d.data,null,2)+'\n');
fs.writeFileSync(ledgerPath,JSON.stringify(ledger,null,2)+'\n');
console.log(JSON.stringify({summary:ledger.summary,after:ledger.after,byEra:ledger.byEra},null,2));
