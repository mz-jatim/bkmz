import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, BookOpen, CalendarDays, Camera, Check, ChevronRight, Clock, GraduationCap,
  Headphones, Heart, Home, Landmark, LocateFixed, MapPin, Moon, MoonStar, Navigation, Pause,
  Pencil, Play, Plus, RefreshCw, ScrollText, Search, Sparkles, Sunrise, Sunset,
  Trash2, Tv, User, Users, X,
} from "lucide-react";
import { client, SdkRequestError, uploadBlob } from "./client";
import {
  api, type Agenda, type Doa, type Majelis, type Ndy,
  type PrayerSchedule, type Sebaran, type Session, type SuratDetail, type SuratMeta, type TafsirItem,
} from "./api";
import mosqueImg from "./assets/masjid_popout.png";
import quranImg from "./assets/quran_popout.png";
import lenteraImg from "./assets/lentera_popout.png";
import logoImg from "./assets/logo_yakf.png";

type View = "intro" | "home" | "quran" | "sebaran" | "jadwal" | "profil" | "mz" | "tv";
/* Tautan dashboard tiap MZ: tambahkan fragmen ini di akhir tautan aplikasi
   yang dibagikan, misalnya …#/mz/3/tv — membukanya langsung menampilkan
   layar TV MZ nomor 3 tanpa intro dan tanpa menu, siap dipasang di
   TV Android / layar utama HP. Nomor MZ tetap sama walau nama MZ diubah. */
