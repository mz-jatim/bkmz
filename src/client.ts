import type { Agenda, Doa, Majelis, Ndy, PrayerSchedule, Session, SuratDetail, SuratMeta, TafsirItem } from "./api";
export class SdkRequestError extends Error {}
const err=(m:string)=>new SdkRequestError(m);
/* ===== Konfigurasi backend: isi di public/config.js =====
   GAS_URL terisi  -> data di Google Spreadsheet, foto di Google Drive (folder gas/)
   SUPABASE_* terisi -> data di Supabase, foto di Storage (folder supabase/)
   kosong semua    -> data tersimpan di browser ini saja (localStorage) */
type Cfg={GAS_URL?:string;GAS_ADMIN_TOKEN?:string;SUPABASE_URL?:string;SUPABASE_ANON_KEY?:string};
const CFG:Cfg=(window as unknown as {BKMZ_CONFIG?:Cfg}).BKMZ_CONFIG??{};
const GAS=(CFG.GAS_URL??"").trim(), SB=(CFG.SUPABASE_URL??"").replace(/\/$/,""), SBK=(CFG.SUPABASE_ANON_KEY??"").trim();
const load=<T,>(k:string,f:T):T=>{try{const v=localStorage.getItem(k);return v?JSON.parse(v) as T:f}catch{return f}};
const save=(k:string,v:unknown)=>localStorage.setItem(k,JSON.stringify(v));
const ownerKey=()=>{let k=localStorage.getItem("bkmz_owner");if(!k){k="mz-"+Math.random().toString(36).slice(2)+Date.now().toString(36);localStorage.setItem("bkmz_owner",k)}return k};
const isAdmin=()=>localStorage.getItem("bkmz_admin")==="1"||new URLSearchParams(location.search).get("admin")==="1";
const OFFICIAL_NDY:Ndy[]=[
 {id:1,title:"Bahagia mematuhi Allah Swt",body:"Ingat mati dan setia pada kebenaran."},
 {id:2,title:"Bersyukur, rendah hati dan sederhana",body:"Mensyukuri nikmat Allah dengan hati yang rendah dan hidup yang sederhana."},
 {id:3,title:"Patuh pemimpin dan taat peraturan",body:"Taat kepada pemimpin dan menaati peraturan yang berlaku."},
 {id:4,title:"Cinta ilmu dan suka diskusi",body:"Gemar menuntut ilmu dan berdiskusi untuk menambah pemahaman."},
 {id:5,title:"Suka membantu, melayani dan memudahkan orang lain",body:"Hadir untuk membantu, melayani, dan memudahkan urusan sesama."},
 {id:6,title:"Responsif, solutif dan tidak pemarah",body:"Cepat tanggap, mencari jalan keluar, dan menjaga emosi."},
 {id:7,title:"Pembersih, bersih diri dan bersih lingkungan",body:"Menjaga kebersihan diri dan lingkungan sekitar."}];
