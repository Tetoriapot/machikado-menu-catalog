import { useCallback,useEffect,useMemo,useRef,useState,type CSSProperties } from 'react';
import { BookOpen,Search,Shuffle,ArrowUpRight,Bookmark,History,ChevronRight,SlidersHorizontal,X,Check,ArrowLeft,HelpCircle,FolderOpen } from 'lucide-react';
import { SidebarProvider,Sidebar,SidebarHeader,SidebarContent,SidebarFooter,SidebarMenu,SidebarMenuItem,SidebarMenuButton,SidebarTrigger,useSidebar } from '@/components/ui/sidebar';
import { Dialog,DialogContent,DialogTitle,DialogDescription,DialogClose } from '@/components/ui/dialog';
import { Empty,EmptyTitle,EmptyDescription } from '@/components/ui/empty';
import { shops,categories,itemCount,priceLabels,locationLabels,eraLabels,scaleLabels,loadShop } from '../data';
import type { Shop, Era } from '../data/types';
import { defaultFilters,matchesFilters,parseRoute,readIds,remember,sample,type Filters } from '../lib/catalog';
import ShopCard from './ShopCard';
import ShopDetail from './ShopDetail';
import PlayerMenu from './PlayerMenu';
import FilterSelect from './FilterSelect';
import { ShopIcon } from './Icons';
import ThemeToggle from './ThemeToggle';
import { HelpDialog, ChangelogDialog } from './GuideDialogs';
import { Checkbox } from '@/components/ui/checkbox';
import SessionLibraryDialog from './SessionLibraryDialog';
import { emptyLibrary,validateLibrary,mergeBackup,updateEntry,randomPool,type SessionLibrary,type LibraryBackup,type SessionEntry } from '../lib/library';
import { registerCatalogTools } from '../lib/webmcp';

import { eraCurrencies } from '../data/eras';
import { currencyUnit } from '../lib/currency';

const validIds=shops.map(s=>s.id);
const keys={favorites:'machikado.favorites.v1',recent:'machikado.recent.v1'};
type Collection='all'|'favorites'|'recent'|'session';
const collectionNames:Record<Collection,string>={all:'すべての店舗',favorites:'お気に入り',recent:'最近見た店舗',session:'この卓の店舗'};

function CatalogSidebar({era,collection,category,favoriteCount,recentCount,onCollection,onCategory,sessionCount}:{era:string;sessionCount:number;collection:Collection;category:string;favoriteCount:number;recentCount:number;onCollection:(value:Collection)=>void;onCategory:(id:string)=>void}){
 const {setOpenMobile}=useSidebar();
 const eraShops=shops.filter(s=>s.era===era);
 const eraCategories=categories.filter(c=>eraShops.some(s=>s.category===c.id));
 return <Sidebar className="catalog-sidebar"><SidebarHeader><a className="brand" href="#/" onClick={()=>{onCollection('all');setOpenMobile(false);}}><span className="brand-icon"><BookOpen/></span><span>まちかど<br/>メニュー帖<small>FICTIONAL SHOP CATALOG</small></span></a></SidebarHeader><SidebarContent className="catalog-scroll-content" tabIndex={0} role="region" aria-label="店舗カテゴリ一覧"><div className="side-label">ライブラリ</div><SidebarMenu>{(['all','favorites','recent','session'] as const).map(value=>{const Icon=value==='all'?BookOpen:value==='favorites'?Bookmark:value==='session'?FolderOpen:History;return <SidebarMenuItem key={value}><SidebarMenuButton className={`nav-link ${collection===value&&category==='all'?'active':''}`} isActive={collection===value&&category==='all'} onClick={()=>{onCollection(value);setOpenMobile(false);}}><Icon/>{collectionNames[value]}<span>{value==='all'?eraShops.length:value==='favorites'?favoriteCount:value==='recent'?recentCount:sessionCount}</span></SidebarMenuButton></SidebarMenuItem>})}</SidebarMenu><div className="side-label category-label">カテゴリから探す <span>{eraCategories.length}</span></div>{(['飲食店','テイクアウト','小売店','施設・娯楽'] as const).filter(group=>eraCategories.some(c=>c.group===group)).map(group=><details className="category-group" key={group} open={group==='飲食店'||eraCategories.some(c=>c.group===group&&c.id===category)}><summary className="side-group">{group}<ChevronRight size={13}/></summary><SidebarMenu>{eraCategories.filter(c=>c.group===group).map(c=><SidebarMenuItem key={c.id}><SidebarMenuButton className={`nav-link ${category===c.id?'active':''}`} isActive={category===c.id} onClick={()=>{onCategory(c.id);setOpenMobile(false);}}><ShopIcon name={c.icon} size={17}/>{c.label}<span>{eraShops.filter(s=>s.category===c.id).length}</span></SidebarMenuButton></SidebarMenuItem>)}</SidebarMenu></details>)}</SidebarContent><SidebarFooter><p className="side-foot">創作・TRPGのための架空店舗資料集<br/><span>全{categories.length}カテゴリ・{shops.length}店舗</span></p></SidebarFooter></Sidebar>;
}