const mzHash = (id: number) => `#/mz/${id}`;
const mzTvHash = (id: number) => `#/mz/${id}/tv`;
function parseRoute(): { view: View; id: number | null } {
  const hash = window.location.hash;
  const mz = hash.match(/^#\/mz\/(\d+)(\/tv)?\/?$/);
  if (mz) return { view: mz[2] ? "tv" : "mz", id: Number(mz[1]) };
  const page = hash.match(/^#\/(home|quran|sebaran|jadwal|profil)\/?$/);
  if (page) return { view: page[1] as View, id: null };
  return { view: "intro", id: null };
}
type JadwalTab = "wirid" | "itikaf" | "pelatihan" | "shalat";
const DAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"] as const;

const errMsg = (e: unknown) =>
  e instanceof SdkRequestError ? e.message : "Terjadi kendala. Coba lagi sebentar lagi.";
const minsOf = (time: string) => {
  const [h, m] = time.replace(".", ":").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
const fmtMins = (mins: number) => {
  const t = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}.${String(t % 60).padStart(2, "0")}`;
};
/* Titik koordinat MZ: petunjuk arah + jarak MZ terdekat (tanpa peta gambar) */
const hasCoords = (m: Majelis) => m.latitude !== null && m.longitude !== null;
const directionsUrl = (m: Majelis) =>
  `https://www.google.com/maps/dir/?api=1&destination=${m.latitude},${m.longitude}`;
/* Foto lama dari Spreadsheet/Drive (API GAS): tautan berbagi Drive
   (…/file/d/ID/view atau …/open?id=ID) diubah ke bentuk thumbnail yang
   sama seperti yang dibuat uploadPhoto di Code.gs, supaya bisa tampil
   sebagai gambar. URL foto unggahan aplikasi ini diteruskan apa adanya. */
const drivePhotoUrl = (url: string): string => {
  const id = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|thumbnail\?id=)([\w-]+)/)?.[1];
  return id ? "https://drive.google.com/thumbnail?id=" + id + "&sz=w1200" : url;
};
function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371, dLat = ((bLat - aLat) * Math.PI) / 180, dLng = ((bLng - aLng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
const fmtDistance = (km: number) =>
  km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(km < 10 ? 1 : 0).replace(".", ",")} km`;
const FACILITY_OPTIONS = [
  "Ruang ganti", "Dapur", "Tempat wudlu pria", "Tempat wudlu wanita",
  "Tempat kajian", "Ruang itikaf / menginap", "Parkir", "Toilet",
  "AC / kipas", "Perpustakaan", "Ruang anak", "Koperasi / kantin",
];

/* ---------- Jadwal shalat: lewat server aplikasi, bukan browser ----------
   Error di konsol pengguna (403 + Permissions-Policy geolocation) berasal
   dari bingkai artefak Meta AI: browser di dalam bingkai dilarang fetch
   ke domain luar dan dilarang memakai GPS. Karena itu data jadwal diambil
   fungsi server (myQuran/Aladhan), dan GPS hanya dicoba bila bingkai
   mengizinkannya — bila tidak, langsung diarahkan ke pencarian kota
   tanpa memanggil geolocation sama sekali, jadi tidak ada error konsol. */
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
function geolocationAllowedByFrame(): boolean {
  const doc = document as Document & {
    permissionsPolicy?: { allowsFeature?: (f: string) => boolean };
    featurePolicy?: { allowsFeature?: (f: string) => boolean };
  };
  const policy = doc.permissionsPolicy ?? doc.featurePolicy;
  try {
    return policy?.allowsFeature ? policy.allowsFeature("geolocation") : true;
  } catch {
    return true;
  }
}
/* ---------- Jadwal shalat perkiraan (Depok, metode sudut Kemenag) ---------- */
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
function prayerTimes(date: Date) {
  const lat = -6.4025, lng = 106.7942, tz = 7;
  const jd = date.getTime() / 86400000 + 2440587.5;
  const D = jd - 2451545.0;
  const g = 357.529 + 0.98560028 * D;
  const q = 280.459 + 0.98564736 * D;
  const L = q + 1.915 * Math.sin(rad(g)) + 0.02 * Math.sin(rad(2 * g));
  const e = 23.439 - 0.00000036 * D;
  let RA = deg(Math.atan2(Math.cos(rad(e)) * Math.sin(rad(L)), Math.cos(rad(L)))) / 15;
  RA = ((RA % 24) + 24) % 24;
  const decl = deg(Math.asin(Math.sin(rad(e)) * Math.sin(rad(L))));
  const eqT = q / 15 - RA;
  const noon = 12 - eqT - lng / 15 + tz;
  const hourAngle = (altDeg: number) => {
    const cosH =
      (Math.sin(rad(altDeg)) - Math.sin(rad(lat)) * Math.sin(rad(decl))) /
      (Math.cos(rad(lat)) * Math.cos(rad(decl)));
    return deg(Math.acos(Math.max(-1, Math.min(1, cosH)))) / 15;
  };
  const asrAlt = deg(Math.atan(1 / (1 + Math.tan(rad(Math.abs(lat - decl))))));
  const list = [
    { name: "Subuh", t: noon - hourAngle(-20), icon: Sunrise },
    { name: "Terbit", t: noon - hourAngle(-0.833), icon: Sunrise },
    { name: "Zuhur", t: noon + 2 / 60, icon: Sparkles },
    { name: "Asar", t: noon + hourAngle(asrAlt), icon: Clock },
    { name: "Magrib", t: noon + hourAngle(-0.833), icon: Sunset },
    { name: "Isya", t: noon + hourAngle(-18), icon: Moon },
  ];
  return list.map((p) => {
    const mins = Math.round((((p.t % 24) + 24) % 24) * 60);
    const hh = Math.floor(mins / 60), mm = mins % 60;
    return { ...p, mins, label: `${String(hh).padStart(2, "0")}.${String(mm).padStart(2, "0")}` };
  });
}

/* ---------- Konten Al-Qur'an & doa ---------- */
type Verse = { ar: string; id: string };
const SURAHS: { name: string; ref: string; verses: Verse[] }[] = [
  {
    name: "Al-Fatihah", ref: "Surah 1 · 7 ayat",
    verses: [
      { ar: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ", id: "Dengan nama Allah Yang Maha Pengasih, Maha Penyayang." },
      { ar: "الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ", id: "Segala puji bagi Allah, Tuhan seluruh alam." },
      { ar: "الرَّحْمَٰنِ الرَّحِيمِ", id: "Yang Maha Pengasih, Maha Penyayang." },
      { ar: "مَالِكِ يَوْمِ الدِّينِ", id: "Pemilik hari pembalasan." },
      { ar: "إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَعِينُ", id: "Hanya kepada Engkau kami menyembah dan hanya kepada Engkau kami mohon pertolongan." },
      { ar: "اهْدِنَا الصِّرَاطَ الْمُسْتَقِيمَ", id: "Tunjukilah kami jalan yang lurus." },
      { ar: "صِرَاطَ الَّذِينَ أَنْعَمْتَ عَلَيْهِمْ غَيْرِ الْمَغْضُوبِ عَلَيْهِمْ وَلَا الضَّالِّينَ", id: "Yaitu jalan orang-orang yang telah Engkau beri nikmat, bukan jalan mereka yang dimurkai dan bukan pula jalan mereka yang sesat." },
    ],
  },
  {
    name: "Ayat Kursi", ref: "Al-Baqarah 2:255",
    verses: [
      { ar: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ ۚ لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ ۚ لَّهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الْأَرْضِ ۗ مَن ذَا الَّذِي يَشْفَعُ عِندَهُ إِلَّا بِإِذْنِهِ ۚ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ ۖ وَلَا يُحِيطُونَ بِشَيْءٍ مِّنْ عِلْمِهِ إِلَّا بِمَا شَاءَ ۚ وَسِعَ كُرْسِيُّهُ السَّمَاوَاتِ وَالْأَرْضَ ۖ وَلَا يَئُودُهُ حِفْظُهُمَا ۚ وَهُوَ الْعَلِيُّ الْعَظِيمُ", id: "Allah, tidak ada tuhan selain Dia. Yang Maha Hidup lagi terus-menerus mengurus makhluk-Nya. Dia tidak mengantuk dan tidak tidur. Milik-Nya apa yang ada di langit dan di bumi. Tidak ada yang dapat memberi syafaat di sisi-Nya tanpa izin-Nya. Dia mengetahui apa yang ada di hadapan mereka dan apa yang ada di belakang mereka, dan mereka tidak mengetahui apa pun dari ilmu-Nya kecuali apa yang Dia kehendaki. Kursi-Nya meliputi langit dan bumi. Dia tidak merasa berat memelihara keduanya. Dia Mahatinggi lagi Mahaagung." },
    ],
  },
  {
    name: "Al-Ikhlas", ref: "Surah 112 · 4 ayat",
    verses: [
      { ar: "قُلْ هُوَ اللَّهُ أَحَدٌ", id: "Katakanlah, Dialah Allah Yang Maha Esa." },
      { ar: "اللَّهُ الصَّمَدُ", id: "Allah tempat meminta segala sesuatu." },
      { ar: "لَمْ يَلِدْ وَلَمْ يُولَدْ", id: "Dia tidak beranak dan tidak diperanakkan." },
      { ar: "وَلَمْ يَكُن لَّهُ كُفُوًا أَحَدٌ", id: "Dan tidak ada sesuatu pun yang setara dengan Dia." },
    ],
  },
  {
    name: "Al-Falaq", ref: "Surah 113 · 5 ayat",
    verses: [
      { ar: "قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ", id: "Katakanlah, aku berlindung kepada Tuhan yang menguasai subuh." },
      { ar: "مِن شَرِّ مَا خَلَقَ", id: "Dari kejahatan makhluk yang Dia ciptakan." },
      { ar: "وَمِن شَرِّ غَاسِقٍ إِذَا وَقَبَ", id: "Dan dari kejahatan malam apabila telah gelap gulita." },
      { ar: "وَمِن شَرِّ النَّفَّاثَاتِ فِي الْعُقَدِ", id: "Dan dari kejahatan para penyihir yang meniup pada buhul-buhul." },
      { ar: "وَمِن شَرِّ حَاسِدٍ إِذَا حَسَدَ", id: "Dan dari kejahatan orang yang dengki apabila ia dengki." },
    ],
  },
  {
    name: "An-Nas", ref: "Surah 114 · 6 ayat",
    verses: [
      { ar: "قُلْ أَعُوذُ بِرَبِّ النَّاسِ", id: "Katakanlah, aku berlindung kepada Tuhan manusia." },
      { ar: "مَلِكِ النَّاسِ", id: "Raja manusia." },
      { ar: "إِلَٰهِ النَّاسِ", id: "Sembahan manusia." },
      { ar: "مِن شَرِّ الْوَسْوَاسِ الْخَنَّاسِ", id: "Dari kejahatan bisikan setan yang bersembunyi." },
      { ar: "الَّذِي يُوَسْوِسُ فِي صُدُورِ النَّاسِ", id: "Yang membisikkan kejahatan ke dalam dada manusia." },
      { ar: "مِنَ الْجِنَّةِ وَالنَّاسِ", id: "Dari golongan jin dan manusia." },
    ],
  },
];
const DOAS: { title: string; ar: string; id: string }[] = [
  { title: "Penutup majelis", ar: "سُبْحَانَكَ اللَّهُمَّ وَبِحَمْدِكَ، أَشْهَدُ أَنْ لَا إِلَهَ إِلَّا أَنْتَ، أَسْتَغْفِرُكَ وَأَتُوبُ إِلَيْكَ", id: "Mahasuci Engkau ya Allah dan dengan memuji-Mu, aku bersaksi tidak ada tuhan selain Engkau, aku memohon ampun dan bertobat kepada-Mu." },
  { title: "Kebaikan dunia & akhirat", ar: "رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً وَفِي الْآخِرَةِ حَسَنَةً وَقِنَا عَذَابَ النَّارِ", id: "Ya Tuhan kami, berilah kami kebaikan di dunia dan kebaikan di akhirat, dan lindungilah kami dari azab neraka." },
  { title: "Masuk masjid", ar: "اللَّهُمَّ افْتَحْ لِي أَبْوَابَ رَحْمَتِكَ", id: "Ya Allah, bukakanlah untukku pintu-pintu rahmat-Mu." },
  { title: "Keluar masjid", ar: "اللَّهُمَّ إِنِّي أَسْأَلُكَ مِنْ فَضْلِكَ", id: "Ya Allah, sesungguhnya aku memohon kepada-Mu sebagian dari karunia-Mu." },
  { title: "Sebelum tidur", ar: "بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا", id: "Dengan nama-Mu ya Allah, aku mati dan aku hidup." },
  { title: "Bangun tidur", ar: "الْحَمْدُ لِلَّهِ الَّذِي أَحْيَانَا بَعْدَ مَا أَمَاتَنَا وَإِلَيْهِ النُّشُورُ", id: "Segala puji bagi Allah yang telah menghidupkan kami setelah mematikan kami, dan kepada-Nya kami dibangkitkan." },
  { title: "Untuk kedua orang tua", ar: "رَّبِّ اغْفِرْ لِي وَلِوَالِدَيَّ وَارْحَمْهُمَا كَمَا رَبَّيَانِي صَغِيرًا", id: "Ya Tuhanku, ampunilah aku dan kedua orang tuaku, dan sayangilah mereka sebagaimana mereka menyayangiku di waktu kecil." },
];

/* Data resmi bkmz.my.id: 7 NDY = 7 Nilai Dasar Yayasan Abdul Khalik Fajduani */
const OFFICIAL_NDY: Ndy[] = [
  { id: 1, title: "Bahagia mematuhi Allah Swt", body: "Ingat mati dan setia pada kebenaran." },
  { id: 2, title: "Bersyukur, rendah hati dan sederhana", body: "Mensyukuri nikmat Allah dengan hati yang rendah dan hidup yang sederhana." },
  { id: 3, title: "Patuh pemimpin dan taat peraturan", body: "Taat kepada pemimpin dan menaati peraturan yang berlaku." },
  { id: 4, title: "Cinta ilmu dan suka diskusi", body: "Gemar menuntut ilmu dan berdiskusi untuk menambah pemahaman." },
  { id: 5, title: "Suka membantu, melayani dan memudahkan orang lain", body: "Hadir untuk membantu, melayani, dan memudahkan urusan sesama." },
  { id: 6, title: "Responsif, solutif dan tidak pemarah", body: "Cepat tanggap, mencari jalan keluar, dan menjaga emosi." },
  { id: 7, title: "Pembersih, bersih diri dan bersih lingkungan", body: "Menjaga kebersihan diri dan lingkungan sekitar." },
];
const ADDRESS = "Majelis Zikir Fadlul Khaliq (MZFK), Jl. Anggrek Kav. A5–A6 RT 04–05 RW 05, Kel. Sawangan, Kec. Sawangan, Kota Depok, Jawa Barat";

/* Sebaran MZ BKMZ Jakarta menurut bkmz.my.id */
const SEBARAN = [
  { place: "MZFK — Depok", note: `Majelis Zikir Fadlul Khaliq, pusat BKMZ Jakarta. ${ADDRESS}.` },
  { place: "MZSK — Pondok Aren", note: "Majelis Zikir di Pondok Aren, Tangerang Selatan." },
  { place: "MZ Kelapa Gading", note: "Majelis Zikir di Kelapa Gading, Jakarta Utara." },
  { place: "MZ Palmerah", note: "Majelis Zikir di Palmerah, Jakarta Barat." },
  { place: "MZ Penjaringan", note: "Majelis Zikir di Penjaringan, Jakarta Utara." },
  { place: "MZ Pasar Minggu", note: "Majelis Zikir di Pasar Minggu, Jakarta Selatan." },
  { place: "MZ Serang", note: "Majelis Zikir di Serang." },
  { place: "MZ Bekasi", note: "Majelis Zikir di Bekasi." },
  { place: "MZ Bogor", note: "Majelis Zikir di Bogor." },
  { place: "MZ Karawang", note: "Majelis Zikir di Karawang." },
  { place: "MZ Rumpin", note: "Majelis Zikir di Rumpin." },
  { place: "MZ Solear", note: "Majelis Zikir di Solear." },
  { place: "MZ Bandar Lampung", note: "Majelis Zikir di Bandar Lampung." },
  { place: "MZ Bakauheni", note: "Majelis Zikir di Bakauheni." },
  { place: "MZ Suka Banjar", note: "Majelis Zikir di Suka Banjar." },
];

/* Logo resmi Yayasan Abdul Khalik Fajduani warna biru aslinya, PNG transparan:
   kotak-kotak persegi di sekeliling lingkaran tengah tampil utuh, tidak terpotong,
   bintang tengah 7 sudut. Selalu object-contain tanpa pemotongan (tanpa overflow
   hidden / rounded-full) agar seluruh emblem terlihat. */
function LogoMark({ size = "md", light = false }: { size?: "md" | "lg"; light?: boolean }) {
  const img = (
    <img
      src={logoImg}
      alt="Logo Yayasan Abdul Khalik Fajduani"
      className={`shrink-0 object-contain ${size === "lg" ? "h-36 w-36 sm:h-48 sm:w-48" : "h-10 w-10 sm:h-12 sm:w-12 lg:h-16 lg:w-16"}`}
    />
  );
  /* Di atas latar hijau, logo biru ditaruh di bidang putih agar tetap terbaca utuh */
  return light ? (
    <span className="inline-grid shrink-0 place-items-center rounded-[1.6rem] bg-white p-2 shadow-sm">{img}</span>
  ) : (
    img
  );
}

function OfficialSiteCard() {
  return (
    <div className="flex items-center gap-4 rounded-[1.8rem] bg-[var(--surface)] p-5 shadow-sm">
      <a href="https://bkmz.my.id" target="_blank" rel="noopener" className="shrink-0">
        <img
          src={logoImg}
          alt="BKMZ Jakarta - YAYASAN ABDUL KHALIK FAJDUANI"
          className="h-24 w-24 object-contain"
        />
      </a>
      <div className="min-w-0">
        <a
          href="https://bkmz.my.id"
          target="_blank"
          rel="noopener"
          className="font-display block text-lg font-bold leading-snug text-[var(--green)] [overflow-wrap:anywhere]"
        >
          BKMZ Jakarta - YAYASAN ABDUL KHALIK FAJDUANI
        </a>
        <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">
          Membangun Generasi Bersyukur, Berilmu, dan Bermanfaat · bkmz.my.id
        </p>
      </div>
    </div>
  );
}

/* Rujukan model layar: TV Masjid EQuran.id. Mikroweb MZ di aplikasi ini
   meniru polanya — MZ terdaftar sekali, lalu layarnya menampilkan nama MZ,
   deskripsi, jadwal, dan panel pendukung. */
function TvMasjidCard() {
  return (
    <div className="flex items-center gap-4 rounded-[1.8rem] bg-[var(--surface)] p-5 shadow-sm">
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[var(--gold-soft)] text-[var(--green)]">
        <Tv size={22} />
      </span>
      <div className="min-w-0">
        <a
          href="https://equran.id/tv-masjid"
          target="_blank"
          rel="noopener"
          className="font-display block text-lg font-bold leading-snug text-[var(--green)] [overflow-wrap:anywhere]"
        >
          TV Masjid: Layar Jadwal Shalat Gratis untuk Masjid
        </a>
        <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">
          Model layarnya ditiru mikroweb MZ di sini: nama dan alamat MZ, jam besar,
          tanggal Masehi–Hijriyah, hitung mundur shalat berikutnya, jadwal lengkap
          dengan iqomah, info Jumat, slide bergantian, dan running text di bawah.
        </p>
      </div>
    </div>
  );
}

/* Tautan dashboard satu MZ + cara memasangnya di TV Android / HP.
   Tautannya adalah tautan aplikasi ini (tombol Bagikan di atas) ditambah
   fragmen di bawah; membukanya langsung ke layar TV MZ tersebut.
   Di dalam bingkai Meta AI tombol instal PWA tidak muncul — instalasi
   dilakukan dari browser TV/HP setelah tautan dibuka di sana. */
function DashboardLinkPanel({ m }: { m: Majelis }) {
  const [showSteps, setShowSteps] = useState(false);
  const [installEvent, setInstallEvent] = useState<{ prompt: () => Promise<void> } | null>(null);
  const [installMsg, setInstallMsg] = useState("");
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as unknown as { prompt: () => Promise<void> });
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);
  const install = async () => {
    if (!installEvent) return;
    try {
      await installEvent.prompt();
      setInstallEvent(null);
      setInstallMsg("Ikuti dialog instalasi dari browser untuk memasang dashboard ini.");
    } catch {
      setInstallMsg("Instalasi dibatalkan browser. Pakai menu browser: Tambahkan ke layar utama.");
    }
  };
  return (
    <section className="rounded-[1.8rem] border border-[var(--gold)] bg-[var(--gold-soft)]/40 p-5" aria-label={`Tautan dashboard ${m.name}`}>
      <p className="flex items-center gap-2 font-bold text-[var(--green)]">
        <Tv size={19} className="text-[var(--gold)]" /> Link dashboard TV {m.name}
      </p>
      <p className="mt-2 text-sm leading-relaxed text-[var(--ink)]">
        Tambahkan fragmen ini di akhir tautan aplikasi BKMZ (tautan dari tombol Bagikan):
      </p>
      <p className="mt-2 break-all rounded-2xl bg-[var(--green)] px-4 py-3 text-center font-mono text-base font-bold text-[var(--gold-soft)]">
        {mzTvHash(m.id)}
      </p>
      <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
        Contoh bentuk lengkapnya: <span className="break-all font-semibold text-[var(--ink)]">tautan-aplikasi-bkmz{mzTvHash(m.id)}</span>.
        Membukanya langsung menampilkan layar TV MZ ini — tanpa intro, tanpa menu —
        dan nomor {m.id} tidak berubah walau nama MZ diganti. Mikroweb-nya:{" "}
        <span className="font-mono font-bold text-[var(--green)]">{mzHash(m.id)}</span>
      </p>
      <p className="mt-3 rounded-2xl bg-white/80 px-4 py-3 text-sm leading-relaxed text-[var(--ink)]">
        <b>Bukan aplikasi Play Store.</b> Dashboard TV MZ ini bukan aplikasi
        &ldquo;MZ TV&rdquo; dari MZ NET di Google Play — aplikasi itu milik pihak lain dan
        memang tertulis &ldquo;tidak tersedia di negara Anda&rdquo;, jadi jangan diinstal.
        Layar TV MZ BKMZ cukup dibuka dari tautan di atas lewat browser TV/HP,
        tanpa instal apa pun dari Play Store.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <a href={mzTvHash(m.id)}
          className="flex items-center gap-1.5 rounded-full bg-[var(--green)] px-5 py-3 text-sm font-bold text-white">
          <Tv size={16} /> Buka dashboard TV
        </a>
        {installEvent && (
          <button onClick={() => void install()}
            className="rounded-full bg-[var(--gold-soft)] px-5 py-3 text-sm font-bold text-[var(--green)]">
            Instal di perangkat ini
          </button>
        )}
        <button onClick={() => setShowSteps(!showSteps)} aria-expanded={showSteps}
          className="flex items-center gap-1.5 rounded-full bg-white px-5 py-3 text-sm font-bold text-[var(--green)]">
          Cara pasang di TV Android / HP
          <ChevronRight size={15} className={`transition ${showSteps ? "rotate-90" : ""}`} />
        </button>
      </div>
      {installMsg && <p className="mt-3 text-sm font-semibold text-[var(--green)]">{installMsg}</p>}
      {showSteps && (
        <div className="mt-4 grid gap-3 text-sm leading-relaxed text-[var(--ink)] sm:grid-cols-2">
          <div className="rounded-3xl bg-white/80 p-4">
            <p className="font-bold text-[var(--green)]">TV Android / Android TV Box</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5">
              <li>Buka browser di TV (Chrome atau browser bawaan).</li>
              <li>Ketik tautan aplikasi BKMZ lalu tambahkan <span className="font-mono font-bold">{mzTvHash(m.id)}</span> di akhirnya, atau kirim tautannya ke TV lalu buka.</li>
              <li>Dashboard MZ langsung tampil penuh. Ketuk <b>Layar penuh</b> di dashboard agar memenuhi TV.</li>
              <li>Bila browser TV punya menu <b>Tambahkan ke layar utama</b>, pakai itu supaya dashboard bisa dibuka dari home TV seperti aplikasi.</li>
              <li>Matikan screen saver / mode tidur TV agar layar jadwal tidak padam saat majelis berjalan.</li>
            </ol>
          </div>
          <div className="rounded-3xl bg-white/80 p-4">
            <p className="font-bold text-[var(--green)]">HP (PWA / layar utama)</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5">
              <li>Buka tautan aplikasi BKMZ + <span className="font-mono font-bold">{mzTvHash(m.id)}</span> di Chrome (Android) atau Safari (iPhone), bukan di dalam aplikasi Meta AI.</li>
              <li>Android: menu ⋮ → <b>Instal aplikasi</b> atau <b>Tambahkan ke layar utama</b>. iPhone: tombol Bagikan → <b>Tambahkan ke Layar Utama</b>.</li>
              <li>Ikon dashboard muncul di layar utama dan membukanya langsung ke layar TV MZ ini.</li>
              <li>Di dalam bingkai Meta AI tombol instal memang tidak disediakan browser, jadi langkah ini dilakukan setelah tautan dibuka di browser HP/TV.</li>
            </ol>
          </div>
        </div>
      )}
    </section>
  );
}

const inputCls = "w-full rounded-2xl border border-[var(--line)] bg-white/80 px-4 py-3 text-sm text-[var(--ink)] placeholder:text-[var(--muted)]";
const labelCls = "block text-xs font-bold uppercase tracking-wide text-[var(--muted)] mb-1.5";

export default function App() {
  const [view, setView] = useState<View>(() => parseRoute().view);
  const [session, setSession] = useState<Session>({ signedIn: false, isOwner: false });
  const [majelis, setMajelis] = useState<Majelis[]>([]);
  const [sebaran, setSebaran] = useState<Sebaran[]>([]);
  const [agenda, setAgenda] = useState<Agenda[]>([]);
  const [ndy, setNdy] = useState<Ndy[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(() => parseRoute().id);
  const [now, setNow] = useState(new Date());
  const [remotePrayer, setRemotePrayer] = useState<PrayerSchedule | null>(null);
  const [jadwalTab, setJadwalTab] = useState<JadwalTab>("wirid");

  const load = useCallback(async () => {
    setLoading(true); setLoadError("");
    try {
      const [s, m, a, n, sb] = await Promise.all([
        client.getSession(), client.listMajelis(), client.listAgenda(), client.listNdy(),
        client.listSebaran().catch(() => [] as Sebaran[]),
      ]);
      setSession(s); setMajelis(m); setAgenda(a); setNdy(n); setSebaran(sb);
    } catch (e) { setLoadError(errMsg(e)); }
    finally { setLoading(false); }
  }, []);
  const loadStarted = useRef(false);
  useEffect(() => {
    if (loadStarted.current) return;
    loadStarted.current = true;
    void load();
  }, [load]);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  /* Pemutar murotal tinggal di App, bukan di halaman Al-Qur'an, jadi
     pindah halaman (Beranda, Jadwal, dst.) tidak mematikan murotal. */
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [nowPlaying, setNowPlaying] = useState<{ src: string; title: string } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioPos, setAudioPos] = useState(0);
  const [audioDur, setAudioDur] = useState(0);
  const [audioError, setAudioError] = useState("");
  const playAudio = useCallback((src: string, title: string) => {
    const el = audioRef.current;
    if (!el) return;
    if (nowPlaying?.src === src) {
      if (el.paused) void el.play().catch(() => setAudioError("Murotal tidak dapat diputar di sini."));
      else el.pause();
      return;
    }
    setAudioError("");
    setNowPlaying({ src, title });
    el.src = src;
    void el.play().catch(() => {
      setIsPlaying(false);
      setAudioError("Murotal tidak dapat diputar di sini. Buka sumbernya di EQuran.id.");
    });
  }, [nowPlaying]);
  const stopAudio = useCallback(() => {
    const el = audioRef.current;
    if (el) { el.pause(); el.removeAttribute("src"); el.load(); }
    setNowPlaying(null); setIsPlaying(false); setAudioPos(0); setAudioDur(0);
  }, []);
  const fmtClock = (s: number) =>
    Number.isFinite(s) && s > 0
      ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}` : "0:00";

  /* Pertama dibuka: deteksi lokasi agar jadwal shalat mengikuti daerah
     pengguna, bukan selalu perkiraan Depok/Jakarta. GPS hanya dicoba bila
     bingkai mengizinkan; bila diblokir, dipakai titik MZ milik pengguna
     sendiri bila ada, dan pencarian kota tetap tersedia di menu Jadwal. */
  const autoLocated = useRef(false);
  useEffect(() => {
    if (autoLocated.current || loading) return;
    autoLocated.current = true;
    const applyCoords = (lat: number, lng: number) => {
      client.getPrayerByCoords({ lat, lng, date: todayLocal() })
        .then((s) => setRemotePrayer((cur) => cur ?? s))
        .catch(() => {});
    };
    if (geolocationAllowedByFrame() && "geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => applyCoords(pos.coords.latitude, pos.coords.longitude),
        () => {
          const mine = majelis.find((m) => m.mine && hasCoords(m));
          if (mine) applyCoords(mine.latitude!, mine.longitude!);
        },
        { timeout: 10000, maximumAge: 600000 },
      );
    } else {
      const mine = majelis.find((m) => m.mine && hasCoords(m));
      if (mine) applyCoords(mine.latitude!, mine.longitude!);
    }
  }, [loading, majelis]);

  /* Navigasi lewat hash agar tiap halaman — terutama dashboard TV tiap MZ —
     punya tautan sendiri yang bisa dibuka langsung dan dipasang di TV/HP. */
  useEffect(() => {
    const onHash = () => {
      const route = parseRoute();
      setView(route.view);
      if (route.id !== null) setSelectedId(route.id);
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const go = (v: View) => {
    const hash = v === "intro" ? "#/" : `#/${v}`;
    if (window.location.hash !== hash) window.location.hash = hash;
    else { setView(v); window.scrollTo({ top: 0 }); }
  };
  const openMz = (id: number) => {
    setSelectedId(id);
    if (window.location.hash !== mzHash(id)) window.location.hash = mzHash(id);
    else { setView("mz"); window.scrollTo({ top: 0 }); }
  };
  const selected = majelis.find((m) => m.id === selectedId) ?? null;
  const prayers = useMemo(() => prayerTimes(now), [now]);
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const estimateNext = prayers.find((p) => p.name !== "Terbit" && p.mins > nowMins) ?? prayers[0];
  const remoteNext = remotePrayer
    ? remotePrayer.times.find(
        (t) => !["Imsak", "Terbit", "Duha"].includes(t.name) && minsOf(t.time) > nowMins)
      ?? remotePrayer.times.find((t) => t.name === "Subuh")
    : undefined;
  const nextPrayer = remoteNext
    ? { name: remoteNext.name, label: remoteNext.time }
    : { name: estimateNext.name, label: estimateNext.label };

  const nav: { v: View; label: string; icon: typeof Home }[] = [
    { v: "home", label: "Beranda", icon: Home },
    { v: "quran", label: "Al-Qur'an", icon: BookOpen },
    { v: "sebaran", label: "Sebaran MZ", icon: MapPin },
    { v: "jadwal", label: "Jadwal", icon: CalendarDays },
    { v: "profil", label: "Profil MZ", icon: User },
  ];

  return (
    <div
      data-safe-area-inset-root
      className="min-h-screen overflow-x-clip bg-[var(--cream)]"
      style={{ boxSizing: "border-box", paddingTop: "var(--safe-area-inset-top)" }}
    >
      {view === "tv" ? (
        selected ? (
          <MzTvBoard m={selected} go={go} remotePrayer={remotePrayer} agenda={agenda} autoTv />
        ) : (
          <div className="mx-auto flex min-h-[calc(100dvh-var(--safe-area-inset-top))] w-full max-w-2xl items-center px-4">
            <div className="w-full rounded-[2rem] bg-[var(--surface)] p-8 text-center shadow-sm">
              <LogoMark />
              <h1 className="font-display mt-3 text-2xl font-bold text-[var(--green)]">Dashboard TV Majelis Zikir</h1>
              <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
                {loading
                  ? "Memuat dashboard MZ…"
                  : loadError || "MZ pada tautan ini belum terdaftar atau sudah dihapus. Periksa nomor MZ di akhir tautan, misalnya #/mz/3/tv."}
              </p>
              {!loading && (
                <button onClick={() => go("sebaran")} className="mt-5 rounded-full bg-[var(--green)] px-5 py-2.5 text-sm font-bold text-white">
                  Lihat sebaran MZ
                </button>
              )}
            </div>
          </div>
        )
      ) : view === "intro" ? (
        <Intro onStart={() => go("home")} onPrayer={() => { setJadwalTab("shalat"); go("jadwal"); }} />
      ) : (
        <>
          <header
            data-safe-area-sticky-top
            className="sticky z-30 border-b border-[var(--line)] bg-[var(--cream)]/95 backdrop-blur"
            style={{ top: "var(--safe-area-inset-top)" }}
          >
            <div className="mx-auto flex w-full max-w-[120rem] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-6 lg:gap-x-8 lg:px-10 lg:py-4">
              <button onClick={() => go("intro")} className="flex min-w-0 items-center gap-2.5 text-left">
                <LogoMark />
                <span className="min-w-0">
                  <span className="font-display block truncate text-lg font-bold leading-none text-[var(--green)] sm:text-xl lg:text-[1.7rem]">BKMZ Jakarta</span>
                  <span className="block truncate text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)] sm:text-[11px] lg:mt-1 lg:text-xs">Yayasan Abdul Khalik Fajduani</span>
                </span>
              </button>
              <nav className="ml-auto hidden items-center gap-1 lg:flex" aria-label="Menu utama">
                {nav.map((n) => (
                  <button
                    key={n.v}
                    onClick={() => go(n.v)}
                    className={`rounded-full px-4 py-2 text-sm font-bold transition lg:px-5 lg:py-2.5 lg:text-base ${
                      view === n.v || (view === "mz" && n.v === "sebaran")
                        ? "bg-[var(--green)] text-white"
                        : "text-[var(--green)] hover:bg-[var(--green-soft)]"
                    }`}
                  >
                    {n.label}
                  </button>
                ))}
              </nav>
              <span className="ml-auto shrink-0 rounded-full bg-[var(--gold-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--green)] sm:px-3 sm:py-1.5 sm:text-xs lg:ml-0 lg:px-4 lg:py-2 lg:text-sm">
                {nextPrayer.name} {nextPrayer.label}
              </span>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[120rem] px-4 pb-28 pt-5 sm:px-6 lg:px-10 lg:pb-14 lg:pt-9 2xl:px-14">
            {loadError && (
              <div className="mb-5 flex flex-wrap items-center gap-3 rounded-3xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{loadError}</span>
                <button onClick={() => void load()} className="rounded-full bg-red-700 px-4 py-2 font-bold text-white">Coba lagi</button>
              </div>
            )}
            {view === "home" && (
              <HomeView
                go={go} ndy={ndy} setNdy={setNdy} isOwner={session.isOwner}
                majelis={majelis} agenda={agenda} loading={loading}
                prayers={prayers} nextName={nextPrayer.name} remotePrayer={remotePrayer}
                openMz={openMz}
              />
            )}
            {view === "quran" && (
              <QuranView playAudio={playAudio} nowPlayingSrc={nowPlaying?.src ?? ""}
                isPlaying={isPlaying} audioError={audioError} />
            )}
            {view === "sebaran" && (
              <SebaranView majelis={majelis} loading={loading} go={go}
                openMz={openMz} sebaran={sebaran} setSebaran={setSebaran}
                isOwner={session.isOwner} />
            )}
            {view === "jadwal" && (
              <JadwalView key={jadwalTab} initialTab={jadwalTab} majelis={majelis} agenda={agenda} setAgenda={setAgenda}
                isOwner={session.isOwner} prayers={prayers} nextName={nextPrayer.name}
                remotePrayer={remotePrayer} setRemotePrayer={setRemotePrayer}
                openMz={openMz} />
            )}
            {view === "profil" && (
              <ProfilView session={session} majelis={majelis} setMajelis={setMajelis}
                openMz={openMz} />
            )}
            {view === "mz" && (
              selected ? (
                <Microweb m={selected} back={() => go("sebaran")} go={go}
                  remotePrayer={remotePrayer} agenda={agenda} />
              ) : (
                <div className="rounded-3xl bg-[var(--surface)] p-8 text-center">
                  <p className="text-sm text-[var(--muted)]">Mikroweb MZ ini belum tersedia.</p>
                  <button onClick={() => go("sebaran")} className="mt-4 rounded-full bg-[var(--green)] px-5 py-2.5 text-sm font-bold text-white">Lihat sebaran MZ</button>
                </div>
              )
            )}
            <footer className="mt-14 border-t border-[var(--line)] pt-6 text-center text-xs leading-relaxed text-[var(--muted)]">
              <div className="flex justify-center"><LogoMark /></div>
              <p className="font-display mt-2 text-base font-bold text-[var(--green)]">YAYASAN ABDUL KHALIK FAJDUANI — BKMZ Jakarta</p>
              <p className="italic">Membangun Generasi Bersyukur, Berilmu, dan Bermanfaat</p>
              <p>{ADDRESS}</p>
              <p>
                Telp +62 817-7542-7966 · bkmz.dki@gmail.com ·{" "}
                <a href="https://bkmz.my.id" target="_blank" rel="noopener" className="font-bold text-[var(--green2)]">
                  BKMZ Jakarta - YAYASAN ABDUL KHALIK FAJDUANI
                </a>
              </p>
            </footer>
          </main>

          <nav
            className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--line)] bg-[var(--surface)]/97 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
            aria-label="Menu bawah"
          >
            <div className="grid grid-cols-5">
              {nav.map((n) => {
                const Icon = n.icon;
                const active = view === n.v || (view === "mz" && n.v === "sebaran");
                return (
                  <button key={n.v} onClick={() => go(n.v)}
                    className={`flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-bold ${active ? "text-[var(--green)]" : "text-[var(--muted)]"}`}>
                    <span className={`grid h-8 w-12 place-items-center rounded-full ${active ? "bg-[var(--green-soft)]" : ""}`}>
                      <Icon size={19} />
                    </span>
                    {n.label}
                  </button>
                );
              })}
            </div>
          </nav>
        </>
      )}

      {/* Murotal: elemen audio tunggal di tingkat App — tetap bunyi
          walau pindah halaman, berhenti hanya bila dijeda/ditutup. */}
      <audio
        ref={audioRef}
        preload="none"
        className="hidden"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => { setIsPlaying(false); setAudioPos(0); }}
        onTimeUpdate={(e) => setAudioPos(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setAudioDur(e.currentTarget.duration)}
        onError={() => {
          if (nowPlaying) setAudioError("Murotal tidak dapat diputar di sini. Buka sumbernya di EQuran.id.");
          setIsPlaying(false);
        }}
      />
      {nowPlaying && view !== "tv" && (
        <div className="fixed inset-x-3 bottom-[5.5rem] z-40 rounded-[1.6rem] bg-[var(--green)] p-4 text-white shadow-2xl sm:left-auto sm:right-5 sm:w-96 lg:bottom-6"
          role="region" aria-label="Pemutar murotal">
          <div className="flex items-center gap-3">
            <button
              onClick={() => playAudio(nowPlaying.src, nowPlaying.title)}
              aria-label={isPlaying ? "Jeda murotal" : "Putar murotal"}
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[var(--gold-soft)] text-[var(--green)]">
              {isPlaying ? <Pause size={20} /> : <Play size={20} />}
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{nowPlaying.title}</p>
              <p className="text-xs text-white/80">
                {audioError || `${fmtClock(audioPos)} / ${fmtClock(audioDur)} · tetap bunyi saat pindah halaman`}
              </p>
            </div>
            <button onClick={stopAudio} aria-label="Tutup pemutar murotal"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15">
              <X size={16} />
            </button>
          </div>
          <input
            type="range" min={0} max={audioDur || 0} step={1} value={Math.min(audioPos, audioDur || 0)}
            aria-label="Posisi murotal"
            onChange={(e) => {
              const t = Number(e.target.value);
              if (audioRef.current) audioRef.current.currentTime = t;
              setAudioPos(t);
            }}
            className="mt-3 w-full accent-[var(--gold-soft)]"
          />
        </div>
      )}
    </div>
  );
}

/* ================= INTRO ================= */
function Intro({ onStart, onPrayer }: { onStart: () => void; onPrayer: () => void }) {
  return (
    <section className="pattern relative mx-auto flex min-h-[calc(100dvh-var(--safe-area-inset-top))] w-full max-w-[120rem] flex-col items-center px-4 pb-10 pt-4 text-center sm:px-6 lg:px-10">
      <LogoMark size="lg" />
      <p className="mt-3 text-xs font-bold uppercase tracking-[0.22em] text-[var(--gold)]">
        Yayasan Abdul Khalik Fajduani
      </p>
      <h1 className="font-display mt-1 text-[clamp(3rem,12vw,6.8rem)] font-bold leading-none text-[var(--green)]">
        BKMZ <span className="italic text-[var(--gold)]">Jakarta</span>
      </h1>
      <p className="font-display mt-2 text-lg italic text-[var(--ink)] sm:text-2xl">
        Membangun Generasi Bersyukur, Berilmu, dan Bermanfaat
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        <a
          href="https://bkmz.my.id"
          target="_blank"
          rel="noopener"
          className="rounded-full border border-[var(--gold)] bg-[var(--surface)]/80 px-4 py-1.5 text-xs font-bold text-[var(--green)] [overflow-wrap:anywhere]"
        >
          BKMZ Jakarta - YAYASAN ABDUL KHALIK FAJDUANI · bkmz.my.id
        </a>
        <a
          href="https://equran.id"
          target="_blank"
          rel="noopener"
          className="rounded-full border border-[var(--gold)] bg-[var(--surface)]/80 px-4 py-1.5 text-xs font-bold text-[var(--green)] [overflow-wrap:anywhere]"
        >
          EQuran.id - Al Quran Digital Bahasa Indonesia
        </a>
        <a
          href="https://equran.id/tv-masjid"
          target="_blank"
          rel="noopener"
          className="rounded-full border border-[var(--gold)] bg-[var(--surface)]/80 px-4 py-1.5 text-xs font-bold text-[var(--green)] [overflow-wrap:anywhere]"
        >
          TV Masjid: Layar Jadwal Shalat Gratis untuk Masjid
        </a>
      </div>
      <div className="relative mt-2 w-full max-w-3xl">
        <div aria-hidden="true" className="arch-bg absolute inset-x-[16%] bottom-8 top-4 rounded-t-full" />
        <img
          src={mosqueImg}
          alt="Masjid hijau berkubah emas tanpa latar"
          className="popout relative mx-auto w-full max-w-xl object-contain lg:max-w-3xl"
        />
      </div>
      <div className="-mt-3 max-w-xl">
        <p className="font-arabic text-2xl leading-relaxed text-[var(--green)]" dir="rtl" lang="ar">
          فَاذْكُرُونِي أَذْكُرْكُمْ وَاشْكُرُوا لِي وَلَا تَكْفُرُونِ
        </p>
        <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">
          “Maka ingatlah kepada-Ku, Aku pun akan ingat kepadamu. Bersyukurlah kepada-Ku dan janganlah kamu ingkar kepada-Ku.” — QS. Al-Baqarah 2:152
        </p>
      </div>
      <div className="mt-7 flex w-full max-w-md flex-col gap-3">
        <button onClick={onStart} className="rounded-full bg-[var(--green)] px-6 py-4 text-base font-bold text-white shadow-lg shadow-[var(--green)]/25 transition hover:bg-[var(--green2)]">
          Mulai
        </button>
        <button onClick={onPrayer} className="rounded-full border border-[var(--line)] bg-[var(--surface)] px-6 py-4 text-base font-bold text-[var(--green)]">
          Jadwal Shalat &amp; Wirid
        </button>
      </div>
      <p className="mt-6 max-w-xl text-xs leading-relaxed text-[var(--muted)]">
        {ADDRESS} · Telp +62 817-7542-7966 · bkmz.dki@gmail.com
      </p>
    </section>
  );
}

/* ================= BERANDA ================= */
function HomeView(props: {
  go: (v: View) => void; ndy: Ndy[]; setNdy: (n: Ndy[]) => void; isOwner: boolean;
  majelis: Majelis[]; agenda: Agenda[]; loading: boolean;
  prayers: ReturnType<typeof prayerTimes>; nextName: string;
  remotePrayer: PrayerSchedule | null; openMz: (id: number) => void;
}) {
  const { go, ndy, majelis, agenda, prayers, nextName } = props;
  const [openNdy, setOpenNdy] = useState<number | null>(1);
  const [editNdy, setEditNdy] = useState<Ndy | null>(null);
  const [ndyMsg, setNdyMsg] = useState("");
  const todayName = DAYS[(new Date().getDay() + 6) % 7];
  const wiridToday = majelis.filter((m) => m.wiridDays.includes(todayName));

  const shortcuts = [
    { label: "Al-Qur'an & Doa", icon: BookOpen, v: "quran" as View },
    { label: "Sebaran MZ", icon: MapPin, v: "sebaran" as View },
    { label: "Jadwal Wirid", icon: MoonStar, v: "jadwal" as View },
    { label: "Itikaf", icon: Moon, v: "jadwal" as View },
    { label: "Pelatihan", icon: GraduationCap, v: "jadwal" as View },
    { label: "Profil & Mikroweb MZ", icon: Users, v: "profil" as View },
  ];

  const saveNdy = async () => {
    if (!editNdy) return;
    try {
      const saved = await client.updateNdy({ id: editNdy.id, title: editNdy.title, body: editNdy.body });
      props.setNdy(ndy.map((n) => (n.id === saved.id ? saved : n)));
      setEditNdy(null); setNdyMsg("7 NDY tersimpan.");
    } catch (e) { setNdyMsg(errMsg(e)); }
  };

  return (
    <div>
      <p className="text-sm font-bold uppercase tracking-wide text-[var(--gold)]">Yayasan Abdul Khalik Fajduani · BKMZ Jakarta</p>
      <h1 className="font-display mt-1 text-[clamp(1.9rem,6vw,3.9rem)] font-bold leading-tight text-[var(--green)]">
        Assalamu&apos;alaikum
      </h1>
      <p className="font-display mt-1 text-base italic text-[var(--muted)]">
        Membangun Generasi Bersyukur, Berilmu, dan Bermanfaat
      </p>
      <div className="mt-4 flex flex-wrap gap-2 text-xs font-bold text-[var(--green)]">
        {["7 Nilai Dasar", "7 Wilayah", "20+ Pelatihan", "1000+ Peserta"].map((s) => (
          <span key={s} className="rounded-full bg-[var(--gold-soft)] px-3.5 py-1.5">{s}</span>
        ))}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-5">
        <section className="pattern relative overflow-hidden rounded-[2rem] bg-[var(--green)] p-6 text-white sm:p-8 lg:col-span-3">
          <p className="text-xs font-bold uppercase tracking-widest text-[var(--gold-soft)]">Ayat hari ini</p>
          <p className="font-arabic mt-4 text-3xl leading-relaxed lg:text-[2.6rem]" dir="rtl" lang="ar">
            وَوَجَدَكَ ضَالًّا فَهَدَىٰ
          </p>
          <p className="font-display mt-3 text-xl italic leading-relaxed sm:text-2xl lg:text-[1.8rem]">
            “Dan Dia mendapatimu sebagai seorang yang bingung, lalu Dia memberikan petunjuk.”
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <span className="text-sm font-bold text-[var(--gold-soft)]">QS. Ad-Duha 93:7</span>
            <button onClick={() => go("quran")} className="rounded-full bg-[var(--gold-soft)] px-4 py-2 text-sm font-bold text-[var(--green)]">
              Baca Al-Qur&apos;an
            </button>
          </div>
        </section>

        <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm lg:col-span-2" aria-label="Jadwal shalat hari ini">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-xl font-bold text-[var(--green)]">Shalat hari ini</h2>
            <span className="text-right text-xs font-bold text-[var(--muted)] [overflow-wrap:anywhere]">
              {props.remotePrayer ? props.remotePrayer.lokasi : "Depok · perkiraan"}
            </span>
          </div>
          <ul className="mt-4 space-y-1">
            {(props.remotePrayer
              ? props.remotePrayer.times
                  .filter((t) => !["Imsak", "Terbit", "Duha"].includes(t.name))
                  .map((t) => ({ name: t.name, label: t.time }))
              : prayers.filter((p) => p.name !== "Terbit").map((p) => ({ name: p.name, label: p.label }))
            ).map((p) => (
              <li key={p.name}
                className={`flex items-center justify-between rounded-2xl px-4 py-2.5 text-sm ${p.name === nextName ? "bg-[var(--green)] font-bold text-white" : "bg-[var(--cream)]"}`}>
                <span className="flex items-center gap-2"><Clock size={16} />{p.name}</span>
                <span>{p.label}</span>
              </li>
            ))}
          </ul>
          <button onClick={() => go("jadwal")} className="mt-4 flex items-center gap-1 text-sm font-bold text-[var(--green2)]">
            {props.remotePrayer ? "Jadwal lengkap" : "Pilih kota & jadwal lengkap"} <ChevronRight size={16} />
          </button>
        </section>
      </div>

      <h2 className="font-display mt-9 text-2xl font-bold text-[var(--green)]">Akses cepat</h2>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {shortcuts.map((s) => (
          <button key={s.label} onClick={() => go(s.v)}
            className="flex flex-col items-center gap-2.5 rounded-[1.6rem] bg-[var(--surface)] px-3 py-5 text-center shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-[var(--gold-soft)] text-[var(--green)]">
              <s.icon size={22} />
            </span>
            <span className="text-sm font-bold leading-tight text-[var(--ink)]">{s.label}</span>
          </button>
        ))}
      </div>

      <div className="mt-10 grid items-start gap-5 lg:grid-cols-5">
        <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm sm:p-8 lg:col-span-3" aria-label="7 NDY">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-2xl font-bold text-[var(--green)]">7 NDY — Nilai Dasar Yayasan</h2>
            <span className="text-xs font-semibold text-[var(--muted)]">Sumber: bkmz.my.id · ketuk untuk membuka</span>
          </div>
          {ndyMsg && <p className="mt-3 rounded-2xl bg-[var(--green-soft)] px-4 py-2.5 text-sm font-semibold text-[var(--green)]">{ndyMsg}</p>}
          <ol className="mt-5 space-y-2.5">
            {(ndy.length
              ? ndy.map((n) => (n.title === `NDY ${n.id}` ? OFFICIAL_NDY[n.id - 1] : n))
              : OFFICIAL_NDY
            ).map((n) => (
              <li key={n.id} className="overflow-hidden rounded-3xl border border-[var(--line)] bg-[var(--cream)]/60">
                <div className="flex items-center gap-3 px-4 py-3">
                  <span className="font-display grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--green)] text-lg font-bold text-[var(--gold-soft)]">{n.id}</span>
                  <button className="min-w-0 flex-1 text-left" onClick={() => setOpenNdy(openNdy === n.id ? null : n.id)}>
                    <span className="block font-bold leading-snug text-[var(--ink)] [overflow-wrap:anywhere]">{n.title}</span>
                  </button>
                  {props.isOwner && (
                    <button aria-label={`Ubah ${n.title}`} onClick={() => setEditNdy({ ...n })}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-[var(--green)]">
                      <Pencil size={16} />
                    </button>
                  )}
                  <ChevronRight size={18} className={`shrink-0 text-[var(--muted)] transition ${openNdy === n.id ? "rotate-90" : ""}`} />
                </div>
                {openNdy === n.id && (
                  <p className="whitespace-pre-wrap px-4 pb-4 pl-[4.25rem] text-sm leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]">
                    {n.body || "Isi NDY ini disiapkan oleh pengurus BKMZ."}
                  </p>
                )}
              </li>
            ))}
          </ol>
          {editNdy && (
            <div className="mt-5 rounded-3xl border border-[var(--gold)] bg-[var(--gold-soft)]/40 p-5">
              <h3 className="font-bold text-[var(--green)]">Ubah NDY {editNdy.id}</h3>
              <label className={`${labelCls} mt-4`}>Judul</label>
              <input className={inputCls} value={editNdy.title} maxLength={120}
                onChange={(e) => setEditNdy({ ...editNdy, title: e.target.value })} />
              <label className={`${labelCls} mt-4`}>Isi</label>
              <textarea className={inputCls} rows={4} value={editNdy.body} maxLength={600}
                onChange={(e) => setEditNdy({ ...editNdy, body: e.target.value })} />
              <div className="mt-4 flex flex-wrap gap-2">
                <button onClick={() => void saveNdy()} className="rounded-full bg-[var(--green)] px-5 py-2.5 text-sm font-bold text-white">Simpan</button>
                <button onClick={() => setEditNdy(null)} className="rounded-full bg-white px-5 py-2.5 text-sm font-bold text-[var(--green)]">Batal</button>
              </div>
            </div>
          )}
        </section>

        <div className="space-y-5 lg:col-span-2">
          <section className="rounded-[2rem] bg-[var(--surface)] shadow-sm">
            <div className="relative flex justify-center">
              <div aria-hidden="true" className="arch-bg absolute left-1/2 top-3 h-44 w-44 -translate-x-1/2 rounded-full" />
              <img src={lenteraImg} alt="Lentera emas dan tasbih tanpa latar" className="popout floaty relative -mt-8 h-56 w-auto object-contain" />
            </div>
            <div className="p-6 pt-1">
              <h2 className="font-display text-xl font-bold text-[var(--green)]">Wirid {todayName} ini</h2>
              {props.loading ? (
                <p className="mt-2 text-sm text-[var(--muted)]">Memuat jadwal…</p>
              ) : wiridToday.length ? (
                <ul className="mt-3 space-y-2">
                  {wiridToday.map((m) => (
                    <li key={m.id}>
                      <button onClick={() => props.openMz(m.id)} className="flex w-full items-center justify-between gap-3 rounded-2xl bg-[var(--cream)] px-4 py-3 text-left">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-bold">{m.name}</span>
                          <span className="block truncate text-xs text-[var(--muted)]">{m.region}</span>
                        </span>
                        <span className="shrink-0 text-xs font-bold text-[var(--green2)]">{m.wiridTime || "—"}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
                  Belum ada MZ yang mencantumkan wirid hari {todayName}. Lihat jadwal sepekan di menu Jadwal.
                </p>
              )}
              <button onClick={() => go("jadwal")} className="mt-4 flex items-center gap-1 text-sm font-bold text-[var(--green2)]">
                Jadwal wirid sepekan <ChevronRight size={16} />
              </button>
            </div>
          </section>

          <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm">
            <h2 className="font-display text-xl font-bold text-[var(--green)]">Itikaf &amp; pelatihan</h2>
            <p className="mt-1 text-xs font-semibold text-[var(--muted)]">Platform pelatihan AFAS (Alafaizin Alssakirin)</p>
            {agenda.length ? (
              <ul className="mt-3 space-y-3">
                {agenda.slice(0, 3).map((a) => (
                  <li key={a.id} className="rounded-2xl bg-[var(--cream)] px-4 py-3">
                    <span className="rounded-full bg-[var(--gold-soft)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[var(--green)]">
                      {a.kind === "itikaf" ? "Itikaf" : "Pelatihan"}
                    </span>
                    <p className="mt-1.5 text-sm font-bold [overflow-wrap:anywhere]">{a.title}</p>
                    <p className="text-xs text-[var(--muted)]">{a.date}{a.time ? ` · ${a.time}` : ""}{a.place ? ` · ${a.place}` : ""}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm leading-relaxed text-[var(--muted)]">
                Jadwal itikaf dan pelatihan berikutnya diumumkan pengurus BKMZ di sini.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/* ================= AL-QUR'AN & DOA (API EQuran.id) ================= */
const QARI: Record<string, string> = {
  "01": "Abdullah Al-Juhany",
  "02": "Abdul Muhsin Al-Qasim",
  "03": "Abdurrahman as-Sudais",
  "04": "Ibrahim Al-Dossari",
  "05": "Misyari Rasyid Al-Afasi",
};

function EquranCard() {
  return (
    <div className="mt-5 flex items-center gap-4 rounded-[1.8rem] bg-[var(--surface)] p-5 shadow-sm">
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[var(--gold-soft)] text-[var(--green)]">
        <Headphones size={22} />
      </span>
      <div className="min-w-0">
        <a
          href="https://equran.id"
          target="_blank"
          rel="noopener"
          className="font-display block text-lg font-bold leading-snug text-[var(--green)] [overflow-wrap:anywhere]"
        >
          EQuran.id - Al Quran Digital Bahasa Indonesia
        </a>
        <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">
          Sumber data halaman ini: 114 surat, terjemahan, tafsir, murotal, dan doa lengkap dari API EQuran.id.
        </p>
      </div>
    </div>
  );
}

function QuranView({ playAudio, nowPlayingSrc, isPlaying, audioError }: {
  playAudio: (src: string, title: string) => void;
  nowPlayingSrc: string; isPlaying: boolean; audioError: string;
}) {
  const [tab, setTab] = useState<"quran" | "doa">("quran");
  const [surahIdx, setSurahIdx] = useState(0);
  const [openDoa, setOpenDoa] = useState<number | null>(0);
  const surah = SURAHS[surahIdx];
  const [suratList, setSuratList] = useState<SuratMeta[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState(1);
  const [detail, setDetail] = useState<SuratDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [qari, setQari] = useState("05");
  const [audioMsg, setAudioMsg] = useState("");
  const [tafsir, setTafsir] = useState<TafsirItem[]>([]);
  const [tafsirLoading, setTafsirLoading] = useState(false);
  const [openTafsir, setOpenTafsir] = useState<number | null>(null);
  const [showDesc, setShowDesc] = useState(false);
  const [doaList, setDoaList] = useState<Doa[]>([]);
  const [doaLoading, setDoaLoading] = useState(false);
  const [doaError, setDoaError] = useState("");
  const [doaQ, setDoaQ] = useState("");
  const [grup, setGrup] = useState("");
  const [openDoaId, setOpenDoaId] = useState("");
  const [doaLimit, setDoaLimit] = useState(24);

  const loadDetail = useCallback(async (nomor: number) => {
    setSelected(nomor);
    setDetailLoading(true); setDetailError(""); setAudioMsg("");
    setTafsir([]); setOpenTafsir(null); setShowDesc(false);
    /* Murotal yang sedang bunyi sengaja TIDAK dimatikan saat ganti surat/halaman. */
    try { setDetail(await client.getSurat({ nomor })); }
    catch (e) { setDetail(null); setDetailError(errMsg(e)); }
    finally { setDetailLoading(false); }
  }, []);

  const loadList = useCallback(async () => {
    setListLoading(true); setListError("");
    try {
      const list = await client.listSurat();
      setSuratList(list);
      void loadDetail(1);
    } catch (e) { setListError(errMsg(e)); }
    finally { setListLoading(false); }
  }, [loadDetail]);
  const listStarted = useRef(false);
  useEffect(() => {
    if (listStarted.current) return;
    listStarted.current = true;
    void loadList();
  }, [loadList]);

  const loadDoa = useCallback(async () => {
    setDoaLoading(true); setDoaError("");
    try { setDoaList(await client.listDoa()); }
    catch (e) { setDoaError(errMsg(e)); }
    finally { setDoaLoading(false); }
  }, []);
  const doaStarted = useRef(false);
  useEffect(() => {
    if (tab !== "doa" || doaStarted.current) return;
    doaStarted.current = true;
    void loadDoa();
  }, [tab, loadDoa]);

  const toggleAyatAudio = (ayatNomor: number, audio: Record<string, string>) => {
    const url = audio[qari] ?? Object.values(audio)[0];
    if (!url) { setAudioMsg("Audio ayat ini belum tersedia."); return; }
    setAudioMsg("");
    playAudio(url, `${detail?.namaLatin ?? "Surat"} ayat ${ayatNomor} · ${QARI[qari] ?? "Murotal"}`);
  };
  const isAyatPlaying = (audio: Record<string, string>) => {
    const url = audio[qari] ?? Object.values(audio)[0];
    return !!url && url === nowPlayingSrc && isPlaying;
  };

  const toggleTafsir = async (ayatNomor: number) => {
    if (openTafsir === ayatNomor) { setOpenTafsir(null); return; }
    setOpenTafsir(ayatNomor);
    if (!tafsir.length && !tafsirLoading) {
      setTafsirLoading(true);
      try { setTafsir(await client.getTafsir({ nomor: selected })); }
      catch (e) { setAudioMsg(errMsg(e)); }
      finally { setTafsirLoading(false); }
    }
  };

  const filteredSurat = suratList.filter((s) =>
    `${s.nomor} ${s.namaLatin} ${s.arti}`.toLowerCase().includes(q.trim().toLowerCase()));
  const grups = useMemo(
    () => [...new Set(doaList.map((d) => d.grup).filter(Boolean))].sort(),
    [doaList]);
  const filteredDoa = doaList.filter((d) =>
    (!grup || d.grup === grup) &&
    `${d.nama} ${d.grup} ${d.tag.join(" ")}`.toLowerCase().includes(doaQ.trim().toLowerCase()));
  const fullAudio = detail ? detail.audioFull[qari] ?? Object.values(detail.audioFull)[0] : undefined;
  return (
    <div>
      <h1 className="font-display text-[clamp(1.9rem,6vw,3.9rem)] font-bold text-[var(--green)]">Al-Qur&apos;an &amp; Doa</h1>
      <div className="relative mt-2 grid items-center gap-2 sm:grid-cols-5">
        <div className="relative order-2 sm:order-1 sm:col-span-3">
          <p className="font-arabic text-3xl leading-relaxed text-[var(--green)]" dir="rtl" lang="ar">أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ</p>
          <p className="mt-2 max-w-md text-[15px] leading-relaxed text-[var(--muted)]">
            “Ingatlah, hanya dengan mengingat Allah hati menjadi tenteram.” — QS. Ar-Ra&apos;d 13:28
          </p>
          <EquranCard />
        </div>
        <div className="relative order-1 sm:order-2 sm:col-span-2">
          <div aria-hidden="true" className="arch-bg absolute left-1/2 top-1/2 h-56 w-56 -translate-x-1/2 -translate-y-1/2 rounded-full" />
          <img
            src={quranImg}
            alt="Al-Qur'an terbuka di atas rehal kayu dengan tasbih hijau, tanpa latar"
            className="popout relative mx-auto w-full max-w-sm object-contain sm:-my-4 sm:max-w-none"
          />
        </div>
      </div>

      <div className="mt-6 flex gap-2" role="tablist" aria-label="Pilih konten">
        {([["quran", "Al-Qur'an 114 Surat"], ["doa", "Doa-doa Lengkap"]] as const).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`rounded-full px-5 py-2.5 text-sm font-bold ${tab === k ? "bg-[var(--green)] text-white" : "bg-[var(--surface)] text-[var(--green)]"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "quran" ? (
        listLoading && !suratList.length ? (
          <p className="mt-6 rounded-3xl bg-[var(--surface)] px-6 py-10 text-center text-sm text-[var(--muted)]">
            Memuat 114 surat dari EQuran.id…
          </p>
        ) : !suratList.length ? (
          <div className="mt-5">
            <div className="flex flex-wrap items-center gap-3 rounded-3xl border border-[var(--gold)] bg-[var(--gold-soft)]/40 px-5 py-4 text-sm text-[var(--ink)]">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {listError || "API EQuran.id belum terjangkau."} Sementara ini ditampilkan surat pilihan yang tersimpan di aplikasi.
              </span>
              <button onClick={() => void loadList()} className="flex items-center gap-1.5 rounded-full bg-[var(--green)] px-4 py-2 font-bold text-white">
                <RefreshCw size={15} /> Coba lagi
              </button>
            </div>
            <div className="mt-5 grid items-start gap-5 lg:grid-cols-4">
              <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
                {SURAHS.map((s, i) => (
                  <button key={s.name} onClick={() => setSurahIdx(i)}
                    className={`shrink-0 rounded-3xl px-5 py-4 text-left ${i === surahIdx ? "bg-[var(--green)] text-white" : "bg-[var(--surface)] text-[var(--ink)]"}`}>
                    <span className="font-display block text-lg font-bold">{s.name}</span>
                    <span className={`block text-xs ${i === surahIdx ? "text-white/75" : "text-[var(--muted)]"}`}>{s.ref}</span>
                  </button>
                ))}
              </div>
              <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm sm:p-8 lg:col-span-3" aria-label={surah.name}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--line)] pb-4">
                  <h2 className="font-display text-3xl font-bold text-[var(--green)]">{surah.name}</h2>
                  <span className="text-sm font-semibold text-[var(--muted)]">{surah.ref}</span>
                </div>
                <ol className="divide-y divide-[var(--line)]/70">
                  {surah.verses.map((v, i) => (
                    <li key={i} className="py-5">
                      <p className="font-arabic text-right text-[1.7rem] leading-[2.2]" dir="rtl" lang="ar">
                        {v.ar} <span className="text-[var(--gold)]">﴿{i + 1}﴾</span>
                      </p>
                      <p className="mt-2 text-[15px] leading-relaxed text-[var(--ink)]">
                        <span className="mr-2 font-bold text-[var(--gold)]">{i + 1}.</span>{v.id}
                      </p>
                    </li>
                  ))}
                </ol>
              </section>
            </div>
          </div>
        ) : (
          <div className="mt-5 grid min-w-0 items-start gap-5 lg:grid-cols-4">
            <div className="min-w-0 lg:sticky lg:top-[calc(var(--safe-area-inset-top)+5.5rem)]">
              <label className="flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-4 py-3">
                <Search size={18} className="shrink-0 text-[var(--muted)]" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari surat / arti / nomor…"
                  className="w-full min-w-0 bg-transparent text-sm" aria-label="Cari surat" />
              </label>
              <div className="mt-3 flex max-w-full gap-2 overflow-x-auto pb-1 lg:max-h-[62vh] lg:flex-col lg:overflow-y-auto lg:overflow-x-hidden lg:pr-1">
                {filteredSurat.map((s) => (
                  <button key={s.nomor} onClick={() => void loadDetail(s.nomor)}
                    className={`flex w-[76vw] max-w-[19rem] shrink-0 items-center gap-3 rounded-3xl px-4 py-3 text-left sm:w-72 lg:w-full lg:max-w-none ${s.nomor === selected ? "bg-[var(--green)] text-white" : "bg-[var(--surface)] text-[var(--ink)]"}`}>
                    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-bold ${s.nomor === selected ? "bg-white/15 text-[var(--gold-soft)]" : "bg-[var(--green-soft)] text-[var(--green)]"}`}>
                      {s.nomor}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="font-display block truncate text-base font-bold">{s.namaLatin}</span>
                      <span className={`block truncate text-xs ${s.nomor === selected ? "text-white/75" : "text-[var(--muted)]"}`}>
                        {s.arti} · {s.jumlahAyat} ayat · {s.tempatTurun}
                      </span>
                    </span>
                    <span className="font-arabic shrink-0 text-xl" dir="rtl" lang="ar">{s.nama}</span>
                  </button>
                ))}
                {!filteredSurat.length && (
                  <p className="rounded-3xl bg-[var(--surface)] px-5 py-6 text-sm text-[var(--muted)]">Tidak ada surat yang cocok.</p>
                )}
              </div>
            </div>

            <section className="min-w-0 max-w-full rounded-[2rem] bg-[var(--surface)] p-5 shadow-sm sm:p-8 lg:col-span-3"
              aria-label={detail ? detail.namaLatin : "Detail surat"}>
              {detailLoading ? (
                <p className="py-10 text-center text-sm text-[var(--muted)]">Memuat surat…</p>
              ) : detailError || !detail ? (
                <div className="py-8 text-center">
                  <p className="text-sm text-[var(--muted)] [overflow-wrap:anywhere]">{detailError || "Surat belum termuat."}</p>
                  <button onClick={() => void loadDetail(selected)} className="mt-4 rounded-full bg-[var(--green)] px-5 py-2.5 text-sm font-bold text-white">
                    Coba lagi
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--line)] pb-5">
                    <div className="min-w-0">
                      <h2 className="font-display text-3xl font-bold text-[var(--green)] [overflow-wrap:anywhere]">
                        {detail.nomor}. {detail.namaLatin}
                      </h2>
                      <p className="mt-1 text-sm font-semibold text-[var(--muted)]">
                        {detail.arti} · {detail.jumlahAyat} ayat · {detail.tempatTurun}
                      </p>
                    </div>
                    <p className="font-arabic text-4xl leading-none text-[var(--green)]" dir="rtl" lang="ar">{detail.nama}</p>
                  </div>

                  {detail.deskripsi && (
                    <div className="mt-4">
                      <p className={`max-w-full text-sm leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere] ${showDesc ? "" : "line-clamp-3"}`}>
                        {detail.deskripsi}
                      </p>
                      <button onClick={() => setShowDesc(!showDesc)} className="mt-1 text-sm font-bold text-[var(--green2)]">
                        {showDesc ? "Tutup keterangan surat" : "Baca keterangan surat"}
                      </button>
                    </div>
                  )}

                  <div className="mt-5 rounded-3xl bg-[var(--cream)] p-5">
                    <p className="flex items-center gap-2 font-bold text-[var(--green)]">
                      <Headphones size={18} className="text-[var(--gold)]" /> Murotal full surat
                    </p>
                    <label className={`${labelCls} mt-4`}>Qari</label>
                    <select className={inputCls} value={qari} onChange={(e) => setQari(e.target.value)}
                      aria-label="Pilih qari murotal">
                      {Object.entries(QARI).map(([k, name]) => (
                        <option key={k} value={k}>{name}</option>
                      ))}
                    </select>
                    {fullAudio ? (
                      <button
                        onClick={() => playAudio(fullAudio, `${detail.namaLatin} (full) · ${QARI[qari] ?? "Murotal"}`)}
                        className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-[var(--green)] px-5 py-3.5 text-sm font-bold text-white">
                        {fullAudio === nowPlayingSrc && isPlaying ? <Pause size={17} /> : <Play size={17} />}
                        {fullAudio === nowPlayingSrc && isPlaying ? "Jeda murotal" : `Putar ${detail.namaLatin} full`}
                      </button>
                    ) : (
                      <p className="mt-3 text-sm text-[var(--muted)]">Audio full surat ini belum tersedia.</p>
                    )}
                    <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
                      Audio murotal dari EQuran.id. Pemutarnya menempel di bawah layar dan
                      tetap bunyi walau pindah halaman. Tiap ayat di bawah juga bisa diputar sendiri-sendiri.
                    </p>
                  </div>
                  {(audioMsg || audioError) && (
                    <p className="mt-4 rounded-2xl bg-[var(--gold-soft)]/50 px-4 py-3 text-sm font-semibold text-[var(--ink)] [overflow-wrap:anywhere]">
                      {audioMsg || audioError}{" "}
                      <a href="https://equran.id" target="_blank" rel="noopener" className="font-bold text-[var(--green)]">
                        EQuran.id - Al Quran Digital Bahasa Indonesia
                      </a>
                    </p>
                  )}

                  <ol className="divide-y divide-[var(--line)]/70">
                    {detail.ayat.map((a) => {
                      const tafsirAyat = tafsir.find((t) => t.ayat === a.nomor);
                      const ayatPlaying = isAyatPlaying(a.audio);
                      return (
                        <li key={a.nomor} className="min-w-0 py-5">
                          <p className="font-arabic max-w-full text-right text-[1.55rem] leading-[2.15] sm:text-[1.7rem]" dir="rtl" lang="ar">
                            {a.arab} <span className="text-[var(--gold)]">﴿{a.nomor}﴾</span>
                          </p>
                          {a.latin && <p className="mt-2 text-sm italic leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">{a.latin}</p>}
                          <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]">
                            <span className="mr-2 font-bold text-[var(--gold)]">{a.nomor}.</span>{a.indonesia}
                          </p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button onClick={() => toggleAyatAudio(a.nomor, a.audio)}
                              className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-bold ${ayatPlaying ? "bg-[var(--green)] text-white" : "bg-[var(--green-soft)] text-[var(--green)]"}`}>
                              {ayatPlaying ? <Pause size={15} /> : <Play size={15} />}
                              {ayatPlaying ? "Jeda" : "Putar ayat"}
                            </button>
                            <button onClick={() => void toggleTafsir(a.nomor)}
                              className="flex items-center gap-1.5 rounded-full bg-[var(--cream)] px-4 py-2 text-sm font-bold text-[var(--green)]">
                              <BookOpen size={15} /> Tafsir
                              <ChevronRight size={15} className={`transition ${openTafsir === a.nomor ? "rotate-90" : ""}`} />
                            </button>
                          </div>
                          {openTafsir === a.nomor && (
                            <div className="mt-3 rounded-3xl bg-[var(--cream)] px-5 py-4">
                              {tafsirLoading ? (
                                <p className="text-sm text-[var(--muted)]">Memuat tafsir…</p>
                              ) : tafsirAyat ? (
                                <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]">{tafsirAyat.teks}</p>
                              ) : (
                                <p className="text-sm text-[var(--muted)]">Tafsir ayat ini belum tersedia.</p>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ol>

                  <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-[var(--line)] pt-5">
                    {detail.sebelumnya ? (
                      <button onClick={() => void loadDetail(detail.sebelumnya!)}
                        className="flex items-center gap-1.5 rounded-full bg-[var(--cream)] px-4 py-2.5 text-sm font-bold text-[var(--green)]">
                        <ArrowLeft size={15} /> Surat sebelumnya
                      </button>
                    ) : <span />}
                    {detail.selanjutnya && (
                      <button onClick={() => void loadDetail(detail.selanjutnya!)}
                        className="flex items-center gap-1.5 rounded-full bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white">
                        Surat selanjutnya <ChevronRight size={15} />
                      </button>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        )
      ) : (
        <div className="mt-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-4 py-3 sm:col-span-2">
              <Search size={18} className="shrink-0 text-[var(--muted)]" />
              <input value={doaQ} onChange={(e) => { setDoaQ(e.target.value); setDoaLimit(24); }}
                placeholder="Cari doa, misalnya: tidur, rezeki, orang tua…"
                className="w-full min-w-0 bg-transparent text-sm" aria-label="Cari doa" />
            </label>
            <select className={`${inputCls} !rounded-full`} value={grup}
              onChange={(e) => { setGrup(e.target.value); setDoaLimit(24); }} aria-label="Filter grup doa">
              <option value="">Semua grup doa</option>
              {grups.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </div>

          {doaLoading && !doaList.length ? (
            <p className="mt-6 rounded-3xl bg-[var(--surface)] px-6 py-10 text-center text-sm text-[var(--muted)]">
              Memuat doa lengkap dari EQuran.id…
            </p>
          ) : !doaList.length ? (
            <>
              <div className="mt-5 flex flex-wrap items-center gap-3 rounded-3xl border border-[var(--gold)] bg-[var(--gold-soft)]/40 px-5 py-4 text-sm text-[var(--ink)]">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {doaError || "API Doa EQuran.id belum terjangkau."} Sementara ini ditampilkan doa pilihan yang tersimpan di aplikasi.
                </span>
                <button onClick={() => void loadDoa()} className="flex items-center gap-1.5 rounded-full bg-[var(--green)] px-4 py-2 font-bold text-white">
                  <RefreshCw size={15} /> Coba lagi
                </button>
              </div>
              <div className="mt-5 grid items-start gap-3 sm:grid-cols-2">
                {DOAS.map((d, i) => (
                  <section key={d.title} className="rounded-[1.8rem] bg-[var(--surface)] p-6 shadow-sm">
                    <button className="flex w-full items-center justify-between gap-3 text-left" onClick={() => setOpenDoa(openDoa === i ? null : i)}>
                      <span className="flex items-center gap-2.5 font-bold text-[var(--green)]">
                        <Heart size={18} className="text-[var(--gold)]" />{d.title}
                      </span>
                      <ChevronRight size={18} className={`shrink-0 text-[var(--muted)] transition ${openDoa === i ? "rotate-90" : ""}`} />
                    </button>
                    {openDoa === i && (
                      <div className="mt-4">
                        <p className="font-arabic text-right text-2xl leading-[2.1]" dir="rtl" lang="ar">{d.ar}</p>
                        <p className="mt-3 text-sm leading-relaxed text-[var(--muted)]">{d.id}</p>
                      </div>
                    )}
                  </section>
                ))}
              </div>
            </>
          ) : (
            <>
              <p className="mt-4 text-sm font-semibold text-[var(--muted)]">
                {filteredDoa.length} doa{grup ? ` · grup ${grup}` : ""} dari API Doa EQuran.id
              </p>
              {filteredDoa.length ? (
                <div className="mt-3 grid items-start gap-3 sm:grid-cols-2">
                  {filteredDoa.slice(0, doaLimit).map((d) => (
                    <section key={d.id} className="rounded-[1.8rem] bg-[var(--surface)] p-6 shadow-sm">
                      <button className="flex w-full items-start justify-between gap-3 text-left"
                        onClick={() => setOpenDoaId(openDoaId === d.id ? "" : d.id)}>
                        <span className="min-w-0">
                          <span className="flex items-center gap-2.5 font-bold text-[var(--green)] [overflow-wrap:anywhere]">
                            <Heart size={18} className="shrink-0 text-[var(--gold)]" />{d.nama}
                          </span>
                          {d.grup && <span className="mt-1 block pl-7 text-xs font-semibold text-[var(--muted)]">{d.grup}</span>}
                        </span>
                        <ChevronRight size={18} className={`mt-1 shrink-0 text-[var(--muted)] transition ${openDoaId === d.id ? "rotate-90" : ""}`} />
                      </button>
                      {openDoaId === d.id && (
                        <div className="mt-4">
                          {d.arab && <p className="font-arabic text-right text-2xl leading-[2.1]" dir="rtl" lang="ar">{d.arab}</p>}
                          {d.latin && <p className="mt-3 text-sm italic leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">{d.latin}</p>}
                          {d.arti && <p className="mt-2 text-sm leading-relaxed text-[var(--ink)] [overflow-wrap:anywhere]">{d.arti}</p>}
                          {d.tentang && <p className="mt-3 text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">{d.tentang}</p>}
                          {d.tag.length > 0 && (
                            <p className="mt-3 flex flex-wrap gap-1.5">
                              {d.tag.map((t) => (
                                <span key={t} className="rounded-full bg-[var(--cream)] px-2.5 py-1 text-xs font-bold text-[var(--green)]">{t}</span>
                              ))}
                            </p>
                          )}
                        </div>
                      )}
                    </section>
                  ))}
                </div>
              ) : (
                <p className="mt-5 rounded-3xl bg-[var(--surface)] px-6 py-8 text-center text-sm text-[var(--muted)]">
                  Tidak ada doa yang cocok dengan pencarian.
                </p>
              )}
              {filteredDoa.length > doaLimit && (
                <button onClick={() => setDoaLimit(doaLimit + 24)}
                  className="mx-auto mt-6 block rounded-full bg-[var(--green)] px-6 py-3 text-sm font-bold text-white">
                  Tampilkan doa berikutnya
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ================= SEBARAN MZ ================= */
function SebaranView({ majelis, loading, go, openMz, sebaran, setSebaran, isOwner }: {
  majelis: Majelis[]; loading: boolean; go: (v: View) => void; openMz: (id: number) => void;
  sebaran: Sebaran[]; setSebaran: (s: Sebaran[]) => void; isOwner: boolean;
}) {
  const [q, setQ] = useState("");
  const [myPoint, setMyPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [pointInput, setPointInput] = useState("");
  const [nearMsg, setNearMsg] = useState("");
  const [editMode, setEditMode] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, { place: string; note: string }>>({});
  const [newRow, setNewRow] = useState({ place: "", note: "" });
  const [sebaranMsg, setSebaranMsg] = useState("");
  const [sebaranBusy, setSebaranBusy] = useState(0);
  const officialList: Sebaran[] = sebaran.length
    ? sebaran
    : SEBARAN.map((s, i) => ({ id: -(i + 1), place: s.place, note: s.note }));
  const saveRow = async (row: Sebaran) => {
    const draft = drafts[row.id] ?? { place: row.place, note: row.note };
    setSebaranBusy(row.id); setSebaranMsg("");
    try {
      const saved = await client.saveSebaran({
        id: row.id > 0 ? row.id : null, place: draft.place, note: draft.note,
      });
      setSebaran(row.id > 0
        ? sebaran.map((s) => (s.id === saved.id ? saved : s))
        : [...sebaran, saved]);
      setSebaranMsg(`"${saved.place}" tersimpan di database aplikasi dan langsung tampil untuk semua pengunjung.`);
    } catch (e) { setSebaranMsg(errMsg(e)); }
    finally { setSebaranBusy(0); }
  };
  const removeRow = async (row: Sebaran) => {
    if (row.id <= 0) return;
    setSebaranBusy(row.id); setSebaranMsg("");
    try {
      await client.deleteSebaran({ id: row.id });
      setSebaran(sebaran.filter((s) => s.id !== row.id));
      setSebaranMsg(`"${row.place}" dihapus dari daftar sebaran.`);
    } catch (e) { setSebaranMsg(errMsg(e)); }
    finally { setSebaranBusy(0); }
  };
  const addRow = async () => {
    setSebaranBusy(-1); setSebaranMsg("");
    try {
      const saved = await client.saveSebaran({ id: null, place: newRow.place, note: newRow.note });
      setSebaran([...sebaran, saved]);
      setNewRow({ place: "", note: "" });
      setSebaranMsg(`"${saved.place}" ditambahkan ke daftar sebaran.`);
    } catch (e) { setSebaranMsg(errMsg(e)); }
    finally { setSebaranBusy(0); }
  };
  const withDist = majelis.map((m) => ({
    m,
    km: myPoint && hasCoords(m)
      ? distanceKm(myPoint.lat, myPoint.lng, m.latitude!, m.longitude!)
      : null,
  }));
  const filtered = withDist
    .filter(({ m }) => `${m.name} ${m.region}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));
  const detectNearest = () => {
    if (!geolocationAllowedByFrame() || !("geolocation" in navigator)) {
      setNearMsg("GPS diblokir bingkai Meta AI di sini. Tempel titik koordinat Anda (dari Google Maps: tekan lama titik Anda, salin angkanya) lalu ketuk Urutkan terdekat.");
      return;
    }
    setNearMsg("Mendeteksi lokasi Anda…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setMyPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setNearMsg("MZ diurutkan dari yang terdekat dengan lokasi Anda. MZ tanpa titik koordinat tampil paling bawah.");
      },
      () => setNearMsg("Izin lokasi tidak diberikan. Tempel titik koordinat Anda secara manual di bawah."),
      { timeout: 12000, maximumAge: 300000 },
    );
  };
  const applyManualPoint = () => {
    const parts = pointInput.replace(/;/g, ",").split(",").map((s) => Number(s.trim()));
    if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))
      || Math.abs(parts[0]) > 90 || Math.abs(parts[1]) > 180) {
      setNearMsg("Format titik: lintang, bujur — contoh -6.4025, 106.7942");
      return;
    }
    setMyPoint({ lat: parts[0], lng: parts[1] });
    setNearMsg("MZ diurutkan dari yang terdekat dengan titik Anda.");
  };
  return (
    <div>
      <h1 className="font-display text-[clamp(1.9rem,6vw,3.9rem)] font-bold text-[var(--green)]">Sebaran Majelis Zikir</h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
        Majelis Zikir BKMZ Jakarta di bawah naungan Yayasan Abdul Khalik Fajduani, sebagaimana tercatat di
        bkmz.my.id. Setiap MZ yang sudah masuk dapat membuka mikroweb-nya sendiri di bawah.
      </p>
      {isOwner && (
        <div className="mt-5 rounded-[1.8rem] border border-[var(--gold)] bg-[var(--gold-soft)]/40 p-5">
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--ink)]">
              <b>Pengelola BKMZ:</b> daftar sebaran ini sekarang tersimpan di database
              aplikasi (pengganti spreadsheet lama) dan bisa diubah langsung dari sini —
              tidak perlu lagi mengedit kode atau sheet GAS.
            </p>
            <button onClick={() => setEditMode(!editMode)} aria-expanded={editMode}
              className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--green)] px-5 py-2.5 text-sm font-bold text-white">
              <Pencil size={15} /> {editMode ? "Selesai mengedit" : "Edit daftar sebaran"}
            </button>
          </div>
          {sebaranMsg && <p className="mt-3 rounded-2xl bg-white/80 px-4 py-2.5 text-sm font-semibold text-[var(--green)] [overflow-wrap:anywhere]">{sebaranMsg}</p>}
          {editMode && (
            <div className="mt-4 grid gap-3 rounded-3xl bg-white/80 p-4 sm:grid-cols-[1fr_1.4fr_auto]">
              <input className={inputCls} value={newRow.place} maxLength={120}
                placeholder="MZ baru, misalnya MZ Banyuwangi" aria-label="Nama MZ baru"
                onChange={(e) => setNewRow({ ...newRow, place: e.target.value })} />
              <input className={inputCls} value={newRow.note} maxLength={500}
                placeholder="Keterangan / alamat singkat" aria-label="Keterangan MZ baru"
                onChange={(e) => setNewRow({ ...newRow, note: e.target.value })} />
              <button disabled={sebaranBusy !== 0 || newRow.place.trim().length < 2}
                onClick={() => void addRow()}
                className="flex items-center justify-center gap-1.5 rounded-full bg-[var(--green)] px-5 py-3 text-sm font-bold text-white disabled:opacity-40">
                <Plus size={15} /> Tambah MZ
              </button>
            </div>
          )}
        </div>
      )}
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
        {officialList.map((s) => (
          <article key={s.id} className="rounded-[1.6rem] bg-[var(--surface)] p-4 shadow-sm sm:p-5">
            {editMode && isOwner ? (
              <div className="space-y-2.5">
                <input className={inputCls} maxLength={120} aria-label={`Nama ${s.place}`}
                  value={drafts[s.id]?.place ?? s.place}
                  onChange={(e) => setDrafts({ ...drafts, [s.id]: { place: e.target.value, note: drafts[s.id]?.note ?? s.note } })} />
                <textarea className={inputCls} rows={3} maxLength={500} aria-label={`Keterangan ${s.place}`}
                  value={drafts[s.id]?.note ?? s.note}
                  onChange={(e) => setDrafts({ ...drafts, [s.id]: { place: drafts[s.id]?.place ?? s.place, note: e.target.value } })} />
                <div className="flex flex-wrap gap-2">
                  <button disabled={sebaranBusy !== 0} onClick={() => void saveRow(s)}
                    className="rounded-full bg-[var(--green)] px-4 py-2 text-sm font-bold text-white disabled:opacity-40">
                    {sebaranBusy === s.id ? "Menyimpan…" : "Simpan"}
                  </button>
                  {s.id > 0 && (
                    <button disabled={sebaranBusy !== 0} onClick={() => void removeRow(s)}
                      className="flex items-center gap-1 rounded-full bg-red-50 px-4 py-2 text-sm font-bold text-red-700 disabled:opacity-40">
                      <Trash2 size={14} /> Hapus
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex gap-3.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--green-soft)] text-[var(--green)]">
                  <MapPin size={18} />
                </span>
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-bold leading-snug text-[var(--green)] [overflow-wrap:anywhere]">{s.place}</h2>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">{s.note}</p>
                </div>
              </div>
            )}
          </article>
        ))}
        <button onClick={() => go("profil")} className="rounded-[1.6rem] bg-[var(--green)] p-4 text-left text-white shadow-sm sm:p-5">
          <span className="flex gap-3.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15 text-[var(--gold-soft)]"><Plus size={18} /></span>
            <span className="min-w-0">
              <span className="font-display block text-lg font-bold leading-snug">MZ Anda belum tampil?</span>
              <span className="mt-1 block text-sm leading-relaxed text-white/85">
                Masuk lalu buat mikroweb MZ Anda: profil, alamat, dan jadwal wiridnya tampil di sini.
              </span>
            </span>
          </span>
        </button>
      </div>

      <div className="mt-8"><TvMasjidCard /></div>
      <h2 className="font-display mt-10 text-2xl font-bold text-[var(--green)]">Mikroweb MZ</h2>
      <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
        MZ yang terdaftar tampil sebagai layar seperti TV masjid: ketuk kartunya untuk
        melihat nama MZ, deskripsinya, jam dan hitung mundur shalat, jadwal wirid,
        info Jumat, serta running text-nya. Tiap MZ juga punya link dashboard sendiri
        (tautan aplikasi + #/mz/nomor-mz/tv) yang bisa dibuka langsung dan dipasang
        di TV Android atau layar utama HP — ketuk Dashboard TV pada kartunya.
      </p>
      <section className="mt-5 rounded-[1.8rem] bg-[var(--surface)] p-5 shadow-sm sm:p-6" aria-label="MZ terdekat">
        <h2 className="font-display flex items-center gap-2 text-xl font-bold text-[var(--green)]">
          <Navigation size={20} className="text-[var(--gold)]" /> MZ terdekat dari saya
        </h2>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <button onClick={detectNearest}
            className="flex items-center justify-center gap-2 rounded-full bg-[var(--green)] px-5 py-3 text-sm font-bold text-white">
            <LocateFixed size={16} /> Deteksi lokasi saya
          </button>
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-[var(--line)] bg-white/80 px-4 py-3 sm:max-w-sm">
            <MapPin size={17} className="shrink-0 text-[var(--muted)]" />
            <input value={pointInput} onChange={(e) => setPointInput(e.target.value)}
              placeholder="Atau tempel titik saya: -6.4025, 106.7942"
              className="w-full min-w-0 bg-transparent text-sm" aria-label="Titik koordinat saya" />
          </label>
          <button onClick={applyManualPoint}
            className="rounded-full bg-[var(--gold-soft)] px-5 py-3 text-sm font-bold text-[var(--green)]">
            Urutkan terdekat
          </button>
          {myPoint && (
            <button onClick={() => { setMyPoint(null); setNearMsg(""); }}
              className="rounded-full bg-[var(--cream)] px-5 py-3 text-sm font-bold text-[var(--green)]">
              Hapus titik saya
            </button>
          )}
        </div>
        {nearMsg && <p className="mt-3 text-sm font-semibold text-[var(--green)] [overflow-wrap:anywhere]">{nearMsg}</p>}
      </section>
      <label className="mt-4 flex max-w-md items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface)] px-4 py-3">
        <Search size={18} className="shrink-0 text-[var(--muted)]" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama MZ atau daerah…"
          className="w-full bg-transparent text-sm" aria-label="Cari Majelis Zikir" />
      </label>
      {loading ? (
        <p className="mt-6 text-sm text-[var(--muted)]">Memuat daftar MZ…</p>
      ) : filtered.length ? (
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {filtered.map(({ m, km }) => (
            <MajelisCard key={m.id} m={m} km={km} onOpen={() => openMz(m.id)} />
          ))}
        </div>
      ) : (
        <p className="mt-6 rounded-3xl bg-[var(--surface)] px-6 py-8 text-center text-sm text-[var(--muted)]">
          {majelis.length ? "Tidak ada MZ yang cocok dengan pencarian." : "Belum ada mikroweb MZ. Jadilah yang pertama membuatnya dari menu Profil MZ."}
        </p>
      )}
      <p className="mt-8 text-xs leading-relaxed text-[var(--muted)]">
        Sumber sebaran MZ:{" "}
        <a href="https://bkmz.my.id" target="_blank" rel="noopener" className="font-bold text-[var(--green2)]">
          BKMZ Jakarta - YAYASAN ABDUL KHALIK FAJDUANI
        </a>{" "}
        (bkmz.my.id).
      </p>
    </div>
  );
}

function MajelisCard({ m, km, onOpen }: { m: Majelis; km?: number | null; onOpen: () => void }) {
  return (
    <article className="overflow-hidden rounded-[1.8rem] bg-[var(--surface)] shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
      {m.photoUrl && (
        <button onClick={onOpen} className="block w-full" aria-label={`Buka mikroweb ${m.name}`}>
          <img src={m.photoUrl} alt={`Foto profil ${m.name}`} className="h-36 w-full object-cover" />
        </button>
      )}
      <div className="p-6">
        <span className="flex items-start justify-between gap-2">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--gold-soft)] text-[var(--green)]"><MoonStar size={20} /></span>
          <span className="flex flex-wrap justify-end gap-1.5">
            {km !== null && km !== undefined && (
              <span className="rounded-full bg-[var(--gold-soft)] px-2.5 py-1 text-[11px] font-bold text-[var(--green)]">{fmtDistance(km)}</span>
            )}
            {m.mine && <span className="rounded-full bg-[var(--green)] px-2.5 py-1 text-[11px] font-bold text-white">MZ saya</span>}
          </span>
        </span>
        <button onClick={onOpen} className="mt-3 block text-left">
          <span className="font-display block text-xl font-bold leading-snug text-[var(--green)] [overflow-wrap:anywhere]">{m.name}</span>
          <span className="mt-1 flex items-center gap-1 text-sm text-[var(--muted)]"><MapPin size={14} />{m.region}</span>
        </button>
        <span className="mt-3 flex flex-wrap gap-1.5">
          {m.wiridDays.map((d) => (
            <span key={d} className="rounded-full bg-[var(--green-soft)] px-2.5 py-1 text-xs font-bold text-[var(--green)]">{d}</span>
          ))}
          {m.wiridTime && <span className="rounded-full bg-[var(--cream)] px-2.5 py-1 text-xs font-bold text-[var(--ink)]">{m.wiridTime}</span>}
        </span>
        {m.photos.length > 0 && (
          <button onClick={onOpen} className="mt-4 block w-full text-left"
            aria-label={`Lihat galeri foto ${m.name}`}>
            <span className="grid grid-cols-4 gap-1.5">
              {m.photos.slice(0, 4).map((p) => (
                <img key={p.id} src={p.url} alt={p.caption || `Foto pendukung ${m.name}`}
                  className="h-14 w-full rounded-xl object-cover" />
              ))}
            </span>
            <span className="mt-1.5 block text-xs font-semibold text-[var(--muted)]">
              {m.photos.length} foto MZ{m.photos.length > 4 ? " · ketuk untuk semua" : ""}
            </span>
          </button>
        )}
        {m.pengurus.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">Pengurus</p>
            <ul className="mt-2 space-y-2">
              {m.pengurus.slice(0, 3).map((p, i) => (
                <li key={i} className="flex items-center gap-2.5">
                  {p.photoUrl ? (
                    <span className="arch-bg grid h-11 w-11 shrink-0 place-items-end justify-items-center rounded-full">
                      <img src={p.photoUrl} alt={`Foto ${p.name}`}
                        className="popout max-h-11 w-auto max-w-11 object-contain" />
                    </span>
                  ) : (
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--green-soft)] text-[var(--green)]">
                      <User size={18} />
                    </span>
                  )}
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-bold">{p.name}</span>
                    {p.role && <span className="block truncate text-xs text-[var(--muted)]">{p.role}</span>}
                  </span>
                </li>
              ))}
            </ul>
            {m.pengurus.length > 3 && (
              <p className="mt-1.5 text-xs font-semibold text-[var(--muted)]">
                +{m.pengurus.length - 3} pengurus lain di mikroweb
              </p>
            )}
          </div>
        )}
        <span className="mt-4 flex flex-wrap gap-x-4 gap-y-2">
          <a href={mzTvHash(m.id)}
            className="flex items-center gap-1.5 text-sm font-bold text-[var(--green2)]">
            <Tv size={15} /> Dashboard TV
          </a>
          {hasCoords(m) && (
            <a href={directionsUrl(m)} target="_blank" rel="noopener"
              className="flex items-center gap-1.5 text-sm font-bold text-[var(--green2)]">
              <Navigation size={15} /> Petunjuk arah
            </a>
          )}
        </span>
      </div>
    </article>
  );
}