type Rec=Record<string,unknown>;
const asRec=(v:unknown):Rec=>v&&typeof v==="object"&&!Array.isArray(v)?v as Rec:{};
const asArr=(v:unknown):unknown[]=>Array.isArray(v)?v:[];
const str=(v:unknown):string=>typeof v==="string"?v:typeof v==="number"?String(v):"";
const num=(v:unknown):number=>typeof v==="number"?v:Number(str(v))||0;
const strMap=(v:unknown):Record<string,string>=>{const o:Record<string,string>={};for(const[k,val]of Object.entries(asRec(v)))if(typeof val==="string"&&val)o[k]=val;return o};
const dataOf=(v:unknown):unknown=>{const r=asRec(v);return "data" in r?r.data:v};
const parseArr=<T,>(v:unknown):T[]=>{if(Array.isArray(v))return v as T[];try{const p=JSON.parse(str(v));return Array.isArray(p)?p:[]}catch{return[]}};
/* Baris backend (GAS/Supabase, snake_case) -> Majelis */
function toMajelis(r:Rec):Majelis{
 const photos=parseArr<{id:number;caption:string;url:string}>(r.photos);
 return{id:num(r.id),name:str(r.name),region:str(r.region),address:str(r.address),
  wiridDays:parseArr<string>(r.wirid_days??r.wiridDays),wiridTime:str(r.wirid_time??r.wiridTime),
  description:str(r.description),contact:str(r.contact),mine:str(r.owner_key)===ownerKey(),
  updatedAt:str(r.updated_at??r.updatedAt),iqomahMinutes:num(r.iqomah_minutes??r.iqomahMinutes)||10,
  runningText:str(r.running_text??r.runningText),jumatInfo:str(r.jumat_info??r.jumatInfo),
  latitude:r.latitude==null||r.latitude===""?null:num(r.latitude),
  longitude:r.longitude==null||r.longitude===""?null:num(r.longitude),
  pengurus:parseArr(r.pengurus),capacityMale:num(r.capacity_male??r.capacityMale),
  capacityFemale:num(r.capacity_female??r.capacityFemale),facilities:parseArr<string>(r.facilities),
  facilityNote:str(r.facility_note??r.facilityNote),panoramaUrl:str(r.panorama_url??r.panoramaUrl),
  photoUrl:str(r.photo_url??r.photoUrl)||null,photos};
}
type MajelisInput=Omit<Majelis,"id"|"mine"|"updatedAt"|"photoUrl"|"photos">;
const majelisRow=(i:MajelisInput)=>({owner_key:ownerKey(),name:i.name,region:i.region,address:i.address,
 wirid_days:i.wiridDays,wirid_time:i.wiridTime,description:i.description,contact:i.contact,
 iqomah_minutes:i.iqomahMinutes,running_text:i.runningText,jumat_info:i.jumatInfo,
 latitude:i.latitude,longitude:i.longitude,pengurus:i.pengurus,capacity_male:i.capacityMale,
 capacity_female:i.capacityFemale,facilities:i.facilities,facility_note:i.facilityNote,panorama_url:i.panoramaUrl});