export default function CatalogApp(){
 const [route,setRoute]=useState(()=>parseRoute(window.location.hash));
 const [filters,setFilters]=useState<Filters>(()=>({...defaultFilters,category:route.kind==='catalog'?route.category:'all'}));
 const [collection,setCollection]=useState<Collection>('all');
 const [favorites,setFavorites]=useState<string[]>(()=>{try{return readIds(localStorage.getItem(keys.favorites),validIds);}catch{return [];}});
 const [recent,setRecent]=useState<string[]>(()=>{try{return readIds(localStorage.getItem(keys.recent),validIds).slice(0,20);}catch{return [];}});
 const [library,setLibrary]=useState<SessionLibrary>(()=>{try{return validateLibrary(JSON.parse(localStorage.getItem('machikado.sessions.v1')??'null'),validIds);}catch{return emptyLibrary();}});
 const [libraryOpen,setLibraryOpen]=useState(false);
 const [draftUsed,setDraftUsed]=useState<string[]>(()=>{try{return readIds(sessionStorage.getItem('machikado.drawn.v1'),validIds);}catch{return [];}});
 const [excludeUsed,setExcludeUsed]=useState(true);
 const activeFolder=library.folders.find(f=>f.id===library.activeId);
 const usedIds=activeFolder?.usedIds??draftUsed;
 const [shop,setShop]=useState<Shop|null>(null);
 const [loadError,setLoadError]=useState('');const [retry,setRetry]=useState(0);
 const [visibleCount,setVisibleCount]=useState(18);
 const [toast,setToast]=useState('');const [copyFallback,setCopyFallback]=useState<{text:string;label:string}|null>(null);
 const [help,setHelp]=useState(false);const [changelogOpen,setChangelogOpen]=useState(false);const [storageWarning,setStorageWarning]=useState(false);
 const searchRef=useRef<HTMLInputElement>(null);const titleRef=useRef<HTMLHeadingElement>(null);const toastTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const returnHash=useRef(route.kind==='catalog'?(window.location.hash||'#/'):'#/');
 const notify=useCallback((message:string)=>{if(toastTimer.current)clearTimeout(toastTimer.current);setToast(message);toastTimer.current=setTimeout(()=>setToast(''),3600);},[]);
 useEffect(()=>()=>{if(toastTimer.current)clearTimeout(toastTimer.current);},[]);
 const persist=useCallback((key:string,ids:string[])=>{try{localStorage.setItem(key,JSON.stringify(ids));}catch{setStorageWarning(true);}},[]);
 useEffect(()=>{const sync=(e:StorageEvent)=>{if(e.key===keys.favorites)setFavorites(readIds(e.newValue,validIds));if(e.key===keys.recent)setRecent(readIds(e.newValue,validIds).slice(0,20));if(e.key==='machikado.sessions.v1'){try{setLibrary(e.newValue?validateLibrary(JSON.parse(e.newValue),validIds):emptyLibrary());}catch{setStorageWarning(true);}}};window.addEventListener('storage',sync);return()=>window.removeEventListener('storage',sync);},[]);
 useEffect(()=>{const change=()=>{const next=parseRoute(window.location.hash);setRoute(next);if(next.kind==='catalog'){setFilters(f=>({...f,category:next.category}));returnHash.current=window.location.hash||'#/';}window.scrollTo({top:0});};window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change);},[]);
 const shopId=route.kind==='shop'?route.id:null;
 const readOnly=route.kind==='shop'&&Boolean(route.readOnly);
 useEffect(()=>{if(!shopId){setShop(null);setLoadError('');return;}const controller=new AbortController();setShop(null);setLoadError('');loadShop(shopId,controller.signal).then(value=>{if(controller.signal.aborted)return;setShop(value);setFilters(f=>f.era===value.era?f:{...f,era:value.era,category:'all',tag:'all',maxItemPrice:''});if(!readOnly)setRecent(ids=>{const next=remember(ids,value.id);persist(keys.recent,next);return next;});}).catch((e:unknown)=>{if(!controller.signal.aborted)setLoadError(e instanceof Error?e.message:'メニューを読み込めませんでした。');});return()=>controller.abort();},[shopId,retry,persist,readOnly]);
 useEffect(()=>{document.title=shop?`${shop.name}｜まちかどメニュー帖`:'まちかどメニュー帖｜架空店舗メニューカタログ';},[shop]);
 useEffect(()=>{setVisibleCount(18);},[filters,collection]);
 useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==='/'&&route.kind==='catalog'&&!(e.target instanceof HTMLInputElement)&&!(e.target instanceof HTMLTextAreaElement)){e.preventDefault();searchRef.current?.focus();}};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);},[route.kind]);
 const toggleFavorite=useCallback((id:string)=>{setFavorites(ids=>{const exists=ids.includes(id);const next=exists?ids.filter(x=>x!==id):[id,...ids];persist(keys.favorites,next);return next;});},[persist]);
 const copy=useCallback(async(text:string,label:string)=>{try{await navigator.clipboard.writeText(text);notify(`${label}をコピーしました`);}catch{setCopyFallback({text,label});}},[notify]);
 const saveLibrary=(next:SessionLibrary)=>{setLibrary(next);try{localStorage.setItem('machikado.sessions.v1',JSON.stringify(next));}catch{setStorageWarning(true);}};
 const backup:LibraryBackup={format:'machikado-session-library',version:1,library,favorites,recent};
 const importBackup=(incoming:LibraryBackup)=>{const merged=mergeBackup(backup,incoming,()=>crypto.randomUUID());saveLibrary(merged.library);setFavorites(merged.favorites);persist(keys.favorites,merged.favorites);setRecent(merged.recent);persist(keys.recent,merged.recent);notify('保存内容を追加しました');};
 const createFolder=(name:string)=>{if(library.folders.length>=100)throw new Error('セッションは100件までです。');const id=crypto.randomUUID();saveLibrary({...library,activeId:id,folders:[...library.folders,{id,name,entries:[],usedIds:[]}]});notify('セッションを作成しました');};
 const saveEntry=(entry:SessionEntry)=>{if(!activeFolder)return;saveLibrary(updateEntry(library,activeFolder.id,entry));notify('この卓の店舗設定を保存しました');};
 const setUsedIds=(ids:string[])=>{if(activeFolder)saveLibrary({...library,folders:library.folders.map(f=>f.id===activeFolder.id?{...f,usedIds:ids}:f)});else{setDraftUsed(ids);try{sessionStorage.setItem('machikado.drawn.v1',JSON.stringify(ids));}catch{setStorageWarning(true);}}};
 const markUsed=(id:string)=>{setUsedIds([...new Set([...usedIds,id])]);};
 const goList=useCallback(()=>{window.location.hash=returnHash.current;},[]);
 const setFilter=useCallback((key:keyof Filters,value:string)=>setFilters(f=>({...f,[key]:value})),[]);
 const chooseCollection=(value:Collection)=>{if(value==='session'&&!activeFolder)setLibraryOpen(true);setCollection(value);setFilters(f=>({...defaultFilters,era:f.era}));window.location.hash='#/';};
 const chooseCategory=(id:string)=>{setCollection('all');setFilter('category',id);window.location.hash=`#/categories/${id}`;};
 const reset=()=>{setFilters({...defaultFilters});window.location.hash='#/';};
 const results=useMemo(()=>{
  const base=(collection==='recent'?recent:collection==='session'?(activeFolder?.entries.map(e=>e.shopId)??[]):null)?.map(id=>shops.find(s=>s.id===id)!).filter(Boolean)??shops;
  return base.filter(s=>(collection!=='favorites'||favorites.includes(s.id))&&matchesFilters(s,filters,`${locationLabels[s.locationType]} ${priceLabels[s.priceLevel]} ${eraLabels[s.era]} ${scaleLabels[s.scale]} ${activeFolder?.entries.find(e=>e.shopId===s.id)?.alias??''}`));
 },[filters,collection,favorites,recent,activeFolder]);
 const randomShop=(currentId?:string)=>{const selected=sample(randomPool(results,usedIds,excludeUsed,currentId),1)[0];if(selected){markUsed(selected.id);window.location.hash=`#/shop/${selected.id}`;}else notify('候補を使い切りました。使用済みの除外を外すか、条件を変更してください。');};
 const selectCategory=categories.find(c=>c.id===filters.category);
 const eraShops=useMemo(()=>shops.filter(s=>s.era===filters.era),[filters.era]);
 const allTags=useMemo(()=>Object.fromEntries([...new Set(eraShops.flatMap(s=>s.tags))].sort().map(t=>[t,t])),[eraShops]);
 const budgetCurrency=eraCurrencies[filters.era as Era]??'JPY';
 const chooseEra=(era:string)=>{setFilters(f=>({...f,era,category:'all',tag:'all',maxItemPrice:''}));window.location.hash='#/';};
 const activeFilterCount=Object.entries(filters).filter(([key,value])=>value!==defaultFilters[key as keyof Filters]).length;
 useEffect(()=>registerCatalogTools({onSearch:input=>{setCollection('all');setFilters({...defaultFilters,...input});window.location.hash=input.category&&input.category!=='all'?`#/categories/${input.category}`:'#/';},onOpen:id=>{window.location.hash=`#/shop/${id}`;}}),[]);
 const activeEntry=activeFolder?.entries.find(e=>e.shopId===shopId);
 const namedShop=shop?{...shop,name:activeEntry?.alias||shop.name}:null;
 const missing=route.kind==='missing'||(route.kind==='catalog'&&route.category!=='all'&&!categories.some(c=>c.id===route.category));
 const closePL=useCallback(()=>{if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});window.location.hash=shopId?`#/shop/${shopId}`:'#/';},[shopId]);
 const feedback=<>{toast&&<div className="toast" role="status"><Check size={17}/>{toast}<button aria-label="通知を閉じる" onClick={()=>setToast('')}><X size={14}/></button></div>}<Dialog open={Boolean(copyFallback)} onOpenChange={open=>{if(!open)setCopyFallback(null);}}><DialogContent className="copy-dialog" showCloseButton={false}><DialogTitle>{copyFallback?.label}をコピー</DialogTitle><DialogDescription>ブラウザで自動コピーが許可されていません。以下のテキストを選択してコピーしてください。</DialogDescription><textarea aria-label="コピーするテキスト" readOnly value={copyFallback?.text??''} onFocus={e=>e.currentTarget.select()}/><DialogClose className="button">閉じる</DialogClose></DialogContent></Dialog></>;
 if(route.kind==='shop'&&route.readOnly&&!shop)return <main className="loading-state" role="status"><BookOpen/><p>{loadError||'メニューを開いています…'}</p>{loadError&&<button className="button" onClick={()=>setRetry(n=>n+1)}>再試行</button>}</main>;
 if(route.kind==='shop'&&route.pl&&shop)return <><PlayerMenu readOnly={route.readOnly} shop={route.readOnly?shop:namedShop!} onClose={closePL} onCopy={copy} onNotify={notify}/>{feedback}</>;
 return <SidebarProvider style={{'--sidebar-width':'244px'} as CSSProperties}><a href="#main-content" className="skip-link" onClick={e=>{e.preventDefault();document.getElementById('main-content')?.focus();}}>本文へ移動</a><CatalogSidebar era={filters.era} sessionCount={eraShops.filter(s=>activeFolder?.entries.some(e=>e.shopId===s.id)).length} collection={collection} category={filters.category} favoriteCount={eraShops.filter(s=>favorites.includes(s.id)).length} recentCount={eraShops.filter(s=>recent.includes(s.id)).length} onCollection={chooseCollection} onCategory={chooseCategory}/><div className="workspace"><header className="topbar"><div className="breadcrumb"><SidebarTrigger className="mobile-toggle" aria-label="カテゴリを開く"/><button onClick={()=>chooseCollection('all')}>店舗カタログ</button><ChevronRight size={14}/><strong>{shop?.name??selectCategory?.label??collectionNames[collection]}</strong></div>
   <div className="topbar-actions">
     <button className="text-button session-manage" onClick={()=>setLibraryOpen(true)} title={activeFolder?.name??'セッション管理'}>
       <FolderOpen size={16}/><span>{activeFolder?.name??'セッション管理'}</span>
     </button>
     <ThemeToggle/>
     <button type="button" className="guide-button" aria-haspopup="dialog" onClick={()=>setHelp(true)} title="Help・使い方">
       <HelpCircle size={16}/>Help
     </button>
     <button type="button" className="guide-button" aria-haspopup="dialog" onClick={()=>setChangelogOpen(true)}>
       <History size={16}/>更新履歴
     </button>
   </div>
 </header><main className="main-content" id="main-content" tabIndex={-1}>{storageWarning&&<div className="storage-warning" role="status">保存領域が利用できません。お気に入り・履歴・セッションの変更は、この画面を開いている間だけ保持されます。必要な内容は保存ファイルへ書き出してください。<button className="icon-button" aria-label="閉じる" onClick={()=>setStorageWarning(false)}><X size={16}/></button></div>}
 {missing?<Empty className="empty-state"><Search/><EmptyTitle>ページが見つかりません</EmptyTitle><EmptyDescription>URLをご確認いただくか、店舗一覧からお探しください。</EmptyDescription><button className="button primary" onClick={()=>chooseCollection('all')}>店舗一覧へ</button></Empty>:route.kind==='shop'?(loadError?<Empty className="empty-state"><EmptyTitle>{loadError}</EmptyTitle><button className="button" onClick={()=>setRetry(n=>n+1)}>再試行</button><button className="text-button" onClick={goList}><ArrowLeft size={16}/>店舗一覧に戻る</button></Empty>:shop?<ShopDetail key={shop.id} shop={namedShop!} originalName={shop.name} folder={activeFolder} onManage={()=>setLibraryOpen(true)} onSaveEntry={saveEntry} onUsed={()=>markUsed(shop.id)} onRandom={()=>randomShop(shop.id)} focusedItem={route.item} onNotify={notify} saved={favorites.includes(shop.id)} onSave={()=>toggleFavorite(shop.id)} onBack={goList} onCopy={copy}/>:<div className="loading-state" role="status"><BookOpen size={28}/><p>メニューを開いています…</p></div>):<>
 <div className="page-heading"><div><p className="eyebrow">SHOP CATALOG</p><h1 ref={titleRef}>{collection==='all'?'架空店舗のメニュー':collection==='session'?(activeFolder?.name??collectionNames.session):collectionNames[collection]}</h1><p>{collection==='all'?'時代を選び、店名や商品名で検索できます。':collection==='favorites'?'このブラウザでお気に入りに登録した店舗です。':collection==='session'?'このセッションに保存した店舗を表示します。':'このブラウザで開いた店舗を新しい順に最大20件表示します。'}</p></div><button className="button primary" onClick={()=>randomShop()} disabled={!randomPool(results,usedIds,excludeUsed).length}><Shuffle size={17}/>適当な店を出す<ArrowUpRight size={16}/></button></div>
 <section className="search-area" aria-label="店舗検索"><div className="search-input"><Search size={21}/><input ref={searchRef} aria-label="店舗やメニューを検索" value={filters.query} onChange={e=>setFilter('query',e.target.value)} placeholder="店名・商品名・キーワード"/>{filters.query?<button className="icon-button" aria-label="検索語を消す" onClick={()=>setFilter('query','')}><X size={17}/></button>:<kbd>/</kbd>}</div><div className="suggestions"><span>たとえば</span>{['プリン','コーヒー','唐揚げ','昭和レトロ'].map(q=><button key={q} onClick={()=>setFilter('query',q)}>{q}</button>)}</div></section>
 <div className="filters-row"><span><SlidersHorizontal size={16}/>絞り込み</span><FilterSelect label="時代" includeAll={false} value={filters.era} options={eraLabels} onChange={chooseEra}/><FilterSelect label="価格帯" value={filters.price} options={priceLabels} onChange={v=>setFilter('price',v)}/><FilterSelect label="立地" value={filters.location} options={locationLabels} onChange={v=>setFilter('location',v)}/><FilterSelect label="規模" value={filters.scale} options={scaleLabels} onChange={v=>setFilter('scale',v)}/><FilterSelect label="雰囲気" value={filters.tag} options={allTags} onChange={v=>setFilter('tag',v)}/><label className="budget-input">商品予算<input type="number" inputMode="numeric" min="0" step={budgetCurrency==='JPY'?50:1} aria-label={`商品価格の上限（${currencyUnit(budgetCurrency)}）`} placeholder="上限なし" value={filters.maxItemPrice} onChange={e=>setFilter('maxItemPrice',e.target.value)}/><span>{currencyUnit(budgetCurrency)}以下</span></label>{activeFilterCount>0&&<button className="text-button reset-filters" onClick={reset}><X size={13}/>解除</button>}</div>
 <div className="session-random-options"><label><Checkbox checked={excludeUsed} onCheckedChange={v=>setExcludeUsed(Boolean(v))}/>この卓で出した店舗を除外</label><span>{usedIds.length}店舗を使用済み</span>{usedIds.length>0&&<button className="text-button" onClick={()=>setUsedIds([])}>使用済みをリセット</button>}</div><div className="results-heading"><h2>{selectCategory?.label??collectionNames[collection]}<span aria-live="polite">{results.length}<small>店舗</small></span></h2><span>{eraLabels[filters.era as Era]} · {new Set(eraShops.map(s=>s.category)).size}カテゴリ ／ {eraShops.reduce((n,s)=>n+s.itemCount,0).toLocaleString()}品</span></div>
 {results.length?<><div className="shop-grid">{results.slice(0,visibleCount).map((s,index)=><ShopCard key={s.id} shop={s} displayName={activeFolder?.entries.find(e=>e.shopId===s.id)?.alias} index={index} query={filters.query} maxItemPrice={filters.maxItemPrice} saved={favorites.includes(s.id)} onSave={()=>toggleFavorite(s.id)}/>)}</div>{results.length>visibleCount&&<div className="load-more"><button className="button" onClick={()=>setVisibleCount(n=>n+18)}>さらに18店舗を見る <span>（残り{results.length-visibleCount}店舗）</span></button></div>}</>:<Empty className="empty-state"><Search size={30}/><EmptyTitle>{collection==='session'&&!activeFolder?.entries.length?'この卓にはまだ店舗がありません':collection==='favorites'&&!favorites.length?'お気に入りに登録した店舗はありません':collection==='recent'&&!recent.length?'まだ開いた店舗がありません':'条件に合う店舗が見つかりませんでした'}</EmptyTitle><EmptyDescription>{collection==='session'&&!activeFolder?.entries.length?(activeFolder?'店舗詳細の「店舗設定」を開き、「この卓に追加」を押してください。':'「セッション管理」で卓を作成してから、店舗を追加してください。'):collection==='favorites'&&!favorites.length?'店舗カードのしおりマークを押して保存できます。':'キーワードを短くするか、時代や絞り込み条件を変更してお探しください。'}</EmptyDescription><button className="button" onClick={()=>{if(collection!=='all')chooseCollection('all');else reset();}}>すべての店舗を見る</button></Empty>}
 </>}
 <footer className="page-footer"><BookOpen size={18}/><p>店舗名・商品・価格は創作用の架空設定です。</p><span>まちかどメニュー帖</span></footer></main></div>{feedback}<SessionLibraryDialog open={libraryOpen} onOpenChange={setLibraryOpen} library={library} backup={backup} onCreate={createFolder} onSelect={id=>{saveLibrary({...library,activeId:id});if(route.kind!=='shop')chooseCollection('session');}} onImport={importBackup} onRename={(id,name)=>saveLibrary({...library,folders:library.folders.map(f=>f.id===id?{...f,name}:f)})}/><HelpDialog open={help} onOpenChange={setHelp}/><ChangelogDialog open={changelogOpen} onOpenChange={setChangelogOpen}/></SidebarProvider>;
}