/* ================= MIKROWEB MZ — LAYAR SEPERTI TV MASJID =================
   MZ yang terdaftar menampilkan layarnya sendiri: nama MZ + alamat, jam besar,
   tanggal Masehi & Hijriyah, hitung mundur shalat berikutnya, strip jadwal
   Subuh–Isya lengkap jam iqomah, slide info bergantian (deskripsi MZ, wirid,
   info Jumat, kontak, agenda BKMZ), dan running text di bawah. */
function MzTvBoard({ m, go, remotePrayer, agenda, autoTv = false }: {
  m: Majelis; go: (v: View) => void;
  remotePrayer: PrayerSchedule | null; agenda: Agenda[];
  /* Dibuka lewat tautan dashboard #/mz/<id>/tv: langsung layar penuh TV */
  autoTv?: boolean;
}) {
  const [now, setNow] = useState(new Date());
  const [slide, setSlide] = useState(0);
  const [tvMode, setTvMode] = useState(autoTv);
  const [fsMsg, setFsMsg] = useState("");
  useEffect(() => { setTvMode(autoTv); }, [autoTv, m.id]);
  /* Di TV/HP dashboard jangan sampai layar padam sendiri bila browser
     mengizinkan Wake Lock; bila tidak, diam saja tanpa error. */
  useEffect(() => {
    if (!tvMode) return;
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    nav.wakeLock?.request("screen")
      .then((l) => { if (cancelled) void l.release().catch(() => {}); else lock = l; })
      .catch(() => {});
    return () => { cancelled = true; void lock?.release().catch(() => {}); };
  }, [tvMode]);
  const goFullscreen = () => {
    setFsMsg("");
    const el = document.documentElement;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    if (!el.requestFullscreen) {
      setFsMsg("Browser ini tidak menyediakan layar penuh. Dashboard tetap tampil memenuhi jendela.");
      return;
    }
    el.requestFullscreen().catch(() =>
      setFsMsg("Layar penuh ditolak bingkai aplikasi. Buka tautan dashboard ini di browser TV/HP, lalu ketuk Layar penuh lagi."));
  };
  const [theme, setTheme] = useState<"hijau" | "gelap" | "terang">("hijau");
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const slides = [
    {
      title: "Profil MZ",
      body: m.description || "Profil majelis ini belum diisi pengurusnya.",
    },
    {
      title: "Jadwal Wirid",
      body: `Wirid ${m.wiridDays.join(", ") || "—"}${m.wiridTime ? ` · ${m.wiridTime}` : ""}. Jamaah dipersilakan hadir dan mengikuti wirid bersama.`,
    },
    {
      title: "Info Jumat",
      body: m.jumatInfo || "Khatib, imam, dan muadzin Jumat diumumkan pengurus MZ.",
    },
    {
      title: "Alamat & Kontak",
      body: [m.address, m.contact ? `Kontak pengurus: ${m.contact}` : "",
        hasCoords(m) ? `Titik koordinat: ${m.latitude}, ${m.longitude}` : ""].filter(Boolean).join("\n")
        || m.region,
    },
    ...(m.pengurus.length
      ? [{
          title: "Pengurus MZ",
          body: m.pengurus.map((p) => `${p.role ? `${p.role}: ` : ""}${p.name}${p.phone ? ` · ${p.phone}` : ""}`).join("\n"),
        }]
      : []),
    ...(m.facilities.length || m.capacityMale || m.capacityFemale
      ? [{
          title: "Fasilitas & Kapasitas",
          body: [
            m.capacityMale ? `Kapasitas jamaah pria: ${m.capacityMale} orang` : "",
            m.capacityFemale ? `Kapasitas jamaah wanita: ${m.capacityFemale} orang` : "",
            m.facilities.length ? m.facilities.join(" · ") : "",
            m.facilityNote,
          ].filter(Boolean).join("\n"),
        }]
      : []),
    ...(agenda.length
      ? [{
          title: agenda[0].kind === "itikaf" ? "Itikaf BKMZ" : "Pelatihan BKMZ",
          body: `${agenda[0].title}\n${agenda[0].date}${agenda[0].time ? ` · ${agenda[0].time}` : ""}${agenda[0].place ? ` · ${agenda[0].place}` : ""}`,
        }]
      : []),
  ];
  useEffect(() => {
    const t = setInterval(() => setSlide((s) => (s + 1) % slides.length), 7000);
    return () => clearInterval(t);
  }, [slides.length]);

  const times = remotePrayer
    ? remotePrayer.times.filter((t) => t.name !== "Imsak")
    : prayerTimes(now).map((p) => ({ name: p.name, time: p.label }));
  const mainNames = ["Subuh", "Zuhur", "Asar", "Magrib", "Isya"];
  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const next = times.find((t) => mainNames.includes(t.name) && minsOf(t.time) * 60 > nowSec)
    ?? times.find((t) => t.name === "Subuh") ?? times[0];
  const diffSec = next
    ? ((minsOf(next.time) * 60 - nowSec) % 86400 + 86400) % 86400
    : 0;
  const countdown = [Math.floor(diffSec / 3600), Math.floor((diffSec % 3600) / 60), diffSec % 60]
    .map((n) => String(n).padStart(2, "0")).join(":");
  const clock = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((n) => String(n).padStart(2, "0")).join(".");
  const masehi = now.toLocaleDateString("id-ID", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  let hijriyah = "";
  try {
    hijriyah = new Intl.DateTimeFormat("id-ID-u-ca-islamic", {
      day: "numeric", month: "long", year: "numeric",
    }).format(now);
  } catch { hijriyah = ""; }
  const running = m.runningText
    || `${m.name} · Wirid ${m.wiridDays.join(", ")}${m.wiridTime ? ` ${m.wiridTime}` : ""} · ${m.region}${m.contact ? ` · Kontak pengurus: ${m.contact}` : ""} · BKMZ Jakarta — Yayasan Abdul Khalik Fajduani`;
  const iqomah = m.iqomahMinutes ?? 10;
  const activeSlide = slides[Math.min(slide, slides.length - 1)];
  /* Fase adzan → iqomah → shalat tenang, seperti TV masjid */
  const lastPrayer = [...times].reverse().find(
    (t) => mainNames.includes(t.name) && minsOf(t.time) * 60 <= nowSec);
  const sinceLast = lastPrayer ? nowSec - minsOf(lastPrayer.time) * 60 : Infinity;
  const phase = !lastPrayer || iqomah <= 0 ? "normal"
    : sinceLast < iqomah * 60 ? "iqomah"
    : sinceLast < (iqomah + 15) * 60 ? "shalat" : "normal";
  const iqomahLeft = Math.max(0, iqomah * 60 - sinceLast);
  const iqomahClock = [Math.floor(iqomahLeft / 60), iqomahLeft % 60]
    .map((n) => String(n).padStart(2, "0")).join(":");
  const boardBg = theme === "gelap" ? "bg-[#101613]" : theme === "terang" ? "bg-[var(--green2)]" : "bg-[var(--green)]";

  const board = (
    <section className={`pattern overflow-hidden rounded-[2rem] ${boardBg} text-white shadow-lg`} aria-label={`Layar ${m.name}`}>
      <div className="flex flex-wrap items-start gap-4 p-5 pb-0 sm:p-7 sm:pb-0">
        {m.photoUrl
          ? <img src={m.photoUrl} alt={`Foto profil ${m.name}`} className="h-20 w-20 shrink-0 rounded-[1.4rem] object-cover sm:h-24 sm:w-24" />
          : <LogoMark light />}
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-widest text-[var(--gold-soft)]">
            Mikroweb Majelis Zikir · BKMZ Jakarta
          </p>
          <h1 className="font-display text-[clamp(1.7rem,6vw,3.2rem)] font-bold leading-tight [overflow-wrap:anywhere]">{m.name}</h1>
          <p className="mt-1 flex items-start gap-1.5 text-sm text-white/90">
            <MapPin size={16} className="mt-0.5 shrink-0" />
            <span className="[overflow-wrap:anywhere]">{m.address || m.region}</span>
          </p>
        </div>
        <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:w-auto sm:flex-col sm:items-end">
          {tvMode ? (
            <>
              <button onClick={goFullscreen}
                className="flex items-center gap-1.5 rounded-full bg-[var(--gold-soft)] px-4 py-2 text-sm font-bold text-[var(--green)]">
                <Tv size={15} /> Layar penuh
              </button>
              <a href={mzHash(m.id)}
                className="flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white">
                <X size={15} /> Keluar layar TV
              </a>
            </>
          ) : (
            <a href={mzTvHash(m.id)}
              className="flex items-center gap-1.5 rounded-full bg-[var(--gold-soft)] px-4 py-2 text-sm font-bold text-[var(--green)]">
              <Tv size={15} /> Dashboard TV · {mzTvHash(m.id)}
            </a>
          )}
          {m.mine && (
            <button onClick={() => go("profil")} className="rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white">
              Ubah mikroweb saya
            </button>
          )}
          <span className="flex gap-1.5" aria-label="Tema layar TV">
            {(["hijau", "gelap", "terang"] as const).map((t) => (
              <button key={t} onClick={() => setTheme(t)} aria-pressed={theme === t}
                className={`rounded-full px-3 py-1.5 text-xs font-bold capitalize ${theme === t ? "bg-[var(--gold-soft)] text-[var(--green)]" : "bg-white/15 text-white"}`}>
                {t}
              </button>
            ))}
          </span>
          {hasCoords(m) && (
            <a href={directionsUrl(m)} target="_blank" rel="noopener"
              className="flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white">
              <Navigation size={15} /> Petunjuk arah
            </a>
          )}
        </div>
      </div>

      {fsMsg && (
        <p className="mx-5 mt-4 rounded-2xl bg-white/12 px-4 py-3 text-sm font-semibold text-white sm:mx-7">{fsMsg}</p>
      )}
      <div className="grid items-stretch gap-4 p-5 sm:p-7 lg:grid-cols-5">
        <div className="rounded-[1.6rem] bg-white/10 p-5 text-center lg:col-span-2">
          <p className="font-display text-[clamp(2.6rem,10vw,4.6rem)] font-bold leading-none tabular-nums">{clock}</p>
          <p className="mt-3 text-sm font-bold text-[var(--gold-soft)]">{masehi}</p>
          {hijriyah && <p className="text-sm text-white/85">{hijriyah}</p>}
          {phase === "iqomah" && lastPrayer ? (
            <p className="mx-auto mt-4 max-w-xs rounded-3xl bg-[var(--gold-soft)] px-4 py-3 text-[var(--green)]">
              <span className="block text-[11px] font-bold uppercase tracking-widest">
                Iqomah {lastPrayer.name} · lagi
              </span>
              <span className="font-display block text-3xl font-bold tabular-nums">{iqomahClock}</span>
              <span className="block text-xs font-semibold">Luruskan dan rapatkan shaf</span>
            </p>
          ) : phase === "shalat" && lastPrayer ? (
            <p className="mx-auto mt-4 max-w-xs rounded-3xl bg-white/12 px-4 py-3">
              <span className="font-display block text-2xl font-bold">Shalat {lastPrayer.name} berlangsung</span>
              <span className="block text-xs font-semibold text-white/85">Mohon tenang, matikan suara ponsel</span>
            </p>
          ) : next && (
            <p className="mx-auto mt-4 max-w-xs rounded-3xl bg-[var(--gold-soft)] px-4 py-3 text-[var(--green)]">
              <span className="block text-[11px] font-bold uppercase tracking-widest">
                Menuju {next.name} pukul {next.time} · lagi
              </span>
              <span className="font-display block text-3xl font-bold tabular-nums">{countdown}</span>
            </p>
          )}
          <p className="mt-3 text-xs text-white/70 [overflow-wrap:anywhere]">
            Jadwal: {remotePrayer ? remotePrayer.lokasi : "Depok · perkiraan — pilih kota di menu Jadwal"}
          </p>
        </div>

        <div className="flex flex-col rounded-[1.6rem] bg-[var(--surface)] p-5 text-[var(--ink)] sm:p-6 lg:col-span-3">
          <p className="text-[11px] font-bold uppercase tracking-widest text-[var(--gold)]">{activeSlide.title}</p>
          <p className="mt-2 flex-1 whitespace-pre-wrap text-[15px] leading-relaxed [overflow-wrap:anywhere]">
            {activeSlide.body}
          </p>
          {activeSlide.title === "Pengurus MZ" && m.pengurus.some((p) => p.photoUrl) && (
            <div className="mt-3 flex flex-wrap gap-3">
              {m.pengurus.filter((p) => p.photoUrl).slice(0, 6).map((p, i) => (
                <figure key={i} className="w-20 text-center">
                  <span className="arch-bg grid h-20 place-items-end justify-items-center rounded-3xl">
                    <img src={p.photoUrl!} alt={`Foto ${p.name}`}
                      className="popout max-h-20 w-auto max-w-full object-contain" />
                  </span>
                  <figcaption className="mt-1 truncate text-xs font-bold">{p.name}</figcaption>
                </figure>
              ))}
            </div>
          )}
          {activeSlide.title === "Profil MZ" && m.photos.length > 0 && (
            <div className="mt-3 grid grid-cols-4 gap-2">
              {m.photos.slice(0, 4).map((p) => (
                <img key={p.id} src={p.url} alt={p.caption || `Foto ${m.name}`}
                  className="h-16 w-full rounded-2xl object-cover sm:h-20" />
              ))}
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-1.5" aria-label="Pilih slide info">
            {slides.map((s, i) => (
              <button key={s.title} onClick={() => setSlide(i)} aria-label={`Slide ${s.title}`}
                aria-pressed={i === slide}
                className={`rounded-full px-3 py-1.5 text-xs font-bold ${i === slide ? "bg-[var(--green)] text-white" : "bg-[var(--cream)] text-[var(--green)]"}`}>
                {s.title}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 px-4 pb-5 sm:flex sm:flex-wrap sm:px-7 sm:pb-7">
        {times.map((t) => {
          const isNext = next?.name === t.name;
          return (
            <div key={t.name}
              className={`min-w-0 rounded-2xl px-2 py-3 text-center sm:min-w-[6.2rem] sm:flex-1 sm:rounded-3xl sm:px-3 sm:py-3.5 ${isNext ? "bg-[var(--gold-soft)] text-[var(--green)]" : "bg-white/10 text-white"}`}>
              <p className={`text-[10px] font-bold uppercase tracking-wider sm:text-[11px] sm:tracking-widest ${isNext ? "" : "text-[var(--gold-soft)]"}`}>{t.name}</p>
              <p className="font-display text-[clamp(1.15rem,5.5vw,2rem)] font-bold leading-tight tabular-nums">{t.time}</p>
              {mainNames.includes(t.name) && iqomah > 0 ? (
                <p className={`text-[10px] font-semibold sm:text-xs ${isNext ? "" : "text-white/75"}`}>
                  Iqomah {fmtMins(minsOf(t.time) + iqomah)}
                </p>
              ) : (
                <p className={`text-[10px] sm:text-xs ${isNext ? "" : "text-white/50"}`}>—</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="overflow-hidden bg-[var(--gold-soft)] py-2.5 text-[var(--green)]" aria-label="Info berjalan">
        <div className="marquee-track flex w-max">
          <span className="whitespace-nowrap pr-16 text-sm font-bold">{running}</span>
          <span className="whitespace-nowrap pr-16 text-sm font-bold" aria-hidden="true">{running}</span>
        </div>
      </div>
    </section>
  );

  return tvMode ? (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[var(--green)] px-3 pb-6 pt-[max(1rem,var(--safe-area-inset-top))] sm:px-6">
      <div className="mx-auto flex min-h-full w-full max-w-[118rem] items-center">
        <div className="w-full">{board}</div>
      </div>
    </div>
  ) : board;
}

function Microweb({ m, back, go, remotePrayer, agenda }: {
  m: Majelis; back: () => void; go: (v: View) => void;
  remotePrayer: PrayerSchedule | null; agenda: Agenda[];
}) {
  return (
    <div>
      <button onClick={back} className="flex items-center gap-1.5 text-sm font-bold text-[var(--green2)]">
        <ArrowLeft size={17} /> Sebaran MZ
      </button>
      <div className="mt-4">
        <MzTvBoard m={m} go={go} remotePrayer={remotePrayer} agenda={agenda} />
      </div>
      <div className="mt-5"><DashboardLinkPanel m={m} /></div>
      <div className="mt-5 grid items-start gap-5 lg:grid-cols-5">
        <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm sm:p-8 lg:col-span-3">
          <h2 className="font-display text-2xl font-bold text-[var(--green)]">Profil majelis</h2>
          <p className="mt-3 whitespace-pre-wrap text-[15px] leading-relaxed [overflow-wrap:anywhere]">
            {m.description || "Profil majelis ini belum diisi pengurusnya."}
          </p>
          {m.address && (
            <p className="mt-5 flex gap-2 text-sm leading-relaxed text-[var(--muted)]">
              <Landmark size={17} className="mt-0.5 shrink-0 text-[var(--gold)]" />
              <span className="[overflow-wrap:anywhere]">{m.address}</span>
            </p>
          )}
          {m.contact && (
            <p className="mt-2 flex gap-2 text-sm text-[var(--muted)]">
              <User size={17} className="mt-0.5 shrink-0 text-[var(--gold)]" />
              <span className="[overflow-wrap:anywhere]">Kontak pengurus: {m.contact}</span>
            </p>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            {hasCoords(m) && (
              <a href={directionsUrl(m)} target="_blank" rel="noopener"
                className="flex items-center gap-1.5 rounded-full bg-[var(--green)] px-4 py-2.5 text-sm font-bold text-white">
                <Navigation size={15} /> Petunjuk arah ({m.latitude}, {m.longitude})
              </a>
            )}
            {m.panoramaUrl && (
              <a href={m.panoramaUrl} target="_blank" rel="noopener"
                className="flex items-center gap-1.5 rounded-full bg-[var(--gold-soft)] px-4 py-2.5 text-sm font-bold text-[var(--green)]">
                <Camera size={15} /> Buka tur foto 360°
              </a>
            )}
          </div>
          {m.panoramaUrl && (
            <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
              Tur 360° dibuka di tab baru (bingkai aplikasi tidak mengizinkan iframe
              tertanam):{" "}
              <a href={m.panoramaUrl} target="_blank" rel="noopener"
                className="font-semibold text-[var(--green2)] [overflow-wrap:anywhere]">{m.panoramaUrl}</a>
            </p>
          )}
          {m.pengurus.length > 0 && (
            <>
              <h3 className="font-display mt-7 text-xl font-bold text-[var(--green)]">Pengurus MZ</h3>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {m.pengurus.map((p, i) => (
                  <li key={i} className="flex items-center gap-3 rounded-2xl bg-[var(--cream)] px-4 py-3">
                    {p.photoUrl ? (
                      <span className="arch-bg grid h-16 w-16 shrink-0 place-items-end justify-items-center rounded-3xl">
                        <img src={p.photoUrl} alt={`Foto ${p.name}`}
                          className="popout max-h-16 w-auto max-w-full object-contain" />
                      </span>
                    ) : (
                      <span className="grid h-16 w-16 shrink-0 place-items-center rounded-3xl bg-white text-[var(--muted)]">
                        <User size={24} />
                      </span>
                    )}
                    <span className="min-w-0">
                      <span className="block text-sm font-bold [overflow-wrap:anywhere]">{p.name}</span>
                      <span className="block text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
                        {[p.role, p.phone].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {(m.facilities.length > 0 || m.capacityMale > 0 || m.capacityFemale > 0) && (
            <>
              <h3 className="font-display mt-7 text-xl font-bold text-[var(--green)]">Fasilitas &amp; kapasitas</h3>
              <div className="mt-3 flex flex-wrap gap-2 text-sm font-bold">
                {m.capacityMale > 0 && <span className="rounded-full bg-[var(--green-soft)] px-3.5 py-1.5 text-[var(--green)]">Jamaah pria ±{m.capacityMale} orang</span>}
                {m.capacityFemale > 0 && <span className="rounded-full bg-[var(--green-soft)] px-3.5 py-1.5 text-[var(--green)]">Jamaah wanita ±{m.capacityFemale} orang</span>}
                {m.facilities.map((f) => (
                  <span key={f} className="rounded-full bg-[var(--cream)] px-3.5 py-1.5 text-[var(--ink)]">{f}</span>
                ))}
              </div>
              {m.facilityNote && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">{m.facilityNote}</p>}
            </>
          )}
          {m.photos.length > 0 && (
            <>
              <h3 className="font-display mt-7 text-xl font-bold text-[var(--green)]">Galeri MZ</h3>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {m.photos.map((p) => (
                  <figure key={p.id}>
                    <img src={p.url} alt={p.caption || `Foto ${m.name}`} className="h-32 w-full rounded-3xl object-cover" />
                    {p.caption && <figcaption className="mt-1 text-xs text-[var(--muted)] [overflow-wrap:anywhere]">{p.caption}</figcaption>}
                  </figure>
                ))}
              </div>
            </>
          )}
        </section>
        <section className="rounded-[2rem] bg-[var(--surface)] shadow-sm lg:col-span-2">
          <div className="relative flex justify-center">
            <div aria-hidden="true" className="arch-bg absolute left-1/2 top-3 h-40 w-40 -translate-x-1/2 rounded-full" />
            <img src={lenteraImg} alt="Lentera emas dan tasbih tanpa latar" className="popout floaty relative -mt-8 h-52 w-auto object-contain" />
          </div>
          <div className="p-6 pt-1">
            <h2 className="font-display text-xl font-bold text-[var(--green)]">Jadwal wirid</h2>
            <p className="mt-1 text-sm text-[var(--muted)]">{m.wiridDays.length} kali seminggu{m.wiridTime ? ` · ${m.wiridTime}` : ""}</p>
            <ul className="mt-4 space-y-1.5">
              {DAYS.map((d) => {
                const active = m.wiridDays.includes(d);
                return (
                  <li key={d} className={`flex items-center justify-between rounded-2xl px-4 py-2.5 text-sm ${active ? "bg-[var(--green)] font-bold text-white" : "bg-[var(--cream)] text-[var(--muted)]"}`}>
                    {d}
                    {active ? <span className="flex items-center gap-1"><Check size={15} />{m.wiridTime || "Wirid"}</span> : <span>—</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}

/* ================= JADWAL ================= */
function PrayerPanel(props: {
  prayers: ReturnType<typeof prayerTimes>; nextName: string;
  remotePrayer: PrayerSchedule | null;
  setRemotePrayer: (p: PrayerSchedule | null) => void;
}) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  /* Satu percobaan dalam satu waktu; lokasi/kota yang sama yang sudah
     berhasil tidak diambil ulang. */
  const inFlight = useRef(false);
  const lastKey = useRef("");
  const schedule = props.remotePrayer;
  const nowMins = new Date().getHours() * 60 + new Date().getMinutes();
  const nextRemote = schedule
    ? schedule.times.find((t) => !["Imsak", "Terbit", "Duha"].includes(t.name) && minsOf(t.time) > nowMins)
      ?? schedule.times.find((t) => t.name === "Subuh")
    : undefined;

  const search = async (cityArg?: string) => {
    const city = (cityArg ?? q).trim();
    if (city.length < 2) { setMsg("Ketik nama kota/kabupaten minimal 2 huruf."); return; }
    if (inFlight.current) return;
    const key = `city:${city.toLowerCase()}:${todayLocal()}`;
    if (lastKey.current === key && schedule) {
      setMsg(`Jadwal shalat ${schedule.lokasi} sudah aktif.`);
      return;
    }
    inFlight.current = true;
    setBusy("search"); setMsg("");
    try {
      const s = await client.getPrayerByCity({ city, date: todayLocal() });
      lastKey.current = key;
      props.setRemotePrayer(s);
      setMsg(`Jadwal shalat ${s.lokasi} aktif dan tampil juga di Beranda serta layar MZ.`);
    } catch (e) {
      setMsg(errMsg(e));
    } finally { inFlight.current = false; setBusy(""); }
  };

  const detect = () => {
    if (inFlight.current) return;
    /* Bingkai artefak Meta AI menolak GPS lewat Permissions-Policy.
       Memanggil geolocation dalam keadaan itu hanya menghasilkan error
       merah di konsol, jadi periksa dulu dan langsung ke pencarian kota. */
    if (!geolocationAllowedByFrame()) {
      setMsg("GPS diblokir oleh bingkai Meta AI tempat aplikasi ini berjalan (bukan error aplikasi), jadi deteksi lokasi otomatis tidak bisa dipakai di sini. Pilih kota cepat di bawah atau ketik nama kota/kabupaten Anda — jadwalnya diambil lewat server aplikasi.");
      return;
    }
    if (!("geolocation" in navigator)) {
      setMsg("Perangkat ini tidak mendukung deteksi lokasi. Cari kota secara manual di bawah.");
      return;
    }
    inFlight.current = true;
    setBusy("detect"); setMsg("Mendeteksi lokasi Anda…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        void (async () => {
          const { latitude: lat, longitude: lng } = pos.coords;
          const key = `geo:${lat.toFixed(2)},${lng.toFixed(2)}:${todayLocal()}`;
          if (lastKey.current === key && schedule) {
            setMsg("Jadwal shalat lokasi Anda sudah aktif.");
            inFlight.current = false;
            setBusy("");
            return;
          }
          try {
            const s = await client.getPrayerByCoords({ lat, lng, date: todayLocal() });
            lastKey.current = key;
            props.setRemotePrayer(s);
            setMsg("Lokasi terdeteksi. Jadwal shalat titik lokasi Anda aktif (metode Kemenag) dan tampil juga di Beranda serta layar MZ.");
          } catch (e) {
            setMsg(errMsg(e));
          } finally { inFlight.current = false; setBusy(""); }
        })();
      },
      () => {
        inFlight.current = false;
        setBusy("");
        setMsg("Izin lokasi tidak diberikan atau diblokir bingkai aplikasi. Pilih kota cepat di bawah atau cari kota secara manual.");
      },
      { timeout: 12000, maximumAge: 300000 },
    );
  };

  return (
    <div className="mt-6">
      <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm sm:p-8 lg:p-10">
        <h2 className="font-display text-2xl font-bold text-[var(--green)] lg:text-[2rem]">Jadwal shalat sesuai lokasi Anda</h2>
        <p className="mt-1.5 max-w-4xl text-sm leading-relaxed text-[var(--muted)] lg:text-base">
          Jadwal hari ini diambil lewat server aplikasi dari myQuran (cadangan Aladhan
          metode Kemenag), berdasarkan kota yang Anda cari atau titik GPS bila bingkai
          aplikasi mengizinkannya. Di dalam bingkai Meta AI, GPS biasanya diblokir
          (Permissions-Policy) — itu batasan bingkainya, bukan error aplikasi — jadi
          cara paling pasti di sini adalah memilih kota. Jadwal yang aktif juga tampil
          di Beranda dan di layar mikroweb MZ.
        </p>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row">
          <button onClick={detect} disabled={busy !== ""}
            className="flex items-center justify-center gap-2 rounded-full bg-[var(--green)] px-6 py-3.5 text-sm font-bold text-white disabled:opacity-50 lg:px-8 lg:text-base">
            <LocateFixed size={17} /> {busy === "detect" ? "Mendeteksi…" : "Deteksi lokasi saya"}
          </button>
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-[var(--line)] bg-white/80 px-4 py-3">
            <Search size={18} className="shrink-0 text-[var(--muted)]" />
            <input value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void search(); }}
              placeholder="Atau cari kota/kabupaten, misalnya: Depok, Bekasi, Serang…"
              className="w-full min-w-0 bg-transparent text-sm" aria-label="Cari kota jadwal shalat" />
          </label>
          <button onClick={() => void search()} disabled={busy !== ""}
            className="rounded-full bg-[var(--gold-soft)] px-6 py-3.5 text-sm font-bold text-[var(--green)] disabled:opacity-50 lg:px-8 lg:text-base">
            {busy === "search" ? "Mencari…" : "Cari kota"}
          </button>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">Kota cepat:</span>
          {["Depok", "Jakarta", "Bogor", "Bekasi", "Tangerang", "Serang"].map((city) => (
            <button key={city} disabled={busy !== ""}
              onClick={() => { setQ(city); void search(city); }}
              className="rounded-full bg-[var(--cream)] px-4 py-2 text-sm font-bold text-[var(--green)] transition hover:bg-[var(--green-soft)] disabled:opacity-50">
              {city}
            </button>
          ))}
        </div>
        {msg && <p className="mt-4 rounded-2xl bg-[var(--green-soft)] px-4 py-3 text-sm font-semibold text-[var(--green)] [overflow-wrap:anywhere]">{msg}</p>}
      </section>

      {schedule ? (
        <div className="mt-5 grid items-start gap-5 lg:grid-cols-5">
          <section className="pattern rounded-[2rem] bg-[var(--green)] p-6 text-white sm:p-8 lg:col-span-2">
            <p className="flex items-center gap-1.5 text-sm font-bold text-[var(--gold-soft)]">
              <MapPin size={16} /> <span className="[overflow-wrap:anywhere]">{schedule.lokasi}{schedule.daerah ? ` · ${schedule.daerah}` : ""}</span>
            </p>
            <h2 className="font-display mt-2 text-3xl font-bold">Jadwal shalat hari ini</h2>
            <p className="mt-3 text-sm leading-relaxed text-white/85">
              {schedule.tanggal || new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            </p>
            {nextRemote && (
              <p className="mt-5 rounded-3xl bg-white/12 px-5 py-4">
                <span className="block text-xs font-bold uppercase tracking-widest text-[var(--gold-soft)]">Berikutnya</span>
                <span className="font-display block text-3xl font-bold">{nextRemote.name} · {nextRemote.time}</span>
              </p>
            )}
            <p className="mt-4 text-xs leading-relaxed text-white/75 lg:text-sm">
              Sumber: myQuran / Aladhan metode Kemenag, diambil lewat server aplikasi.
              MZ di daerah lain mengikuti waktu daerahnya masing-masing.
            </p>
          </section>
          <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm sm:p-8 lg:col-span-3 lg:p-10">
            <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {schedule.times.map((t) => (
                <li key={t.name} className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-3xl px-4 py-4 ${nextRemote?.name === t.name ? "bg-[var(--green-soft)] font-bold text-[var(--green)]" : "bg-[var(--cream)]"}`}>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-base">
                    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${nextRemote?.name === t.name ? "bg-[var(--green)] text-[var(--gold-soft)]" : "bg-[var(--cream)] text-[var(--gold)]"}`}>
                      <Clock size={18} />
                    </span>
                    {t.name}
                    {nextRemote?.name === t.name && <span className="rounded-full bg-[var(--gold-soft)] px-2.5 py-0.5 text-[11px] font-bold uppercase">Berikutnya</span>}
                  </span>
                  <span className="font-display shrink-0 text-2xl font-bold tabular-nums">{t.time}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : (
        <div className="mt-5 grid items-start gap-5 lg:grid-cols-5">
          <section className="pattern rounded-[2rem] bg-[var(--green)] p-6 text-white sm:p-8 lg:col-span-2">
            <p className="flex items-center gap-1.5 text-sm font-bold text-[var(--gold-soft)]"><MapPin size={16} /> Kota Depok · perkiraan</p>
            <h2 className="font-display mt-2 text-3xl font-bold">Jadwal shalat hari ini</h2>
            <p className="mt-3 text-sm leading-relaxed text-white/85">
              {new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            </p>
            <p className="mt-5 rounded-3xl bg-white/12 px-5 py-4">
              <span className="block text-xs font-bold uppercase tracking-widest text-[var(--gold-soft)]">Berikutnya</span>
              <span className="font-display block text-3xl font-bold">
                {props.nextName} · {props.prayers.find((p) => p.name === props.nextName)?.label}
              </span>
            </p>
            <p className="mt-4 text-xs leading-relaxed text-white/75">
              Ini waktu perkiraan Depok. Pilih kota cepat atau cari kota di atas untuk jadwal resmi daerah Anda.
            </p>
          </section>
          <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm sm:p-8 lg:col-span-3 lg:p-10">
            <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {props.prayers.map((p) => (
                <li key={p.name} className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-3xl px-4 py-4 ${p.name === props.nextName ? "bg-[var(--green-soft)] font-bold text-[var(--green)]" : "bg-[var(--cream)]"}`}>
                  <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-base">
                    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${p.name === props.nextName ? "bg-[var(--green)] text-[var(--gold-soft)]" : "bg-[var(--cream)] text-[var(--gold)]"}`}>
                      <p.icon size={18} />
                    </span>
                    {p.name}
                    {p.name === props.nextName && <span className="rounded-full bg-[var(--gold-soft)] px-2.5 py-0.5 text-[11px] font-bold uppercase">Berikutnya</span>}
                  </span>
                  <span className="font-display shrink-0 text-2xl font-bold tabular-nums">{p.label}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs leading-relaxed text-[var(--muted)]">
              Waktu perkiraan untuk wilayah Depok (sudut Subuh 20°, Isya 18°). Untuk kepastian, ikuti jadwal masjid setempat.
            </p>
          </section>
        </div>
      )}
    </div>
  );
}

function JadwalView(props: {
  initialTab: JadwalTab;
  majelis: Majelis[]; agenda: Agenda[]; setAgenda: (a: Agenda[]) => void; isOwner: boolean;
  prayers: ReturnType<typeof prayerTimes>; nextName: string;
  remotePrayer: PrayerSchedule | null;
  setRemotePrayer: (p: PrayerSchedule | null) => void;
  openMz: (id: number) => void;
}) {
  const [tab, setTab] = useState<JadwalTab>(props.initialTab);
  const tabs = [
    ["wirid", "Wirid MZ"], ["itikaf", "Itikaf"], ["pelatihan", "Pelatihan"], ["shalat", "Shalat"],
  ] as const;
  return (
    <div>
      <h1 className="font-display text-[clamp(1.9rem,6vw,3.9rem)] font-bold text-[var(--green)]">Jadwal</h1>
      <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Pilih jadwal">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`rounded-full px-5 py-2.5 text-sm font-bold ${tab === k ? "bg-[var(--green)] text-white" : "bg-[var(--surface)] text-[var(--green)]"}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "wirid" && (
        <div className="mt-6">
          <p className="max-w-2xl text-sm leading-relaxed text-[var(--muted)]">
            Tiap MZ mempunyai hari wiridnya sendiri, ada yang sekali sampai tiga kali dalam seminggu.
            Ketuk nama MZ untuk membuka mikroweb-nya.
          </p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {DAYS.map((day) => {
              const list = props.majelis.filter((m) => m.wiridDays.includes(day));
              const isToday = DAYS[(new Date().getDay() + 6) % 7] === day;
              return (
                <section key={day} className={`rounded-[1.8rem] p-5 shadow-sm ${isToday ? "bg-[var(--green)] text-white" : "bg-[var(--surface)]"}`}>
                  <h2 className={`font-display text-xl font-bold ${isToday ? "text-[var(--gold-soft)]" : "text-[var(--green)]"}`}>
                    {day}{isToday ? " · hari ini" : ""}
                  </h2>
                  {list.length ? (
                    <ul className="mt-3 space-y-2">
                      {list.map((m) => (
                        <li key={m.id}>
                          <button onClick={() => props.openMz(m.id)}
                            className={`w-full rounded-2xl px-4 py-3 text-left ${isToday ? "bg-white/12" : "bg-[var(--cream)]"}`}>
                            <span className="block text-sm font-bold [overflow-wrap:anywhere]">{m.name}</span>
                            <span className={`block text-xs ${isToday ? "text-white/80" : "text-[var(--muted)]"}`}>
                              {m.region}{m.wiridTime ? ` · ${m.wiridTime}` : ""}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className={`mt-3 text-sm ${isToday ? "text-white/80" : "text-[var(--muted)]"}`}>Belum ada MZ terjadwal.</p>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}

      {(tab === "itikaf" || tab === "pelatihan") && (
        <AgendaPanel kind={tab} agenda={props.agenda} setAgenda={props.setAgenda} isOwner={props.isOwner} />
      )}

      {tab === "shalat" && (
        <PrayerPanel prayers={props.prayers} nextName={props.nextName}
          remotePrayer={props.remotePrayer} setRemotePrayer={props.setRemotePrayer} />
      )}
    </div>
  );
}

function AgendaPanel({ kind, agenda, setAgenda, isOwner }: {
  kind: "itikaf" | "pelatihan"; agenda: Agenda[]; setAgenda: (a: Agenda[]) => void; isOwner: boolean;
}) {
  const list = agenda.filter((a) => a.kind === kind);
  const [form, setForm] = useState({ title: "", date: "", time: "", place: "", description: "" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const label = kind === "itikaf" ? "Itikaf" : "Pelatihan";

  const add = async () => {
    setBusy(true); setMsg("");
    try {
      const saved = await client.addAgenda({ kind, ...form });
      setAgenda([saved, ...agenda]);
      setForm({ title: "", date: "", time: "", place: "", description: "" });
      setMsg(`Jadwal ${label.toLowerCase()} tersimpan.`);
    } catch (e) { setMsg(errMsg(e)); }
    finally { setBusy(false); }
  };
  const remove = async (id: number) => {
    try {
      await client.deleteAgenda({ id });
      setAgenda(agenda.filter((a) => a.id !== id));
    } catch (e) { setMsg(errMsg(e)); }
  };

  return (
    <div className="mt-6 grid items-start gap-5 lg:grid-cols-5">
      <div className="space-y-3 lg:col-span-3">
        {list.length ? list.map((a) => (
          <article key={a.id} className="rounded-[1.8rem] bg-[var(--surface)] p-6 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-display text-2xl font-bold leading-snug text-[var(--green)] [overflow-wrap:anywhere]">{a.title}</h2>
              {isOwner && (
                <button aria-label={`Hapus ${a.title}`} onClick={() => void remove(a.id)}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-red-50 text-red-700">
                  <Trash2 size={16} />
                </button>
              )}
            </div>
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold text-[var(--ink)]">
              <span className="flex items-center gap-1.5"><CalendarDays size={15} className="text-[var(--gold)]" />{a.date}</span>
              {a.time && <span className="flex items-center gap-1.5"><Clock size={15} className="text-[var(--gold)]" />{a.time}</span>}
              {a.place && <span className="flex items-center gap-1.5"><MapPin size={15} className="text-[var(--gold)]" />{a.place}</span>}
            </p>
            {a.description && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">{a.description}</p>}
          </article>
        )) : (
          <div className="rounded-[2rem] bg-[var(--surface)] shadow-sm">
            <div className="relative flex justify-center">
              <div aria-hidden="true" className="arch-bg absolute left-1/2 top-4 h-44 w-44 -translate-x-1/2 rounded-full" />
              <img src={lenteraImg} alt="Lentera emas dan tasbih tanpa latar" className="popout floaty relative -mt-6 h-60 w-auto object-contain" />
            </div>
            <p className="px-6 pb-6 pt-1 text-sm leading-relaxed text-[var(--muted)]">
              Jadwal {label.toLowerCase()} berikutnya belum diumumkan. Pengumuman pengurus BKMZ akan tampil di sini.
            </p>
          </div>
        )}
        {msg && <p className="rounded-2xl bg-[var(--green-soft)] px-4 py-3 text-sm font-semibold text-[var(--green)]">{msg}</p>}
      </div>

      {isOwner ? (
        <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm lg:col-span-2">
          <h2 className="font-display text-xl font-bold text-[var(--green)]">Tambah jadwal {label.toLowerCase()}</h2>
          <div className="mt-4 space-y-4">
            <div><label className={labelCls}>Judul</label>
              <input className={inputCls} value={form.title} maxLength={160} placeholder={kind === "itikaf" ? "Itikaf 10 malam terakhir" : "Pelatihan imam & muazin"}
                onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className={labelCls}>Tanggal</label>
                <input className={inputCls} value={form.date} maxLength={60} placeholder="21–31 Mar 2027"
                  onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
              <div><label className={labelCls}>Waktu</label>
                <input className={inputCls} value={form.time} maxLength={60} placeholder="Ba'da Isya"
                  onChange={(e) => setForm({ ...form, time: e.target.value })} /></div>
            </div>
            <div><label className={labelCls}>Tempat</label>
              <input className={inputCls} value={form.place} maxLength={200} placeholder="Masjid / majelis penyelenggara"
                onChange={(e) => setForm({ ...form, place: e.target.value })} /></div>
            <div><label className={labelCls}>Keterangan</label>
              <textarea className={inputCls} rows={3} value={form.description} maxLength={800}
                onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            <button disabled={busy || form.title.trim().length < 2 || !form.date.trim()} onClick={() => void add()}
              className="w-full rounded-full bg-[var(--green)] px-5 py-3.5 text-sm font-bold text-white disabled:opacity-40">
              {busy ? "Menyimpan…" : `Simpan jadwal ${label.toLowerCase()}`}
            </button>
          </div>
        </section>
      ) : (
        <aside className="rounded-[2rem] bg-[var(--gold-soft)]/50 p-6 lg:col-span-2">
          <ScrollText className="text-[var(--gold)]" size={26} />
          <h2 className="font-display mt-3 text-xl font-bold text-[var(--green)]">Diatur pengurus BKMZ</h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--ink)]">
            Jadwal {label.toLowerCase()} ditetapkan dan diumumkan oleh pengurus BKMZ. Pengurus MZ dapat
            mengisi jadwal wirid majelisnya sendiri lewat menu Profil MZ.
          </p>
        </aside>
      )}
    </div>
  );
}

/* ================= PROFIL & MIKROWEB SAYA ================= */
function ProfilView({ session, majelis, setMajelis, openMz }: {
  session: Session; majelis: Majelis[]; setMajelis: (m: Majelis[]) => void; openMz: (id: number) => void;
}) {
  const mine = majelis.find((m) => m.mine) ?? null;
  const [form, setForm] = useState({
    name: "", region: "", address: "", wiridTime: "", description: "", contact: "",
    iqomahMinutes: 10, runningText: "", jumatInfo: "",
    coordText: "", capacityMale: 0, capacityFemale: 0,
    facilityNote: "", panoramaUrl: "",
  });
  const [pengurus, setPengurus] = useState<{ name: string; role: string; phone: string }[]>([]);
  const [facilities, setFacilities] = useState<string[]>([]);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoCaption, setPhotoCaption] = useState("");
  const [photoAsProfile, setPhotoAsProfile] = useState(true);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [days, setDays] = useState<string[]>([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const loadedFor = useRef<number | null>(null);

  useEffect(() => {
    if (mine && loadedFor.current !== mine.id) {
      loadedFor.current = mine.id;
      setForm({
        name: mine.name, region: mine.region, address: mine.address,
        wiridTime: mine.wiridTime, description: mine.description, contact: mine.contact,
        iqomahMinutes: mine.iqomahMinutes ?? 10,
        runningText: mine.runningText ?? "", jumatInfo: mine.jumatInfo ?? "",
        coordText: hasCoords(mine) ? `${mine.latitude}, ${mine.longitude}` : "",
        capacityMale: mine.capacityMale ?? 0, capacityFemale: mine.capacityFemale ?? 0,
        facilityNote: mine.facilityNote ?? "", panoramaUrl: mine.panoramaUrl ?? "",
      });
      setPengurus(mine.pengurus ?? []);
      setFacilities(mine.facilities ?? []);
      setDays(mine.wiridDays);
    }
  }, [mine]);

  const toggleDay = (d: string) => {
    setMsg("");
    if (days.includes(d)) setDays(days.filter((x) => x !== d));
    else if (days.length >= 3) setMsg("Wirid paling banyak 3 kali seminggu. Lepas satu hari dulu untuk mengganti.");
    else setDays([...days, d]);
  };

  const parseCoords = (): { latitude: number | null; longitude: number | null } | null => {
    const text = form.coordText.trim();
    if (!text) return { latitude: null, longitude: null };
    const parts = text.replace(/;/g, ",").split(",").map((s) => Number(s.trim()));
    if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))
      || Math.abs(parts[0]) > 90 || Math.abs(parts[1]) > 180) return null;
    return { latitude: parts[0], longitude: parts[1] };
  };
  const grabGpsPoint = () => {
    if (!geolocationAllowedByFrame() || !("geolocation" in navigator)) {
      setMsg("GPS diblokir bingkai Meta AI di sini. Di Google Maps, tekan lama titik MZ Anda lalu salin angka koordinatnya ke kolom titik koordinat.");
      return;
    }
    setMsg("Mengambil titik GPS…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({ ...f, coordText: `${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}` }));
        setMsg("Titik GPS terisi. Periksa lalu simpan.");
      },
      () => setMsg("Izin lokasi tidak diberikan. Isi titik koordinat secara manual."),
      { timeout: 12000, maximumAge: 60000 },
    );
  };
  const replaceMine = (saved: Majelis) => {
    loadedFor.current = saved.id;
    setMajelis([...majelis.filter((m) => m.id !== saved.id), saved]
      .sort((a, b) => a.region.localeCompare(b.region)));
  };
  const uploadPhoto = async () => {
    if (!photoFile) { setMsg("Pilih berkas foto JPG, PNG, atau WebP dulu."); return; }
    if (photoFile.size > 8 * 1024 * 1024) { setMsg("Foto melebihi batas 8 MB. Kecilkan dulu ukurannya."); return; }
    const type = photoFile.type;
    if (type !== "image/jpeg" && type !== "image/png" && type !== "image/webp") {
      setMsg("Format foto harus JPG, PNG, atau WebP.");
      return;
    }
    setPhotoBusy(true); setMsg("");
    try {
      const grant = await client.createPhotoUpload({ size: photoFile.size, contentType: type });
      const receipt = await uploadBlob(grant, photoFile);
      const saved = await client.finalizePhotoUpload({
        receipt, caption: photoCaption.trim(), asProfile: photoAsProfile,
      });
      replaceMine(saved);
      setPhotoFile(null); setPhotoCaption("");
      setMsg(photoAsProfile ? "Foto profil MZ tersimpan." : "Foto galeri MZ tersimpan.");
    } catch (e) { setMsg(errMsg(e)); }
    finally { setPhotoBusy(false); }
  };
  const uploadPengurusPhoto = async (file: File, name: string) => {
    if (!name.trim()) { setMsg("Isi nama pengurus dulu, simpan mikroweb, baru unggah fotonya."); return; }
    if (file.size > 8 * 1024 * 1024) { setMsg("Foto pengurus melebihi batas 8 MB."); return; }
    if (file.type !== "image/jpeg" && file.type !== "image/png" && file.type !== "image/webp") {
      setMsg("Format foto pengurus harus JPG, PNG, atau WebP. PNG transparan tampil pop-out tanpa dipotong.");
      return;
    }
    setPhotoBusy(true); setMsg("");
    try {
      const grant = await client.createPhotoUpload({ size: file.size, contentType: file.type });
      const receipt = await uploadBlob(grant, file);
      const saved = await client.finalizePhotoUpload({
        receipt, caption: name.trim(), asProfile: false,
        purpose: "pengurus", pengurusName: name.trim(),
      });
      replaceMine(saved);
      setPengurus(saved.pengurus.map((p) => ({ name: p.name, role: p.role, phone: p.phone })));
      setMsg(`Foto pengurus ${name.trim()} tersimpan dan tampil di kartu sebaran, mikroweb, dan layar TV.`);
    } catch (e) { setMsg(errMsg(e)); }
    finally { setPhotoBusy(false); }
  };
  const removePhoto = async (photoId: number) => {
    setPhotoBusy(true); setMsg("");
    try {
      replaceMine(await client.deleteMyPhoto({ photoId }));
      setMsg("Foto dihapus dari galeri MZ.");
    } catch (e) { setMsg(errMsg(e)); }
    finally { setPhotoBusy(false); }
  };

  const save = async () => {
    const coords = parseCoords();
    if (!coords) {
      setMsg("Titik koordinat tidak terbaca. Formatnya: lintang, bujur — contoh -6.4025, 106.7942 (atau kosongkan).");
      return;
    }
    setBusy(true); setMsg("");
    try {
      const { coordText: _coordText, ...rest } = form;
      const saved = await client.saveMyMajelis({
        ...rest, ...coords,
        pengurus: pengurus.filter((p) => p.name.trim()),
        facilities,
        wiridDays: DAYS.filter((d) => days.includes(d)) as typeof DAYS[number][],
      });
      loadedFor.current = saved.id;
      setMajelis([...majelis.filter((m) => m.id !== saved.id), saved].sort((a, b) => a.region.localeCompare(b.region)));
      setMsg(`Mikroweb MZ Anda tersimpan dan kini tampil di Sebaran MZ & Jadwal Wirid. Link dashboard TV Anda: tautan aplikasi BKMZ + ${mzTvHash(saved.id)} — panelnya ada di atas formulir ini.`);
    } catch (e) { setMsg(errMsg(e)); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await client.deleteMyMajelis();
      setMajelis(majelis.filter((m) => !m.mine));
      loadedFor.current = null;
      setForm({
        name: "", region: "", address: "", wiridTime: "", description: "", contact: "",
        iqomahMinutes: 10, runningText: "", jumatInfo: "",
        coordText: "", capacityMale: 0, capacityFemale: 0,
        facilityNote: "", panoramaUrl: "",
      });
      setPengurus([]); setFacilities([]);
      setDays([]); setConfirmDelete(false);
      setMsg("Mikroweb MZ Anda sudah dihapus.");
    } catch (e) { setMsg(errMsg(e)); }
    finally { setBusy(false); }
  };

  const valid = form.name.trim().length >= 2 && form.region.trim().length >= 2 && days.length >= 1;

  return (
    <div>
      <h1 className="font-display text-[clamp(1.9rem,6vw,3.9rem)] font-bold text-[var(--green)]">Profil &amp; Mikroweb MZ</h1>

      <div className="mt-6 grid items-start gap-5 lg:grid-cols-5">
        <div className="space-y-5 lg:col-span-2">
          <section className="pattern rounded-[2rem] bg-[var(--green)] p-6 text-white sm:p-8">
            <LogoMark size="lg" light />
            <h2 className="font-display mt-3 text-2xl font-bold leading-snug">YAYASAN ABDUL KHALIK FAJDUANI — BKMZ Jakarta</h2>
            <p className="font-display mt-1 italic text-[var(--gold-soft)]">
              Membangun Generasi Bersyukur, Berilmu, dan Bermanfaat
            </p>
            <p className="mt-2 text-sm leading-relaxed text-white/90">
              BKMZ Jakarta menaungi Majelis Zikir di 7 wilayah, dengan platform pelatihan
              AFAS (Alafaizin Alssakirin): 20+ pelatihan dan 1000+ peserta, berlandaskan 7 Nilai Dasar Yayasan.
            </p>
            <p className="mt-4 flex gap-2 text-sm leading-relaxed text-white/90">
              <MapPin size={16} className="mt-0.5 shrink-0 text-[var(--gold-soft)]" />
              {ADDRESS}
            </p>
            <p className="mt-2 text-sm text-white/90">Telp +62 817-7542-7966 · bkmz.dki@gmail.com</p>
            <p className="mt-4 rounded-2xl bg-white/12 px-4 py-3 text-sm">
              {session.isOwner
                ? "Anda masuk sebagai pengelola BKMZ: Anda dapat mengubah 7 NDY serta jadwal itikaf & pelatihan."
                : session.signedIn
                  ? mine
                    ? "Anda sudah masuk dan mikroweb MZ Anda aktif."
                    : "Anda sudah masuk. Isi formulir di samping untuk membuka mikroweb MZ Anda."
                  : "Anda belum masuk. Masuk dengan akun Anda, lalu isi formulir untuk membuka mikroweb MZ di bawah naungan BKMZ."}
            </p>
            {mine && (
              <button onClick={() => openMz(mine.id)} className="mt-4 rounded-full bg-[var(--gold-soft)] px-5 py-2.5 text-sm font-bold text-[var(--green)]">
                Lihat mikroweb saya
              </button>
            )}
          </section>
          <div className="relative px-2">
            <div aria-hidden="true" className="arch-bg absolute inset-x-[18%] bottom-4 top-2 rounded-t-full" />
            <img src={mosqueImg} alt="Masjid hijau berkubah emas tanpa latar" className="popout relative mx-auto w-full object-contain" />
          </div>
          <OfficialSiteCard />
          <TvMasjidCard />
        </div>

        <section className="rounded-[2rem] bg-[var(--surface)] p-6 shadow-sm sm:p-8 lg:col-span-3">
          <h2 className="font-display text-2xl font-bold text-[var(--green)]">
            {mine ? "Ubah mikroweb MZ saya" : "Buat mikroweb MZ saya"}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
            Satu akun untuk satu MZ. Isinya tampil untuk semua jamaah di Sebaran MZ dan Jadwal Wirid.
            Setelah terdaftar, MZ Anda otomatis mendapat link dashboard TV sendiri untuk
            dibuka dan dipasang di TV Android atau layar utama HP.
          </p>
          {mine && <div className="mt-5"><DashboardLinkPanel m={mine} /></div>}
          <div className="mt-6 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className={labelCls}>Nama Majelis Zikir *</label>
                <input className={inputCls} value={form.name} maxLength={120} placeholder="MZ Darul Khalik"
                  onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div><label className={labelCls}>Daerah *</label>
                <input className={inputCls} value={form.region} maxLength={120} placeholder="Sawangan, Kota Depok"
                  onChange={(e) => setForm({ ...form, region: e.target.value })} /></div>
            </div>
            <div><label className={labelCls}>Alamat majelis</label>
              <input className={inputCls} value={form.address} maxLength={300} placeholder="Jalan, RT/RW, kelurahan, kecamatan"
                onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
            <div>
              <label className={labelCls}>Titik koordinat MZ (untuk petunjuk arah &amp; MZ terdekat)</label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input className={inputCls} value={form.coordText} maxLength={60}
                  placeholder="-6.4025, 106.7942"
                  onChange={(e) => setForm({ ...form, coordText: e.target.value })} />
                <button type="button" onClick={grabGpsPoint}
                  className="flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--green-soft)] px-4 py-3 text-sm font-bold text-[var(--green)]">
                  <LocateFixed size={16} /> Ambil GPS saya
                </button>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted)]">
                Cara manual: di Google Maps tekan lama titik MZ, angka koordinat muncul — salin ke sini.
              </p>
            </div>
            <div>
              <span className={labelCls}>Pengurus MZ (boleh beberapa orang)</span>
              <div className="space-y-2">
                {pengurus.map((p, i) => (
                  <div key={i} className="rounded-3xl bg-[var(--cream)] p-3">
                  <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
                    <input className={inputCls} value={p.name} maxLength={80} placeholder="Nama pengurus"
                      aria-label={`Nama pengurus ${i + 1}`}
                      onChange={(e) => setPengurus(pengurus.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
                    <input className={inputCls} value={p.role} maxLength={60} placeholder="Jabatan (Ketua, Sekretaris…)"
                      aria-label={`Jabatan pengurus ${i + 1}`}
                      onChange={(e) => setPengurus(pengurus.map((x, j) => j === i ? { ...x, role: e.target.value } : x))} />
                    <input className={inputCls} value={p.phone} maxLength={40} placeholder="Kontak / WA"
                      aria-label={`Kontak pengurus ${i + 1}`}
                      onChange={(e) => setPengurus(pengurus.map((x, j) => j === i ? { ...x, phone: e.target.value } : x))} />
                    <button type="button" aria-label={`Hapus pengurus ${i + 1}`}
                      onClick={() => setPengurus(pengurus.filter((_, j) => j !== i))}
                      className="grid h-11 w-11 place-items-center self-center rounded-full bg-red-50 text-red-700">
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-3">
                    {mine?.pengurus.find((x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase())?.photoUrl ? (
                      <span className="arch-bg grid h-16 w-16 shrink-0 place-items-end justify-items-center rounded-3xl">
                        <img
                          src={mine.pengurus.find((x) => x.name.trim().toLowerCase() === p.name.trim().toLowerCase())!.photoUrl!}
                          alt={`Foto ${p.name}`}
                          className="popout max-h-16 w-auto max-w-full object-contain" />
                      </span>
                    ) : (
                      <span className="grid h-16 w-16 shrink-0 place-items-center rounded-3xl bg-white text-[var(--muted)]">
                        <User size={24} />
                      </span>
                    )}
                    <label className="min-w-0 flex-1">
                      <span className="block text-xs font-bold text-[var(--green)]">
                        Foto pengurus ini {mine ? "" : "(terbitkan mikroweb dulu)"}
                      </span>
                      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={!mine || photoBusy}
                        aria-label={`Unggah foto ${p.name || `pengurus ${i + 1}`}`}
                        className="mt-1 w-full text-sm disabled:opacity-50"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void uploadPengurusPhoto(f, p.name);
                          e.target.value = "";
                        }} />
                      <span className="mt-0.5 block text-xs text-[var(--muted)]">
                        PNG transparan tampil pop-out utuh, tidak dipotong. Foto melekat pada nama ini.
                      </span>
                    </label>
                  </div>
                  </div>
                ))}
              </div>
              {pengurus.length < 12 && (
                <button type="button" onClick={() => setPengurus([...pengurus, { name: "", role: "", phone: "" }])}
                  className="mt-2 flex items-center gap-1.5 rounded-full bg-[var(--cream)] px-4 py-2.5 text-sm font-bold text-[var(--green)]">
                  <Plus size={15} /> Tambah pengurus
                </button>
              )}
            </div>
            <div className="rounded-3xl bg-[var(--cream)] p-5">
              <p className="font-bold text-[var(--green)]">Fasilitas &amp; kapasitas MZ</p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div><label className={labelCls}>Kapasitas jamaah pria (orang)</label>
                  <input className={inputCls} type="number" min={0} max={100000} value={form.capacityMale}
                    onChange={(e) => setForm({ ...form, capacityMale: Math.max(0, Number(e.target.value) || 0) })} /></div>
                <div><label className={labelCls}>Kapasitas jamaah wanita (orang)</label>
                  <input className={inputCls} type="number" min={0} max={100000} value={form.capacityFemale}
                    onChange={(e) => setForm({ ...form, capacityFemale: Math.max(0, Number(e.target.value) || 0) })} /></div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                {FACILITY_OPTIONS.map((f) => (
                  <button key={f} type="button" aria-pressed={facilities.includes(f)}
                    onClick={() => setFacilities(facilities.includes(f) ? facilities.filter((x) => x !== f) : [...facilities, f])}
                    className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-bold ${facilities.includes(f) ? "bg-[var(--green)] text-white" : "bg-white text-[var(--ink)]"}`}>
                    {facilities.includes(f) && <Check size={14} />}{f}
                  </button>
                ))}
              </div>
              <div className="mt-4"><label className={labelCls}>Keterangan fasilitas lain</label>
                <textarea className={inputCls} rows={2} value={form.facilityNote} maxLength={500}
                  placeholder="Misalnya: ruang ganti di samping dapur, wudlu wanita terpisah di belakang…"
                  onChange={(e) => setForm({ ...form, facilityNote: e.target.value })} /></div>
            </div>
            <div>
              <span className={labelCls}>Hari wirid * (1–3 kali seminggu)</span>
              <div className="flex flex-wrap gap-2">
                {DAYS.map((d) => (
                  <button key={d} onClick={() => toggleDay(d)} aria-pressed={days.includes(d)}
                    className={`flex items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-bold ${days.includes(d) ? "bg-[var(--green)] text-white" : "bg-[var(--cream)] text-[var(--ink)]"}`}>
                    {days.includes(d) && <Check size={15} />}{d}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className={labelCls}>Waktu wirid</label>
                <input className={inputCls} value={form.wiridTime} maxLength={60} placeholder="Ba'da Isya, 19.30"
                  onChange={(e) => setForm({ ...form, wiridTime: e.target.value })} /></div>
              <div><label className={labelCls}>Kontak pengurus</label>
                <input className={inputCls} value={form.contact} maxLength={120} placeholder="Nama & nomor yang boleh ditampilkan"
                  onChange={(e) => setForm({ ...form, contact: e.target.value })} /></div>
            </div>
            <div><label className={labelCls}>Profil singkat majelis (slide layar MZ)</label>
              <textarea className={inputCls} rows={4} value={form.description} maxLength={1000}
                placeholder="Sejarah singkat, kegiatan rutin, dan ajakan untuk jamaah…"
                onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            <div className="rounded-3xl bg-[var(--cream)] p-5">
              <p className="flex items-center gap-2 font-bold text-[var(--green)]">
                <Tv size={18} className="text-[var(--gold)]" /> Layout layar MZ (seperti TV masjid)
              </p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">
                Isi di bawah tampil di layar mikroweb MZ Anda: jam iqomah di strip jadwal,
                panel info Jumat, dan teks berjalan di bagian bawah layar.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div><label className={labelCls}>Jeda iqomah setelah adzan</label>
                  <select className={inputCls} value={form.iqomahMinutes}
                    onChange={(e) => setForm({ ...form, iqomahMinutes: Number(e.target.value) })}
                    aria-label="Jeda iqomah setelah adzan">
                    <option value={0}>Tanpa iqomah</option>
                    <option value={5}>5 menit</option>
                    <option value={10}>10 menit</option>
                    <option value={15}>15 menit</option>
                    <option value={20}>20 menit</option>
                  </select></div>
                <div><label className={labelCls}>Info Jumat (khatib / imam / muadzin)</label>
                  <textarea className={inputCls} rows={3} value={form.jumatInfo} maxLength={500}
                    placeholder={"Khatib: …\nImam: …\nMuadzin: …"}
                    onChange={(e) => setForm({ ...form, jumatInfo: e.target.value })} /></div>
              </div>
              <div className="mt-4"><label className={labelCls}>Running text (teks berjalan bawah layar)</label>
                <textarea className={inputCls} rows={2} value={form.runningText} maxLength={500}
                  placeholder="Kosongkan untuk teks otomatis dari nama MZ, jadwal wirid, dan kontak. Contoh: Infaq pembangunan… · Kajian Sabtu ba'da Subuh…"
                  onChange={(e) => setForm({ ...form, runningText: e.target.value })} /></div>
            </div>
            <div className="rounded-3xl bg-[var(--cream)] p-5">
              <p className="flex items-center gap-2 font-bold text-[var(--green)]">
                <Camera size={18} className="text-[var(--gold)]" /> Foto profil &amp; galeri MZ
              </p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--muted)]">
                Unggah foto JPG/PNG/WebP (maks 8 MB, galeri maks 12 foto). Foto tersimpan di
                penyimpanan aplikasi ini dan tampil di kartu, mikroweb, dan layar TV MZ.
                Rencana API Google Apps Script + Google Drive belum terhubung, jadi untuk
                sekarang foto tidak dikirim ke Drive.
              </p>
              {mine ? (
                <>
                  {mine.photos.length > 0 && (
                    <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {mine.photos.map((p) => (
                        <figure key={p.id} className="relative">
                          <img src={drivePhotoUrl(p.url)} alt={p.caption || `Foto ${mine.name}`} className="h-20 w-full rounded-2xl object-cover" />
                          <button type="button" disabled={photoBusy} aria-label="Hapus foto ini"
                            onClick={() => void removePhoto(p.id)}
                            className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full bg-white/90 text-red-700">
                            <Trash2 size={13} />
                          </button>
                        </figure>
                      ))}
                    </div>
                  )}
                  <label className={`${labelCls} mt-4`}>Pilih berkas foto</label>
                  <input type="file" accept="image/jpeg,image/png,image/webp"
                    className="w-full rounded-2xl border border-[var(--line)] bg-white/80 px-4 py-3 text-sm"
                    aria-label="Pilih berkas foto MZ"
                    onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)} />
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div><label className={labelCls}>Keterangan foto</label>
                      <input className={inputCls} value={photoCaption} maxLength={160}
                        placeholder="Tampak depan majelis"
                        onChange={(e) => setPhotoCaption(e.target.value)} /></div>
                    <label className="flex items-end gap-2 pb-3 text-sm font-bold text-[var(--ink)]">
                      <input type="checkbox" checked={photoAsProfile}
                        onChange={(e) => setPhotoAsProfile(e.target.checked)}
                        className="h-5 w-5 accent-[var(--green)]" />
                      Jadikan foto profil MZ
                    </label>
                  </div>
                  <button type="button" disabled={photoBusy || !photoFile} onClick={() => void uploadPhoto()}
                    className="mt-2 rounded-full bg-[var(--green)] px-5 py-3 text-sm font-bold text-white disabled:opacity-40">
                    {photoBusy ? "Mengunggah…" : "Unggah foto"}
                  </button>
                </>
              ) : (
                <p className="mt-3 rounded-2xl bg-white/70 px-4 py-3 text-sm font-semibold text-[var(--ink)]">
                  Terbitkan dulu mikroweb MZ di bawah, setelah itu tombol unggah foto muncul di sini.
                </p>
              )}
              <div className="mt-5">
                <label className={labelCls}>Tautan tur foto 360° (opsional)</label>
                <input className={inputCls} value={form.panoramaUrl} maxLength={500}
                  placeholder="https://… tautan panorama / Street View MZ"
                  onChange={(e) => setForm({ ...form, panoramaUrl: e.target.value })} />
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--muted)]">
                  Boleh menempel tautannya saja atau kode iframe utuh dari Google Maps —
                  tautan di dalam iframe diambil otomatis saat disimpan. Bingkai aplikasi
                  ini tidak mengizinkan iframe tertanam, jadi tur 360° dibuka sebagai
                  tautan di tab baru dari mikroweb MZ.
                </p>
              </div>
            </div>
            {msg && <p className="rounded-2xl bg-[var(--green-soft)] px-4 py-3 text-sm font-semibold text-[var(--green)] [overflow-wrap:anywhere]">{msg}</p>}
            <button disabled={busy || !valid} onClick={() => void save()}
              className="w-full rounded-full bg-[var(--green)] px-5 py-4 text-base font-bold text-white shadow-md shadow-[var(--green)]/20 disabled:opacity-40">
              {busy ? "Menyimpan…" : mine ? "Simpan perubahan" : "Terbitkan mikroweb MZ"}
            </button>
            {!valid && <p className="text-center text-xs text-[var(--muted)]">Isi nama MZ, daerah, dan minimal satu hari wirid.</p>}
            {mine && !confirmDelete && (
              <button onClick={() => setConfirmDelete(true)} className="flex w-full items-center justify-center gap-2 rounded-full bg-red-50 px-5 py-3 text-sm font-bold text-red-700">
                <Trash2 size={16} /> Hapus mikroweb saya
              </button>
            )}
            {mine && confirmDelete && (
              <div className="flex flex-wrap items-center gap-2 rounded-3xl bg-red-50 p-4">
                <p className="min-w-0 flex-1 text-sm font-semibold text-red-800">Hapus mikroweb MZ Anda dari BKMZ?</p>
                <button disabled={busy} onClick={() => void remove()} className="rounded-full bg-red-700 px-4 py-2 text-sm font-bold text-white">Ya, hapus</button>
                <button onClick={() => setConfirmDelete(false)} className="flex items-center gap-1 rounded-full bg-white px-4 py-2 text-sm font-bold text-red-700"><X size={15} />Batal</button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