/* ===== GAS ===== */
async function gas<T>(action:string,payload:Rec={}):Promise<T>{
 let res:Response;
 try{res=await fetch(GAS,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},
   body:JSON.stringify({action,adminToken:CFG.GAS_ADMIN_TOKEN??"",...payload})})}
 catch{throw err("Server GAS tidak terjangkau. Periksa GAS_URL di config.js dan deployment Web App-nya.")}
 const j=asRec(await res.json().catch(()=>null));
 if(!j.ok)throw err(str(j.error)||"Server GAS menolak permintaan.");
 return j.data as T;
}
/* ===== Supabase REST ===== */
async function sb<T>(path:string,init:RequestInit={}):Promise<T>{
 const res=await fetch(`${SB}/rest/v1/${path}`,{...init,headers:{apikey:SBK,Authorization:`Bearer ${SBK}`,
   "Content-Type":"application/json",Prefer:"return=representation",...(init.headers??{})}});
 if(!res.ok)throw err(`Supabase menolak permintaan (${res.status}). Periksa schema.sql dan RLS-nya.`);
 return res.status===204?undefined as T:await res.json() as T;
}
/* ===== Foto: uploadBlob mengembalikan data URL, finalize yang mengirim ===== */
export async function uploadBlob(_grant:unknown,file:File):Promise<string>{
 return await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result));r.onerror=()=>no(err("Foto tidak terbaca."));r.readAsDataURL(file)});
}
const myLocal=()=>load<Majelis[]>("bkmz_majelis",[]).find(m=>m.mine);
function saveLocalMine(m:Majelis){const l=load<Majelis[]>("bkmz_majelis",[]);save("bkmz_majelis",l.some(x=>x.id===m.id)?l.map(x=>x.id===m.id?m:x):[...l,m]);return m}
export const client={
 async getSession():Promise<Session>{return{signedIn:true,isOwner:isAdmin()}},
 async listMajelis():Promise<Majelis[]>{
   if(GAS)return(asArr(await gas("listMajelis"))).map(v=>toMajelis(asRec(v)));
   if(SB&&SBK)return(await sb<Rec[]>("majelis?select=*&order=region.asc,name.asc")).map(toMajelis);
   return load<Majelis[]>("bkmz_majelis",[]);},
 async saveMyMajelis(input:MajelisInput):Promise<Majelis>{
   if(GAS)return toMajelis(asRec(await gas("saveMajelis",{row:majelisRow(input)})));
   if(SB&&SBK){const rows=await sb<Rec[]>("majelis?on_conflict=owner_key",{method:"POST",
     headers:{Prefer:"return=representation,resolution=merge-duplicates"},body:JSON.stringify(majelisRow(input))});
     return toMajelis(rows[0]);}
   const mine=myLocal();
   return saveLocalMine({...input,id:mine?.id??Date.now()%1000000000,mine:true,updatedAt:new Date().toISOString(),
     photoUrl:mine?.photoUrl??null,photos:mine?.photos??[]});},
 async deleteMyMajelis(){
   if(GAS)await gas("deleteMajelis",{ownerKey:ownerKey()});
   else if(SB&&SBK)await sb(`majelis?owner_key=eq.${encodeURIComponent(ownerKey())}`,{method:"DELETE"});
   else save("bkmz_majelis",load<Majelis[]>("bkmz_majelis",[]).filter(m=>!m.mine));
   return{ok:true};},
 async createPhotoUpload(_i:{size:number;contentType:string}){return{local:true}},
 async finalizePhotoUpload({receipt,caption,asProfile,purpose,pengurusName}:{receipt:string;caption:string;asProfile:boolean;purpose?:string;pengurusName?:string}):Promise<Majelis>{
   if(GAS)return toMajelis(asRec(await gas("uploadPhoto",{ownerKey:ownerKey(),dataUrl:receipt,caption,asProfile,purpose:purpose??"",pengurusName:pengurusName??""})));
   if(SB&&SBK){
     const mine=(await client.listMajelis()).find(m=>m.mine);
     if(!mine)throw err("Simpan profil MZ dulu sebelum upload foto.");
     const blob=await(await fetch(receipt)).blob();
     const ext=blob.type==="image/png"?"png":blob.type==="image/webp"?"webp":"jpg";
     const path=`${ownerKey()}/${Date.now()}.${ext}`;
     const up=await fetch(`${SB}/storage/v1/object/mz-photos/${path}`,{method:"POST",
       headers:{apikey:SBK,Authorization:`Bearer ${SBK}`,"Content-Type":blob.type},body:blob});
     if(!up.ok)throw err("Upload foto ke Supabase Storage gagal. Periksa bucket mz-photos.");
     const url=`${SB}/storage/v1/object/public/mz-photos/${path}`;
     const photos=purpose==="pengurus"?mine.photos:[...mine.photos,{id:Date.now(),caption,url}];
     const pengurus=purpose==="pengurus"?mine.pengurus.map(x=>x.name===pengurusName?{...x,photoUrl:url}:x):mine.pengurus;
     const rows=await sb<Rec[]>(`majelis?owner_key=eq.${encodeURIComponent(ownerKey())}`,{method:"PATCH",
       body:JSON.stringify({photos,pengurus,...(asProfile?{photo_url:url}:{})})});
     return toMajelis(rows[0]);}
   const mine=myLocal();if(!mine)throw err("Simpan profil MZ dulu sebelum upload foto.");
   if(purpose==="pengurus")return saveLocalMine({...mine,pengurus:mine.pengurus.map(x=>x.name===pengurusName?{...x,photoUrl:receipt}:x)});
   const photos=[...mine.photos,{id:Date.now(),caption,url:receipt}];
   return saveLocalMine({...mine,photos,photoUrl:asProfile?receipt:mine.photoUrl});},
 async deleteMyPhoto({photoId}:{photoId:number}):Promise<Majelis>{
   if(GAS)return toMajelis(asRec(await gas("deletePhoto",{ownerKey:ownerKey(),photoId})));
   const mine=(await client.listMajelis()).find(m=>m.mine);
   if(!mine)throw err("Mikroweb MZ Anda belum ada.");
   const gone=mine.photos.find(p=>p.id===photoId);
   const photos=mine.photos.filter(p=>p.id!==photoId);
   const photoUrl=mine.photoUrl&&gone&&mine.photoUrl===gone.url?(photos[0]?.url??null):mine.photoUrl;
   if(SB&&SBK){const rows=await sb<Rec[]>(`majelis?owner_key=eq.${encodeURIComponent(ownerKey())}`,
     {method:"PATCH",body:JSON.stringify({photos,photo_url:photoUrl})});return toMajelis(rows[0]);}
   return saveLocalMine({...mine,photos,photoUrl});},
 async listSebaran():Promise<Sebaran[]>{
   if(GAS)return asArr(await gas("listSebaran")).map(v=>{const r=asRec(v);return{id:num(r.id),place:str(r.place),note:str(r.note)}});
   if(SB&&SBK)return(await sb<Rec[]>("sebaran?select=*&order=id.asc")).map(r=>({id:num(r.id),place:str(r.place),note:str(r.note)}));
   return load<Sebaran[]>("bkmz_sebaran",[]);},
 async saveSebaran(row:{id:number|null;place:string;note:string}):Promise<Sebaran>{
   if(GAS){const r=asRec(await gas("saveSebaran",{row}));return{id:num(r.id),place:str(r.place),note:str(r.note)}}
   if(SB&&SBK){const rows=row.id?await sb<Rec[]>(`sebaran?id=eq.${row.id}`,{method:"PATCH",body:JSON.stringify({place:row.place,note:row.note})})
     :await sb<Rec[]>("sebaran",{method:"POST",body:JSON.stringify({place:row.place,note:row.note})});
     return{id:num(rows[0].id),place:str(rows[0].place),note:str(rows[0].note)}}
   const l=load<Sebaran[]>("bkmz_sebaran",[]);
   const saved={id:row.id??Date.now(),place:row.place,note:row.note};
   save("bkmz_sebaran",row.id?l.map(x=>x.id===row.id?saved:x):[...l,saved]);return saved;},
 async deleteSebaran({id}:{id:number}){
   if(GAS)await gas("deleteSebaran",{id});
   else if(SB&&SBK)await sb(`sebaran?id=eq.${id}`,{method:"DELETE"});
   else save("bkmz_sebaran",load<Sebaran[]>("bkmz_sebaran",[]).filter(x=>x.id!==id));
   return{ok:true};},
 async listAgenda():Promise<Agenda[]>{
   if(GAS)return asArr(await gas("listAgenda")).map(v=>{const r=asRec(v);return{id:num(r.id),kind:str(r.kind)==="pelatihan"?"pelatihan":"itikaf",title:str(r.title),date:str(r.date),time:str(r.time),place:str(r.place),description:str(r.description)}});
   if(SB&&SBK)return(await sb<Rec[]>("agenda?select=*&order=id.desc")).map(r=>({id:num(r.id),kind:str(r.kind)==="pelatihan"?"pelatihan":"itikaf",title:str(r.title),date:str(r.date),time:str(r.time),place:str(r.place),description:str(r.description)}));
   return load<Agenda[]>("bkmz_agenda",[]);},
 async addAgenda(input:Omit<Agenda,"id">):Promise<Agenda>{
   if(GAS){const r=asRec(await gas("addAgenda",{row:input}));return{...input,id:num(r.id)}}
   if(SB&&SBK){const rows=await sb<Rec[]>("agenda",{method:"POST",body:JSON.stringify(input)});return{...input,id:num(rows[0].id)}}
   const row={...input,id:Date.now()};save("bkmz_agenda",[row,...load<Agenda[]>("bkmz_agenda",[])]);return row;},
 async deleteAgenda({id}:{id:number}){
   if(GAS)await gas("deleteAgenda",{id});
   else if(SB&&SBK)await sb(`agenda?id=eq.${id}`,{method:"DELETE"});
   else save("bkmz_agenda",load<Agenda[]>("bkmz_agenda",[]).filter(a=>a.id!==id));
   return{ok:true};},
 async listNdy():Promise<Ndy[]>{
   if(GAS){const l=asArr(await gas("listNdy")).map(v=>{const r=asRec(v);return{id:num(r.id),title:str(r.title),body:str(r.body)}});return l.length?l:OFFICIAL_NDY}
   if(SB&&SBK){const l=(await sb<Rec[]>("ndy?select=*&order=id.asc")).map(r=>({id:num(r.id),title:str(r.title),body:str(r.body)}));return l.length?l:OFFICIAL_NDY}
   return load<Ndy[]>("bkmz_ndy",OFFICIAL_NDY);},
 async updateNdy(n:Ndy):Promise<Ndy>{
   if(GAS)await gas("updateNdy",{row:n});
   else if(SB&&SBK)await sb("ndy?on_conflict=id",{method:"POST",headers:{Prefer:"return=representation,resolution=merge-duplicates"},body:JSON.stringify(n)});
   else save("bkmz_ndy",load<Ndy[]>("bkmz_ndy",OFFICIAL_NDY).map(x=>x.id===n.id?n:x));
   return n;},
 /* ===== API publik: EQuran.id, myQuran, Aladhan ===== */
 async listSurat():Promise<SuratMeta[]>{const p=await fetchJson("https://equran.id/api/v2/surat","EQuran.id");return asArr(dataOf(p)).map(toMeta).filter(s=>s.nomor>=1)},
 async getSurat({nomor}:{nomor:number}):Promise<SuratDetail>{
   const p=await fetchJson(`https://equran.id/api/v2/surat/${nomor}`,"EQuran.id");const d=asRec(dataOf(p));
   const nav=(v:unknown)=>{const n=num(asRec(v).nomor);return n>=1&&n<=114?n:null};
   return{...toMeta(d),deskripsi:str(d.deskripsi).replace(/<[^>]*>/g,"").trim(),audioFull:strMap(d.audioFull),
     ayat:asArr(d.ayat).map(v=>{const r=asRec(v);return{nomor:num(r.nomorAyat),arab:str(r.teksArab),latin:str(r.teksLatin),indonesia:str(r.teksIndonesia),audio:strMap(r.audio)}}).filter(a=>a.nomor>=1),
     sebelumnya:nav(d.suratSebelumnya),selanjutnya:nav(d.suratSelanjutnya)};},
 async getTafsir({nomor}:{nomor:number}):Promise<TafsirItem[]>{
   const p=await fetchJson(`https://equran.id/api/v2/tafsir/${nomor}`,"EQuran.id");const d=asRec(dataOf(p));
   return asArr(d.tafsir).map(v=>{const r=asRec(v);return{ayat:num(r.ayat),teks:str(r.teks)}}).filter(t=>t.ayat>=1&&t.teks);},
 async listDoa():Promise<Doa[]>{
   const p=await fetchJson("https://equran.id/api/doa","EQuran.id");
   return asArr(dataOf(p)).map((v,i)=>{const r=asRec(v);const tag=r.tag??r.tags;return{
     id:str(r.id)||String(i+1),grup:str(r.grup)||str(r.group)||str(r.kategori),
     nama:str(r.nama)||str(r.judul)||str(r.title),arab:str(r.ar)||str(r.arab)||str(r.teksArab),
     latin:str(r.tr)||str(r.latin)||str(r.transliterasi),
     arti:str(r.idn)||str(r.arti)||str(r.terjemahan)||str(r.teksIndonesia),
     tentang:str(r.tentang)||str(r.sumber),
     tag:Array.isArray(tag)?tag.map(str).filter(Boolean):str(tag).split(",").map(t=>t.trim()).filter(Boolean)}})
     .filter(d=>d.nama&&(d.arab||d.arti));},
 async getPrayerByCity({city,date}:{city:string;date:string}):Promise<PrayerSchedule>{
   const search=await tryJson(`https://api.myquran.com/v2/sholat/kota/cari/${encodeURIComponent(city)}`);
   const rows=asArr(dataOf(search)).map(asRec).filter(r=>str(r.id));
   if(rows.length){const pick=rows.find(r=>str(r.lokasi).toLowerCase().includes(city.trim().toLowerCase()))??rows[0];
     const[y,m,d]=date.split("-");
     const payload=await tryJson(`https://api.myquran.com/v2/sholat/jadwal/${str(pick.id)}/${y}/${m}/${d}`);
     const data=asRec(dataOf(payload));const jadwal=asRec(data.jadwal);
     const times=valid(MYQ.map(([k,n])=>({name:n,time:cleanTime(jadwal[k])})));
     if(times.length>=5)return{id:`myquran:${str(pick.id)}`,lokasi:str(data.lokasi)||str(pick.lokasi)||city,
       daerah:str(data.daerah)?`${str(data.daerah)} · myQuran`:"myQuran",tanggal:str(jadwal.tanggal),times};}
   const s=aladhan(await tryJson(`https://api.aladhan.com/v1/timingsByCity/${aladhanDate(date)}?city=${encodeURIComponent(city)}&country=Indonesia&method=20`),city);
   if(s)return s;
   throw err(`Kota/kabupaten "${city}" tidak ditemukan. Coba ejaan lain, misalnya Depok, Bekasi, atau Serang.`);},
 async getPrayerByCoords({lat,lng,date}:{lat:number;lng:number;date:string}):Promise<PrayerSchedule>{
   const s=aladhan(await tryJson(`https://api.aladhan.com/v1/timings/${aladhanDate(date)}?latitude=${lat}&longitude=${lng}&method=20`),"Lokasi Anda");
   if(!s)throw err("Jadwal titik lokasi Anda belum terambil. Cari kota secara manual saja.");
   return s;},
};
async function fetchJson(url:string,source:string):Promise<unknown>{
 let res:Response;try{res=await fetch(url,{headers:{accept:"application/json"}})}catch{throw err(`Sumber ${source} sedang tidak terjangkau. Coba lagi sebentar lagi.`)}
 if(!res.ok)throw err(`Sumber ${source} sedang tidak terjangkau. Coba lagi sebentar lagi.`);
 return res.json();
}
async function tryJson(url:string):Promise<unknown|null>{try{const r=await fetch(url);return r.ok?await r.json():null}catch{return null}}
const cleanTime=(v:unknown)=>str(v).split(" ")[0].replace(":",".");
const valid=(t:{name:string;time:string}[])=>t.filter(x=>/^\d{1,2}\.\d{2}$/.test(x.time));
const MYQ:[string,string][]=[["imsak","Imsak"],["subuh","Subuh"],["terbit","Terbit"],["dhuha","Duha"],["dzuhur","Zuhur"],["ashar","Asar"],["maghrib","Maghrib"],["isya","Isya"]];
const ALA:[string,string][]=[["Imsak","Imsak"],["Fajr","Subuh"],["Sunrise","Terbit"],["Dhuhr","Zuhur"],["Asr","Asar"],["Maghrib","Maghrib"],["Isha","Isya"]];
const aladhanDate=(d:string)=>{const[y,m,dd]=d.split("-");return `${dd}-${m}-${y}`};
function aladhan(payload:unknown,lokasi:string):PrayerSchedule|null{
 const d=asRec(dataOf(payload));const tm=asRec(d.timings);
 const times=valid(ALA.map(([k,n])=>({name:n,time:cleanTime(tm[k])})));
 if(times.length<5)return null;
 const tz=str(asRec(d.meta).timezone);
 return{id:`aladhan:${lokasi}`,lokasi,daerah:tz?`Metode Kemenag · ${tz}`:"Metode Kemenag",tanggal:str(asRec(d.date).readable),times};
}
const toMeta=(v:unknown):SuratMeta=>{const r=asRec(v);return{nomor:num(r.nomor),nama:str(r.nama),namaLatin:str(r.namaLatin),jumlahAyat:num(r.jumlahAyat),tempatTurun:str(r.tempatTurun),arti:str(r.arti)}};
